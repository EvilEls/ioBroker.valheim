'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const test = require('node:test');
const { EventReader, eventLabels } = require('../lib/events');
const { renderMessage, templateFields } = require('../lib/messageTemplates');
const { descriptionDestination, runningInstances, channelOptions } = require('../lib/joinCodeDescription');
const { Mumbot, PostingQueue } = require('../lib/mumble');
const docker = require('../lib/docker');
const meta = require('../io-package.json');

const steamId = '76561198000000001';
const otherId = '76561198000000002';
const spawn = 'Got character ZDOID from Klotz : 2280073532:1';
const joined = `Got connection SteamID ${steamId}`;
const left = `Closing socket ${steamId}`;

function events(reader, lines) {
    return lines.map((line, index) => reader.parse(line, String(index))).filter(Boolean);
}

test('Steam login, death, respawn and leave all refer to the same session', () => {
    const output = events(new EventReader(), [
        joined, spawn, 'Got character ZDOID from Klotz : 0:0', 'Got character ZDOID from Klotz : 0:0',
        'Got character ZDOID from Klotz : 2280073532:177', 'RPC_Disconnect', left,
    ]);
    assert.deepEqual(output.map(event => event.type), [
        'player.joined', 'player.died', 'player.respawned', 'player.left',
    ]);
    assert.ok(output.every(event => event.player === 'Klotz' && event.steamId === steamId));
    assert.equal(new Set(output.map(event => event.sessionId)).size, 1);
});

test('overlapping logins stay unassigned unless a unique manual name resolves a pending Steam ID', () => {
    const lines = [joined, `Got connection SteamID ${otherId}`, spawn, left];
    assert.deepEqual(events(new EventReader(), lines), []);
    assert.deepEqual(events(new EventReader(new Map([[steamId, 'Klotz']])), lines)
        .map(event => event.steamId), [steamId, steamId]);
});

test('world and server log messages distinguish save completion, failures, raids and restarts', () => {
    const output = events(new EventReader(), [
        'Valheim version: 0.220.5 (network version 39)', 'ZNet.LoadOldWorld done',
        'Game server connected', 'Game server connected error', 'World save (4/5) done',
        'World save (5/5) done. Total time [612ms]', 'World save (5/5) FAILED',
        'World saved ( 7253.477ms )', 'Random event set:army_moder', 'Random event set:unknown',
        'supervisord: valheim-backup INFO - Backing up Valheim server worlds to /config/backup.zip',
        'supervisord: valheim-backup zip error: writing',
        'supervisord: valheim-backup VALHEIM_IOBROKER_BACKUP_FINISHED',
        "INFO spawned: 'valheim-server' with pid 143", 'Game server connected',
    ]);
    assert.deepEqual(output.map(event => event.type), [
        'server.version', 'world.legacy_loaded', 'server.ready', 'world.saved', 'world.save_failed',
        'world.saved', 'world.random_event', 'world.random_event', 'server.backup.started',
        'server.backup.failed', 'server.restarted',
    ]);
    assert.equal(output[0].networkVersion, 39);
    assert.equal(output[3].durationMs, 612);
    assert.equal(output[5].durationMs, 7253.477);
    assert.equal(output[6].eventName, 'Drachenangriff');
    assert.equal(output[7].eventName, 'unknown');
});

test('repeated Docker snapshots append new lines without replaying identical timestamps', async () => {
    const status = `${'a'.repeat(64)} running 2026-01-01T10:00:00Z`;
    const log = '2026-01-01T10:00:02.2Z same';
    const first = await docker.readDocker(undefined, async command => command === 'status' ? status : log);
    const cursor = new docker.LogCursor();
    assert.equal(first.startedAt, '2026-01-01T10:00:00.000000000Z');
    assert.equal(cursor.read(first.entries).length, 1);
    assert.equal(cursor.read(first.entries).length, 0);
    const second = await docker.readDocker(undefined, async command => command === 'status' ? status : `${log}\n${log}`);
    assert.equal(cursor.read(second.entries).length, 1);
    assert.equal(cursor.read(second.entries).length, 0);
    assert.equal(first.gameStatus, undefined);
    const marked = await docker.readDocker(undefined, async command => command === 'status' ? `${status} starting` : '');
    assert.equal(marked.gameStatus, 'starting');
});

