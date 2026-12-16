'use strict';

const { randomUUID } = require('node:crypto');
const { Adapter } = require('@iobroker/adapter-core');
const { readDocker, restartDocker, LogCursor, normalizeTimestamp } = require('./lib/docker');
const { startDockerHubMonitor } = require('./lib/dockerHub');
const { EventReader } = require('./lib/events');
const { renderMessage } = require('./lib/messageTemplates');
const { Mumbot, PostingQueue, boundedSeconds, defaultChannel } = require('./lib/mumble');
const { descriptionDestination, runningInstances, channelOptions, mumbleInstance } = require('./lib/joinCodeDescription');

const defaultEventState = '0_userdata.0.Valheim.lastEvent';
const defaultSaveState = '0_userdata.0.Valheim.lastSuccessfulSave';
const steamIdPattern = /^\d{17}$/;

function safeLogLine(line) {
    return line
        .replace(/(\bjoin code(?:\s*[:=]\s*|\s+))\S+/gi, '$1[ausgeblendet]')
        .replace(/(\b(?:SERVER_PASS\s*=|-password\s+|password\s*=\s*))(?:"[^"]*"|'[^']*'|\S+)/gi, '$1[ausgeblendet]')
        .slice(0, 1000);
}

function htmlLines(lines) {
    const text = lines.join('\n').replace(/[<>&]/g, character => ({
        '<': '&lt;', '>': '&gt;', '&': '&amp;',
    })[character]);
    return `<pre style="white-space:pre-wrap;max-height:28em;overflow:auto">${text}</pre>`;
}

function manualPlayers(rows) {
    const players = new Map();
    for (const row of rows || []) {
        const steamId = String(row.steamId ?? '').trim();
        const name = String(row.characterName ?? '').trim();
        if (!steamId && !name) continue;
        if (!steamIdPattern.test(steamId) || !name || players.has(steamId)) {
            throw new Error('Die Spielerliste benötigt eindeutige 17-stellige Steam-IDs mit Charakternamen.');
        }
        players.set(steamId, name);
    }
    return players;
}

class ValheimAdapter extends Adapter {
    constructor(options = {}) {
        super({ ...options, name: 'valheim' });
        this.controller = new AbortController();
        this.cursor = new LogCursor();
        this.recentEvents = [];
        this.observed = new Map();
        this.started = normalizeTimestamp(new Date().toISOString());
        this.on('ready', () => void this.initialize().catch(error => this.log.error(error.message)));
        this.on('message', message => void this.onAdminMessage(message));
        this.on('unload', callback => {
            this.controller.abort();
            this.stopDockerHubMonitor?.();
            clearTimeout(this.pollTimer);
            clearTimeout(this.postTimer);
            callback();
        });
    }

    async initialize() {
        this.interval = boundedSeconds(this.config.pollSeconds, 5, 1, 300) * 1000;
        this.logLines = boundedSeconds(this.config.logLines, 100, 10, 250);
        const configErrors = [];
        try {
            this.reader = new EventReader(manualPlayers(this.config.players));
        } catch (error) {
            configErrors.push(error.message);
            this.reader = new EventReader();
        }
        try {
            const state = await this.getStateAsync('players.observed');
            this.observed = new Map(Object.entries(JSON.parse(state?.val || '{}')));
        } catch {
            configErrors.push('Die gespeicherte Spielerliste konnte nicht gelesen werden.');
        }
        const rawEventTarget = this.config.eventState ?? defaultEventState;
        const rawSaveTarget = this.config.saveState ?? defaultSaveState;
        this.targets = {};
        for (const [kind, id] of Object.entries({ event: rawEventTarget, save: rawSaveTarget })) {
            if (!id) continue;
            if (id.startsWith(`${this.namespace}.`) || rawEventTarget === rawSaveTarget) {
                configErrors.push(`Ziel-State ${id} muss außerhalb der Instanz liegen und eindeutig sein.`);
                continue;
            }
            this.targets[kind] = id;
        }
        this.lastSave = (await this.getStateAsync('world.lastSuccessfulSave'))?.val || '';
        this.lastRestart = (await this.getStateAsync('info.lastRestart'))?.val || '';
        try {
            this.cachedServerVersion = JSON.parse((await this.getStateAsync('info.serverVersion'))?.val ?? 'null');
        } catch {
            this.cachedServerVersion = null;
        }
        const previousJoinCode = (await this.getStateAsync('info.joinCode'))?.val;
        this.lastKnownJoinCode = typeof previousJoinCode === 'string' && /^\d{6}$/.test(previousJoinCode)
            ? previousJoinCode : '';
        this.lastMumbleError = '';
        let descriptionError = '';
        if (this.config.joinCodeInDescription === true) {
            try {
                this.joinCodeDestination = descriptionDestination(this.config);
            } catch (error) {
                descriptionError = error.message;
            }
        }
        await this.setStateAsync('info.lastJoinCodeDescriptionError', descriptionError, true);
        if (this.config.mumbleEnabled) {
            try {
                this.mumbot = new Mumbot(this.config.mumbotUrl, this.config.mumbotKey);
                const rules = this.config.joinCodeInDescription === true
                    ? (this.config.rules ?? []).filter(rule => rule.eventType !== 'server.join_code_changed')
                    : this.config.rules;
                this.posting = new PostingQueue(defaultChannel(this.config), rules,
                    this.config.minimumGap, this.config);
            } catch (error) {
                configErrors.push(error.message);
            }
        }
        await this.setStateAsync('info.configurationError', configErrors.join(' '), true);
        await this.setStateAsync('info.lastMumbleError', '', true);
        await this.setStateAsync('info.restartStatus', '', true);
        this.stopDockerHubMonitor = startDockerHubMonitor(this, 'lloesche/valheim-server', this.controller.signal);
        await this.poll();
    }

    async setTarget(kind, value) {
        const id = this.targets[kind];
        if (!id) return;
        try {
            const object = await this.getForeignObjectAsync(id);
            if (object?.type !== 'state' || object.common.type !== 'string' || object.common.write === false) {
                throw new Error('Ein vorhandener beschreibbarer String-State ist erforderlich.');
            }
            await this.setForeignStateAsync(id, value, true);
        } catch (error) {
            this.targetErrors.push(`${id}: ${error.message}`);
        }
    }

    record(event, ts) {
        if (!event.steamId) return event;
        const corrected = this.reader.manualPlayers.get(event.steamId);
        if (corrected && corrected !== event.player) event.displayName = corrected;
        const saved = this.observed.get(event.steamId);
        if (!saved || saved.lastSeen <= ts) {
            this.observed.set(event.steamId, { characterName: event.player, lastSeen: ts });
        }
        return event;
    }

    roster() {
        const observed = this.observed;
        const manual = this.reader.manualPlayers;
        const ids = [...new Set([...observed.keys(), ...manual.keys()])].sort();
        return ids.map(id => {
            const player = observed.get(id);
            return {
                id,
                name: manual.get(id) || player?.characterName || '',
                online: this.reader.online.has(id) && this.containerStatus === 'running',
                observedName: player?.characterName || '',
                lastSeen: player?.lastSeen || '',
            };
        });
    }

    async poll() {
        if (this.controller.signal.aborted) return;
        clearTimeout(this.postTimer);
        this.polling = true;
        try {
            this.targetErrors = [];
            await this.setStateAsync('info.lastPoll', new Date().toISOString(), true);
            const snapshot = await readDocker(this.controller.signal);
            if (this.controller.signal.aborted) return;
            const generation = `${snapshot.id}/${snapshot.startedAt}`;
            if (generation !== this.generation) {
                this.reader.reset();
                if (this.cachedServerVersion?.generation === generation) {
                    this.reader.serverVersion = this.cachedServerVersion;
                }
                this.cachedServerVersion = undefined;
                this.cursor = new LogCursor();
                this.posting?.dropJoins();
                this.generation = generation;
            }
            this.containerStatus = snapshot.status;
            const entries = snapshot.entries.filter(entry => entry.ts >= snapshot.startedAt);
            const logGap = this.cursor.timestamp && snapshot.entries.length >= 500
                && !entries.some(entry => entry.ts === this.cursor.timestamp)
                && entries[0]?.ts > this.cursor.timestamp;
            if (logGap) {
                this.reader.reset();
                this.posting?.dropJoins();
                this.targetErrors.push('Zwischen zwei Abrufen sind Docker-Logzeilen weggefallen.');
            }
            const live = [];
            let lastSave = this.lastSave;
            let lastRestart = this.lastRestart;
            for (const { ts, line } of this.cursor.read(entries)) {
                const event = this.reader.parse(line, ts);
                if (!event) continue;
                this.record(event, ts);
                this.recentEvents.unshift({
                    ts, type: event.type, detail: event.displayName || event.player || event.eventName || '',
                });
                if (event.type === 'world.saved' && ts > lastSave) lastSave = ts;
                if (event.type === 'server.restarted' && ts > lastRestart) lastRestart = ts;
                if (ts >= this.started) live.push({ ...event, id: randomUUID(), source: 'valheim', ts });
            }
            if (snapshot.gameStatus) {
                this.reader.ready = snapshot.gameStatus === 'running';
                this.reader.wasReady ||= this.reader.ready;
                if (['stopping', 'stopped'].includes(snapshot.gameStatus)) this.reader.joinCode = '';
            }
            for (const event of live) {
                if (event.type === 'server.version' || event.type === 'server.restarted') this.posting?.dropJoins();
                await this.enqueuePost(event);
            }
            if (snapshot.status !== 'running') {
                this.reader.reset();
                this.posting?.dropJoins();
            }
            this.recentEvents.length = Math.min(this.recentEvents.length, this.logLines);
            if (lastSave !== this.lastSave) {
                this.lastSave = lastSave;
                await this.setStateAsync('world.lastSuccessfulSave', lastSave, true);
            }
            if (lastSave && lastSave !== this.lastSaveTarget && this.targets.save) {
                const target = await this.getForeignStateAsync(this.targets.save).catch(() => undefined);
                if (!target?.val || (Date.parse(String(target.val)) || 0) <= Date.parse(lastSave)) {
                    await this.setTarget('save', lastSave);
                }
                if (!this.targetErrors.some(message => message.startsWith(`${this.targets.save}:`))) {
                    this.lastSaveTarget = lastSave;
                }
            }
            if (lastRestart !== this.lastRestart) {
                this.lastRestart = lastRestart;
                await this.setStateAsync('info.lastRestart', lastRestart, true);
            }
            for (const event of live) {
                const value = JSON.stringify(event);
                await this.setStateAsync('events.lastEvent', value, true);
                await this.setTarget('event', value);
            }
            const filter = String(this.config.logFilter ?? '').toLowerCase();
            const rawLogs = snapshot.entries.map(({ ts, line }) => ({ ts, line: safeLogLine(line) }))
                .filter(entry => entry.line.toLowerCase().includes(filter))
                .slice(-this.logLines).reverse();
            const players = this.roster();
            const joinCode = snapshot.status === 'running' && (!snapshot.gameStatus || snapshot.gameStatus === 'running')
                ? this.reader.joinCode : '';
            if (!joinCode || joinCode !== this.lastKnownJoinCode) this.posting?.dropJoinCode();
            await Promise.all([
                this.setStateChangedAsync('players.observed', JSON.stringify(Object.fromEntries(this.observed)), true),
                this.setStateChangedAsync('players.overview', htmlLines(players.map(player =>
                    `${player.id}  ${player.name}${player.online ? ' online' : ''}`
                    + (player.lastSeen ? `  |  Log: ${player.observedName}  |  zuletzt: ${player.lastSeen}` : ''))), true),
                this.setStateChangedAsync('info.recentLogs', htmlLines(rawLogs.map(({ ts, line }) => `${ts}  ${line}`)), true),
                this.setStateChangedAsync('events.recent', htmlLines(this.recentEvents.map(({ ts, type, detail }) =>
                    `${ts}  ${type}  ${detail}`)), true),
                this.setStateChangedAsync('info.dashboard', JSON.stringify({ players, logs: rawLogs, events: this.recentEvents }), true),
                this.setStateChangedAsync('info.containerStatus', snapshot.status, true),
                this.setStateChangedAsync('info.containerRunning', snapshot.status === 'running', true),
                this.setStateChangedAsync('info.gameReady', snapshot.status === 'running' && this.reader.ready, true),
                this.setStateChangedAsync('info.joinCode', joinCode, true),
                this.setStateChangedAsync('info.serverVersion', this.reader.serverVersion
                    ? JSON.stringify({ ...this.reader.serverVersion, generation }) : '', true),
                this.setStateChangedAsync('info.connection', true, true),
                this.setStateChangedAsync('info.lastError', [...new Set(this.targetErrors)].join(' '), true),
            ]);
            await this.checkRestart(snapshot.status === 'running' && this.reader.ready && generation !== this.restartOperation?.generation);
            if (joinCode && joinCode !== this.lastKnownJoinCode) {
                if (this.config.joinCodeInDescription !== true && (this.joinCodeInitialized || this.lastKnownJoinCode)) {
                    await this.enqueuePost({ type: 'server.join_code_changed', joinCode });
                }
                this.lastKnownJoinCode = joinCode;
            }
            this.joinCodeInitialized = true;
            if (joinCode && this.joinCodeDestination) {
                void this.syncJoinCodeDescription(joinCode, this.reader.joinCodeServerName || 'Valheim').catch(error => {
                    if (!this.controller.signal.aborted) this.log.warn(error.message);
                });
            }
        } catch (error) {
            if (!this.controller.signal.aborted) {
                this.containerStatus = 'unavailable';
                this.posting?.dropJoinCode();
                await Promise.allSettled([
                    this.checkRestart(false),
                    this.setStateChangedAsync('info.connection', false, true),
                    this.setStateChangedAsync('info.gameReady', false, true),
                    this.setStateChangedAsync('info.joinCode', '', true),
                    this.setStateChangedAsync('info.containerRunning', false, true),
                    this.setStateChangedAsync('info.containerStatus', 'unavailable', true),
                    this.setStateChangedAsync('info.lastError', error.message.slice(0, 1000), true),
                ]);
            }
        } finally {
            this.polling = false;
            if (!this.controller.signal.aborted) {
                const delay = this.restartOperation ? Math.min(this.interval, 2000) : this.interval;
                this.pollTimer = setTimeout(() => void this.poll(), delay);
                this.schedulePost();
            }
        }
    }

    requestRestart(message) {
        if (!/^system\.adapter\.admin\.\d+$/.test(message.from ?? '') || message.message?.confirmed !== true) {
            return { code: 'restartDenied' };
        }
        if (this.restartOperation) return { code: 'restartBusy' };
        if (this.containerStatus !== 'running' || !this.generation || this.controller.signal.aborted) {
            return { code: 'restartUnavailable' };
        }
        const operation = { generation: this.generation, deadline: Date.now() + 10 * 60 * 1000, commandPending: true };
        this.restartOperation = operation;
        if (!this.polling) {
            clearTimeout(this.pollTimer);
            this.pollTimer = setTimeout(() => void this.poll(), Math.min(this.interval, 2000));
        }
        void this.runRestart(operation).catch(error => {
            if (!this.controller.signal.aborted) this.log.warn('Valheim restart status: ' + error.message);
        });
        return { code: 'accepted' };
    }

    async runRestart(operation) {
        try {
            await this.setStateAsync('info.restartStatus', 'restartSending', true);
            if (this.controller.signal.aborted) return;
            try {
                await restartDocker(this.controller.signal);
            } catch (error) {
                if (this.controller.signal.aborted) return;
                this.log.warn('Valheim restart: ' + error.message);
                // Docker may have accepted the request before the CLI timed out.
                if (!error.killed) {
                    await this.finishRestart('restartFailed');
                    return;
                }
            }
            if (this.controller.signal.aborted) return;
            await this.setStateAsync('info.restartStatus', 'restartWaiting', true);
            operation.commandPending = false;
        } catch (error) {
            this.restartOperation = undefined;
            throw error;
        }
    }

    async checkRestart(ready) {
        const operation = this.restartOperation;
        if (!operation || operation.commandPending) return;
        if (ready) await this.finishRestart('restartReady');
        else if (Date.now() >= operation.deadline) await this.finishRestart('restartTimeout');
    }

    async finishRestart(status) {
        try {
            await this.setStateAsync('info.restartStatus', status, true);
        } finally {
            this.restartOperation = undefined;
        }
    }

    async enqueuePost(event) {
        if (this.posting?.add(event, Date.now())) {
            this.lastMumbleError = 'Die Mumble-Warteschlange ist voll.';
            await this.setStateAsync('info.lastMumbleError', this.lastMumbleError, true);
        }
    }

    async syncJoinCodeDescription(joinCode, serverName) {
        if (this.descriptionSyncing || this.controller.signal.aborted) return;
        const { instance, channelId } = this.joinCodeDestination;
        const language = this.config.joinCodeLanguage === 'de' ? 'de' : 'en';
        const signature = JSON.stringify([joinCode, serverName, language]);
        if (signature === this.descriptionSynced) return;
        const now = Date.now();
        if (signature === this.descriptionAttempt?.signature && now < this.descriptionAttempt.retryAt) return;
        this.descriptionAttempt = { signature, retryAt: now + 30000 };
        this.descriptionSynced = undefined;
        this.descriptionSyncing = true;
        let failure = '';
        try {
            const response = await this.sendToAsync(instance, 'valheimUpdateJoinCode',
                { channelId, joinCode, serverName, language }, { timeout: 15000 });
            if (response?.code === 'success') this.descriptionSynced = signature;
            else {
                const errors = {
                    disabled: 'Valheim-Kanalbeschreibungen sind in der Mumble-Server-Instanz deaktiviert.',
                    writeSecretRequired: 'In der Mumble-Server-Instanz fehlt ein separater Ice-Schreibschlüssel.',
                    denied: 'Ice hat die Änderung abgelehnt. Schreibschlüssel der Mumble-Server-Instanz prüfen.',
                    channelChanged: 'Zielkanal wurde nicht gefunden. Kanal in den Valheim-Einstellungen prüfen.',
                    busy: 'Die Mumble-Server-Instanz aktualisiert gerade eine andere Kanalbeschreibung.',
                };
                failure = Object.hasOwn(errors, response?.code) ? errors[response.code]
                    : 'Mumble-Server-Instanz konnte die Kanalbeschreibung nicht aktualisieren.';
            }
        } catch {
            failure = 'Keine Antwort von der Mumble-Server-Instanz. Instanz und Ice-Verbindung prüfen.';
        } finally {
            this.descriptionSyncing = false;
        }
        if (!this.controller.signal.aborted) {
            await this.setStateChangedAsync('info.lastJoinCodeDescriptionError', failure, true);
        }
    }

    schedulePost() {
        clearTimeout(this.postTimer);
        const next = this.posting?.next();
        if (!next || this.polling || this.postingNow || this.controller.signal.aborted) return;
        this.postTimer = setTimeout(() => void this.sendNext(), Math.max(0, next.due - Date.now()));
    }

    async sendNext() {
        if (this.polling || this.controller.signal.aborted) return;
        const item = this.posting?.take(Date.now());
        if (!item) return this.schedulePost();
        this.postingNow = true;
        try {
            await this.mumbot.post(item.channel, item.message);
            this.lastMumbleError = '';
        } catch (error) {
            this.lastMumbleError = error.message;
        } finally {
            this.postingNow = false;
            if (!this.controller.signal.aborted) {
                await Promise.allSettled([
                    this.setStateChangedAsync('info.lastMumbleError', this.lastMumbleError, true),
                ]);
                this.schedulePost();
            }
        }
    }

    async onAdminMessage(message) {
        if (!message?.callback || !this.reader) return;
        let response;
        try {
            switch (message.command) {
                case 'restartServer':
                    response = this.requestRestart(message);
                    break;
                case 'mumbleDescriptionInstances': {
                    const states = await this.getForeignStatesAsync('system.adapter.mumble-server.*.alive');
                    response = runningInstances(states);
                    break;
                }
                case 'mumbleDescriptionChannels': {
                    const instance = message.message?.instance;
                    if (!mumbleInstance.test(instance ?? '')) {
                        response = [];
                        break;
                    }
                    const result = await this.sendToAsync(instance, 'valheimDescriptionChannels', {}, { timeout: 8000 });
                    response = result?.code === 'success' && Array.isArray(result.channels)
                        ? [{ value: '', label: 'Use the default channel' }, ...channelOptions(result.channels)]
                        : [];
                    break;
                }
                case 'channels':
                case 'checkMumbot': {
                    const channels = await new Mumbot(this.config.mumbotUrl, this.config.mumbotKey).channels();
                    if (!channels.length) {
                        throw new Error('Mumbot ist erreichbar, liefert aber keine Kanäle. Verbindung und channels in bot.toml prüfen.');
                    }
                    await this.setMumbleDiagnostic('');
                    response = message.command === 'channels'
                        ? channels : { result: channels.map(channel => channel.label).join(', ') };
                    break;
                }
                case 'testPost': {
                    const form = message.message;
                    const target = form && Object.hasOwn(form, 'defaultChannel')
                        && Object.hasOwn(form, 'manualChannel') ? form : this.config;
                    const templates = form && Object.hasOwn(form, 'templateTest') ? form : this.config;
                    await new Mumbot(this.config.mumbotUrl, this.config.mumbotKey)
                        .post(defaultChannel(target), renderMessage({ type: 'adapter.test' }, templates));
                    await this.setMumbleDiagnostic('');
                    response = { result: 'Testmeldung wurde angenommen.' };
                    break;
                }
                case 'importPlayers': {
                    const players = new Map(this.reader.manualPlayers);
                    for (const [id, player] of this.observed) {
                        if (!players.has(id)) players.set(id, player.characterName);
                    }
                    response = {
                        native: { players: [...players].map(([steamId, characterName]) => ({ steamId, characterName })) },
                    };
                    break;
                }
                default: return;
            }
        } catch (error) {
            if (['channels', 'checkMumbot', 'testPost'].includes(message.command)) {
                await this.setMumbleDiagnostic(error.message);
            }
            response = ['channels', 'mumbleDescriptionInstances', 'mumbleDescriptionChannels'].includes(message.command)
                ? [] : { error: error.message };
        }
        this.sendTo(message.from, message.command, response, message.callback);
    }

    async setMumbleDiagnostic(error) {
        if (error && error !== this.lastMumbleError) this.log.warn(error);
        this.lastMumbleError = error;
        try {
            await this.setStateChangedAsync('info.lastMumbleError', error, true);
        } catch (stateError) {
            this.log.warn(`Mumbot-Diagnose konnte nicht gespeichert werden: ${stateError.message}`);
        }
    }
}

if (require.main !== module) module.exports = options => new ValheimAdapter(options);
else new ValheimAdapter();