test('the Admin settings have translations in both languages', () => {
    const english = require('../admin/i18n/en/translations.json');
    const german = require('../admin/i18n/de/translations.json');
    const keys = new Set(['label', 'title', 'help', 'trueText', 'falseText', 'validatorErrorText', 'placeholder']);
    const visit = value => {
        for (const [key, entry] of Object.entries(value)) {
            if (keys.has(key) && typeof entry === 'string') {
                assert.ok(english[entry] && german[entry], entry);
            } else if (entry && typeof entry === 'object') {
                visit(entry);
            }
        }
    };
    const config = require('../admin/jsonConfig.json');
    assert.equal(config.i18n, 'i18n');
    visit(config);
});

test('delays, cancellation and minimum gaps apply per Mumble channel', () => {
    const queue = new PostingQueue('7', [
        { eventType: 'player.joined', delay: 15 },
        { eventType: 'player.left' },
        { eventType: 'world.save_failed', channel: '8' },
    ], 5);
    queue.add({ type: 'player.joined', player: 'Klotz', sessionId: 'session' }, 1000);
    queue.add({ type: 'player.left', player: 'Klotz', sessionId: 'session' }, 3000);
    queue.add({ type: 'player.left', player: 'Jarl', sessionId: 'other' }, 3000);
    queue.add({ type: 'world.save_failed' }, 3000);
    assert.deepEqual(queue.take(3000), {
        channel: 7, message: '**Klotz** left Valheim · `LEAVE`', due: 3000, sessionId: undefined,
    });
    assert.deepEqual(queue.take(3000), {
        channel: 8, message: '⚠️ **Valheim** could not save the world · `SAVE FAILED`',
        due: 3000, sessionId: undefined,
    });
    assert.equal(queue.take(7999), undefined);
    assert.match(queue.take(8000).message, /Jarl/);
    assert.equal(queue.take(20000), undefined);
});

test('all supported events use a bold name and a tag without turning player names into Markdown', () => {
    const fields = {
        player: 'Freyja', eventId: 'army_moder', eventName: 'Drachenangriff',
        version: '0.221.1', networkVersion: 40,
    };
    for (const type of Object.keys(eventLabels).filter(type => type !== 'server.join_code_changed')) {
        const message = renderMessage({ ...fields, type });
        assert.match(message, /\*\*[^*]+\*\*.* · `[A-Z ]+`$/);
        assert.doesNotMatch(message, /[\r\n]/);
    }
    assert.equal(renderMessage({ ...fields, type: 'player.respawned' }), '**Freyja** is back · `RESPAWN`');
    assert.equal(renderMessage({ ...fields, type: 'world.random_event' }), '⚔️ **Drake raid** has started · `RAID`');
    assert.equal(
        renderMessage({ ...fields, type: 'player.joined', displayName: 'Za**\nra*' }),
        '**Za∗∗ ra∗** joined Valheim · `JOIN`',
    );
});

test('every message has an editor entry and saved overrides reach the posting queue', () => {
    const settings = require('../admin/jsonConfig.json').items.messageTemplates.items;
    assert.deepEqual(Object.keys(templateFields), [...Object.keys(eventLabels), 'adapter.test']);
    for (const field of [...Object.values(templateFields), 'templateJoinCodeChangedDe']) {
        assert.equal(settings[field].type, 'text');
        assert.equal(settings[field].default, meta.native[field]);
        assert.ok(settings[field].minRows >= 2);
    }

    const templates = {
        templatePlayerJoined: '**{{ player }}** hat eingecheckt · `JOIN`',
        templateWorldSaved: 'Saved in {{durationMs}} ms',
        templateServerVersion: 'Server {{version}} / protocol {{networkVersion}}',
        templatePlayerLeft: '   ',
    };
    const queue = new PostingQueue('7', [{ eventType: 'player.joined' }], 0, templates);
    queue.add({ type: 'player.joined', player: 'Freyja', displayName: 'Freya' }, 1000);
    assert.equal(queue.take(1000).message, '**Freya** hat eingecheckt · `JOIN`');
    assert.equal(renderMessage({ type: 'world.saved', durationMs: 0 }, templates), 'Saved in 0 ms');
    assert.equal(renderMessage({ type: 'server.version', version: '0.221.1', networkVersion: 40 }, templates),
        'Server 0.221.1 / protocol 40');
    assert.equal(renderMessage({ type: 'player.left', player: 'Freya' }, templates), '**Freya** left Valheim · `LEAVE`');
    assert.equal(renderMessage({ type: 'world.random_event', eventId: 'new_raid' }), '⚔️ **new_raid** has started · `RAID`');
});

test('join code notifications use the selected language and respect the posting rule', () => {
    const event = { type: 'server.join_code_changed', joinCode: '012345' };
    const english = 'Joincode changed:\n🗝️ New Server Joincode: **012345** · `JOINCODE`';
    const german = 'Joincode geändert:\n🗝️ Neuer Server-Joincode: **012345** · `JOINCODE`';
    assert.equal(renderMessage(event), english);
    assert.equal(renderMessage(event, { joinCodeLanguage: 'de', templateJoinCodeChangedDe: '' }), german);
    assert.equal(renderMessage(event, { joinCodeLanguage: 'de', templateJoinCodeChangedDe: 'Code {{joinCode}}' }), 'Code 012345');

    const disabled = new PostingQueue('7', [{ eventType: event.type, enabled: false }], 0);
    disabled.add(event, 1000);
    assert.equal(disabled.next(), undefined);
    const queue = new PostingQueue('7', [{ eventType: event.type, channel: '8', delay: 5 }], 0, { joinCodeLanguage: 'de' });
    queue.add(event, 1000);
    assert.equal(queue.take(5999), undefined);
    assert.equal(queue.take(6000).message, german);
    queue.add(event, 7000);
    queue.dropJoinCode();
    assert.equal(queue.next(), undefined);
});

test('the description destination uses a running-instance selector and preserves the root channel ID', () => {
    const active = { val: true };
    assert.deepEqual(runningInstances({
        'system.adapter.mumble-server.0.alive': active,
        'system.adapter.mumble-server.1.alive': { val: false },
        'system.adapter.admin.0.alive': active,
    }), [{ value: 'mumble-server.0', label: 'mumble-server.0' }]);
    assert.deepEqual(descriptionDestination({
        joinCodeDescriptionInstance: 'mumble-server.0', joinCodeDescriptionChannel: '0', defaultChannel: '7',
    }), { instance: 'mumble-server.0', channelId: 0 });
    assert.deepEqual(channelOptions([{ id: 0, name: 'Root', parent: -1 }, { id: 2, name: 'Valheim', parent: 0 }])[1],
        { value: '2', label: 'Root / Valheim (#2)' });
    assert.throws(() => descriptionDestination({ joinCodeDescriptionInstance: 'admin.0', defaultChannel: '7' }));
});

test('Mumbot builds the documented HTTP requests with key, channel ID and JSON', async () => {
    let post;
    const bot = new Mumbot('http://127.0.0.1:8080', 'fixture-key', async (url, options) => {
        assert.equal(options.headers['X-API-Key'], 'fixture-key');
        if (url.pathname === '/channels') {
            assert.equal(options.method, 'GET');
            return Response.json({ channels: [{ id: 7, name: 'Valheim' }] });
        }
        assert.equal(url.pathname, '/message');
        assert.equal(options.method, 'POST');
        post = JSON.parse(options.body);
        return Response.json({ delivered: true });
    });
    assert.deepEqual(await bot.channels(), [{ value: '7', label: 'Valheim (#7)' }]);
    await bot.post('7', 'Event');
    assert.deepEqual(post, { channel: 7, message: 'Event' });
});

test('Mumbot distinguishes an unreachable port from rejected credentials', async () => {
    const url = 'http://127.0.0.1:8080';
    const offline = new Mumbot(url, 'fixture-key', async () => {
        throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    });
    await assert.rejects(offline.channels(), /Docker-Portfreigabe.*ECONNREFUSED/);
    const rejected = new Mumbot(url, 'fixture-key', async () => new Response(null, { status: 401 }));
    await assert.rejects(rejected.channels(), /HTTP 401.*API-Schlüssel/);
});

test('adapter polls, writes target and own states, preserves manual names, and keeps raw HTML escaped', async t => {
    const store = new Map();
    store.set('info.dockerImageLatest', JSON.stringify({
        repository: 'lloesche/valheim-server', checkedAt: new Date().toISOString(),
    }));
    const writes = [];
    const warnings = [];
    class MockAdapter extends EventEmitter {
        constructor() {
            super();
            this.namespace = 'valheim.0';
            this.config = { ...meta.native, players: [{ steamId, characterName: 'Freya' }] };
            this.log = { error: assert.fail, warn: message => warnings.push(message) };
        }
        async getStateAsync(id) { return { val: store.get(id) }; }
        async setStateAsync(id, value) { store.set(id, value); }
        async setStateChangedAsync(id, value) { store.set(id, value); }
        async getForeignObjectAsync() { return { type: 'state', common: { type: 'string', write: true } }; }
        async getForeignStateAsync(id) { return { val: store.get(id) }; }
        async setForeignStateAsync(id, value) { store.set(id, value); writes.push([id, value]); }
        sendTo(from, command, response, callback) { callback(response); }
    }

    const now = docker.normalizeTimestamp(new Date(Date.now() + 1000).toISOString());
    const old = '2026-01-01T10:00:00.000000000Z';
    const snapshot = {
        id: 'a'.repeat(64), status: 'running', startedAt: old,
        entries: [
            { ts: old, line: 'Valheim version: 1.0.2 (network version 42)' },
            { ts: old, line: 'Game server connected' },
            { ts: now, line: joined }, { ts: now, line: spawn },
            { ts: now, line: 'World save (5/5) done. Total time [612ms]' },
            { ts: now, line: 'join code SECRET <script>' },
            { ts: now, line: 'Session "Valheim" with join code 012345 and IP 203.0.113.1:2456 is active with 1 player(s)' },
        ],
    };
    const originalLoad = Module._load;
    const originalRead = docker.readDocker;
    const originalRestart = docker.restartDocker;
    let restartCalls = 0;
    let completeRestart;
    docker.readDocker = async () => snapshot;
    docker.restartDocker = () => {
        restartCalls++;
        return new Promise((resolve, reject) => { completeRestart = { resolve, reject }; });
    };
    Module._load = function (request, ...rest) {
        return request === '@iobroker/adapter-core' ? { Adapter: MockAdapter } : originalLoad.call(this, request, ...rest);
    };
    let instance;
    try { instance = require('../main')(); }
    finally {
        Module._load = originalLoad;
        docker.readDocker = originalRead;
        docker.restartDocker = originalRestart;
    }
    t.after(() => instance.emit('unload', () => {}));

    const notifications = [];
    instance.posting = new PostingQueue('7', [{ eventType: 'server.join_code_changed' }], 0);
    instance.mumbot = { post: async (channel, message) => notifications.push({ channel, message }) };
    await instance.initialize();
    clearTimeout(instance.pollTimer);
    assert.equal(store.get('info.gameReady'), true);
    assert.equal(JSON.parse(store.get('info.serverVersion')).version, '1.0.2');
    assert.equal(store.get('info.joinCode'), '012345');
    assert.equal(instance.posting.next(), undefined);
    assert.equal(store.get(meta.native.saveState), now);
    assert.equal(JSON.parse(store.get(meta.native.eventState)).type, 'world.saved');
    const targetEvents = writes.filter(([id]) => id === meta.native.eventState).map(([, value]) => JSON.parse(value));
    assert.deepEqual(targetEvents.map(event => event.type), ['player.joined', 'world.saved']);
    assert.equal(targetEvents[0].displayName, 'Freya');
    assert.equal(JSON.parse(store.get('players.observed'))[steamId].characterName, 'Klotz');
    assert.match(store.get('info.recentLogs'), /&lt;script&gt;/);
    assert.doesNotMatch(store.get('info.recentLogs'), /SECRET/);
    const dashboard = JSON.parse(store.get('info.dashboard'));
    assert.deepEqual(dashboard.players.map(player => [player.id, player.name, player.observedName]),
        [[steamId, 'Freya', 'Klotz']]);
    assert.deepEqual(dashboard.events.map(event => event.type), ['world.saved', 'player.joined', 'server.ready', 'server.version']);
    assert.ok(dashboard.logs.some(entry => entry.line.includes('<script>')));
    assert.doesNotMatch(JSON.stringify(dashboard.logs), /SECRET/);
    assert.doesNotMatch(store.get('info.recentLogs'), /012345/);
    assert.doesNotMatch(JSON.stringify(dashboard), /012345/);
    let imported;
    await instance.onAdminMessage({ command: 'importPlayers', from: 'test', callback: response => { imported = response; } });
    assert.deepEqual(imported.native.players, [{ steamId, characterName: 'Freya' }]);
    await instance.poll();
    assert.equal(writes.length, 3);

    snapshot.entries.push({ ts: now, line: 'Session "Valheim" registered with join code 234567' });
    await instance.poll();
    assert.equal(store.get('info.joinCode'), '234567');
    await instance.sendNext();
    assert.deepEqual(notifications, [{
        channel: 7, message: 'Joincode changed:\n🗝️ New Server Joincode: **234567** · `JOINCODE`',
    }]);
    snapshot.entries.push({ ts: now, line: 'Session "Valheim" with join code 234567 and IP 203.0.113.1:2456 is active with 1 player(s)' });
    await instance.poll();
    assert.equal(instance.posting.next(), undefined);
    snapshot.entries.push({ ts: now, line: 'Session "Valheim" registered with join code 345678' });
    await instance.poll();
    assert.ok(instance.posting.next());

    snapshot.entries.push({ ts: now, line: "supervisord: spawned: 'valheim-server' with pid 121" });
    await instance.poll();
    assert.equal(store.get('info.joinCode'), '');
    assert.equal(store.get('info.serverVersion'), '');
    assert.equal(instance.posting.next(), undefined);

    snapshot.gameStatus = 'stopping';
    await instance.poll();
    assert.equal(store.get('info.gameReady'), false);
    assert.equal(store.get('info.containerRunning'), true);

    // The marker is authoritative even when the old startup line is no
    // longer present and the adapter sees only a new container's routine log.
    snapshot.id = 'b'.repeat(64);
    snapshot.gameStatus = 'running';
    snapshot.entries = [{ ts: now, line: 'Routine log line without startup banner' }];
    await instance.poll();
    assert.equal(store.get('info.gameReady'), true);
    assert.equal(store.get('info.joinCode'), '');
    assert.equal(writes.length, 3);

    instance.config.joinCodeInDescription = true;
    instance.config.joinCodeLanguage = 'de';
    instance.joinCodeDestination = { instance: 'mumble-server.0', channelId: 7 };
    const descriptions = [];
    instance.sendToAsync = async (target, command, data) => {
        descriptions.push({ target, command, data });
        return { code: 'success' };
    };
    snapshot.entries.push({ ts: now, line: 'Session "Valheim & Friends" registered with join code 012345' });
    await instance.poll();
    await instance.poll();
    assert.deepEqual(descriptions, [{
        target: 'mumble-server.0', command: 'valheimUpdateJoinCode',
        data: { channelId: 7, joinCode: '012345', serverName: 'Valheim & Friends', language: 'de' },
    }]);
    assert.equal(instance.posting.next(), undefined);

    instance.config.mumbotKey = 'fixture-key';
    instance.config.defaultChannel = '7';
    instance.config.manualChannel = '42';
    let response;
    let post;
    let offline = true;
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        if (offline) throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
        if (url.pathname === '/channels') return Response.json({ channels: [{ id: 7, name: 'Valheim' }] });
        post = JSON.parse(options.body);
        return Response.json({ delivered: true });
    });
    const admin = (command, message) => instance.onAdminMessage({
        command, message, from: 'test', callback: data => { response = data; },
    });
    await admin('channels');
    assert.deepEqual(response, []);
    assert.match(store.get('info.lastMumbleError'), /ECONNREFUSED/);
    await admin('checkMumbot');
    assert.match(response.error, /ECONNREFUSED/);
    assert.equal(warnings.length, 1);
    offline = false;
    await admin('checkMumbot');
    assert.equal(response.result, 'Valheim (#7)');
    assert.equal(store.get('info.lastMumbleError'), '');
    await admin('testPost');
    assert.equal(post.channel, 42);
    assert.equal(post.message, '**Valheim** sent a test message from ioBroker · `TEST`');

    const button = require('../admin/jsonConfig.json').items.mumble.items._test;
    const formPayload = form => JSON.parse(new Function('data', 'return `' + button.jsonData + '`;')(form));
    instance.config.manualChannel = '#9';
    await admin('testPost');
    assert.equal(post.channel, 9);
    await admin('testPost', formPayload({ defaultChannel: '7', manualChannel: '#1' }));
    assert.equal(post.channel, 1);
    await admin('testPost', formPayload({ defaultChannel: '7', templateTest: '**Hello** · `CUSTOM`\nSecond line' }));
    assert.equal(post.message, '**Hello** · `CUSTOM`\nSecond line');
    await admin('testPost', formPayload({ defaultChannel: '1', manualChannel: '' }));
    assert.equal(post.channel, 1);
    await admin('testPost', formPayload({ defaultChannel: 0 }));
    assert.equal(post.channel, 0);
    await admin('testPost', formPayload({ defaultChannel: '', manualChannel: '' }));
    assert.match(response.error, /Kanal auswählen/);
    await admin('testPost', formPayload({ defaultChannel: '7', manualChannel: '"1"' }));
    assert.match(response.error, /Ungültige Mumble-Kanal-ID/);

    const restart = async (from, confirmed) => {
        await instance.onAdminMessage({
            command: 'restartServer', message: { confirmed }, from, callback: data => { response = data; },
        });
        return response.code;
    };
    const adminInstance = 'system.adapter.admin.0';
    assert.equal(await restart('system.adapter.javascript.0', true), 'restartDenied');
    assert.equal(await restart(adminInstance, false), 'restartDenied');
    assert.equal(restartCalls, 0);
    assert.equal(await restart(adminInstance, true), 'accepted');
    assert.equal(store.get('info.restartStatus'), 'restartSending');
    assert.equal(await restart(adminInstance, true), 'restartBusy');
    assert.equal(restartCalls, 1);
    completeRestart.resolve();
    await new Promise(resolve => setImmediate(resolve));
    await instance.poll();
    assert.equal(store.get('info.restartStatus'), 'restartWaiting');
    snapshot.startedAt = now;
    snapshot.gameStatus = 'starting';
    await instance.poll();
    assert.equal(store.get('info.restartStatus'), 'restartWaiting');
    snapshot.gameStatus = 'running';
    await instance.poll();
    assert.equal(store.get('info.restartStatus'), 'restartReady');

    assert.equal(await restart(adminInstance, true), 'accepted');
    completeRestart.reject(new Error('sudo denied'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(store.get('info.restartStatus'), 'restartFailed');
});
