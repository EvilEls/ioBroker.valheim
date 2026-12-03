'use strict';

const raidNames = {
    army_eikthyr: 'Eikthyrs Waldtiere',
    army_theelder: 'Grauzwerg-Angriff',
    army_bonemass: 'Draugr und Skelette',
    army_moder: 'Drachenangriff',
    army_goblin: 'Fuling-Horde',
    foresttrolls: 'Trollangriff',
    blobs: 'Schleimangriff',
    skeletons: 'Skelettüberraschung',
    surtlings: 'Surtling-Angriff',
    wolves: 'Wolfsjagd',
    bats: 'Fledermausangriff',
    army_seekers: 'Sucher-Angriff',
};

const eventLabels = {
    'player.joined': 'Spieler beigetreten',
    'player.left': 'Spieler hat den Server verlassen',
    'player.died': 'Spieler gestorben',
    'player.respawned': 'Spieler wiederbelebt',
    'world.random_event': 'Weltereignis',
    'world.saved': 'Welt gespeichert',
    'world.save_failed': 'Welt-Save fehlgeschlagen',
    'world.legacy_loaded': 'Alte Welt geladen',
    'server.version': 'Serverversion',
    'server.ready': 'Valheim ist spielbereit',
    'server.restarted': 'Valheim ist nach Neustart spielbereit',
    'server.backup.started': 'Backup gestartet',
    'server.backup.finished': 'Backup abgeschlossen',
    'server.backup.failed': 'Backup fehlgeschlagen',
};

function playerEvent(type, player, steamId, sessionId) {
    return { type, player, steamId, sessionId };
}

class EventReader {
    constructor(manualPlayers = new Map()) {
        this.manualPlayers = manualPlayers;
        this.wasReady = false;
        this.reset();
    }

    reset() {
        this.ready = false;
        this.backupFailed = false;
        this.pending = new Map();
        this.online = new Map();
        this.unresolved = new Set();
    }

    parse(line, timestamp) {
        let match = line.match(/\bValheim version:\s*(\S+)\s*\(network version (\d+)\)\s*$/);
        if (match) {
            this.reset();
            return { type: 'server.version', version: match[1], networkVersion: Number(match[2]) };
        }
        if (/\b(?:spawned: 'valheim-server' with pid \d+|(?:stopped|exited): valheim-server\b|Shutting down Valheim server with PID \d+)/.test(line)) {
            this.reset();
            return;
        }
        if (line.endsWith('Game server connected') || /\bServer is now listening on UDP query port \d+$/.test(line)) {
            if (this.ready) return;
            const type = this.wasReady ? 'server.restarted' : 'server.ready';
            this.ready = this.wasReady = true;
            return { type };
        }
        if (/\b(?:World sav(?:e|ing)\b.*\bfailed\b|Failed to save (?:the )?world\b)/i.test(line)) {
            return { type: 'world.save_failed' };
        }
        if (/\b(?:World save \(5\/5\) done|World saved\b)/i.test(line)) {
            const duration = line.match(/(\d+(?:\.\d+)?)\s*ms\b/);
            return { type: 'world.saved', durationMs: duration ? Number(duration[1]) : undefined };
        }
        if (line.endsWith('ZNet.LoadOldWorld done')) return { type: 'world.legacy_loaded' };
        match = line.match(/\bRandom event set:\s*([a-z0-9_]+)\s*$/i);
        if (match && !/^(?:none|null)$/i.test(match[1])) {
            const eventId = match[1].toLowerCase();
            return { type: 'world.random_event', eventId, eventName: Object.hasOwn(raidNames, eventId) ? raidNames[eventId] : eventId };
        }
        if (/\bvalheim-backup\s+(?:INFO -\s+)?Backing up Valheim server world/.test(line)) {
            this.backupFailed = false;
            return { type: 'server.backup.started' };
        }
        if (/\bvalheim-backup\s+(?:ERROR -\s+)?(?:Failed to copy world directory|zip error:)/i.test(line)) {
            if (this.backupFailed) return;
            this.backupFailed = true;
            return { type: 'server.backup.failed' };
        }
        if (/^(?:.*\bsupervisord:\s+valheim-backup\s+)?VALHEIM_IOBROKER_BACKUP_FINISHED$/.test(line) && !this.backupFailed) {
            return { type: 'server.backup.finished' };
        }
        return this.parsePlayer(line, timestamp);
    }

    parsePlayer(line, timestamp) {
        let match = line.match(/\bGot connection SteamID (\d+)\s*$/);
        if (match) {
            const steamId = match[1];
            if (!this.online.has(steamId) && !this.unresolved.has(steamId)) this.pending.set(steamId, timestamp);
            return;
        }
        match = line.match(/\bClosing socket (\d+)\s*$/);
        if (match) {
            const steamId = match[1];
            this.pending.delete(steamId);
            this.unresolved.delete(steamId);
            const session = this.online.get(steamId);
            this.online.delete(steamId);
            if (session) return playerEvent('player.left', session.name, steamId, session.id);
            return;
        }
        match = line.match(/\bGot character ZDOID from (.+?)\s*:\s*(-?\d+):(\d+)\s*$/);
        if (!match) return;
        const [, name, owner, object] = match;
        const candidates = [...this.online].filter(([, session]) => session.name === name);
        if (owner === '0' && object === '0') {
            if (candidates.length !== 1 || this.unresolved.size) return playerEvent('player.died', name);
            const [steamId, session] = candidates[0];
            if (session.dead) return;
            session.dead = true;
            return playerEvent('player.died', name, steamId, session.id);
        }
        // A character spawn is evidence of a playable server when the start
        // banner has already fallen outside the Docker log window.
        this.ready = this.wasReady = true;
        for (const [steamId, session] of this.online) {
            if (session.owner !== owner) continue;
            session.name = name;
            if (!session.dead) return;
            session.dead = false;
            return playerEvent('player.respawned', name, steamId, session.id);
        }
        const dead = candidates.filter(([, session]) => session.dead);
        if (dead.length) {
            if (dead.length !== 1 || this.pending.size || this.unresolved.size) return;
            const [steamId, session] = dead[0];
            session.owner = owner;
            session.dead = false;
            return playerEvent('player.respawned', name, steamId, session.id);
        }
        if (!this.pending.size) return;
        const known = [...this.pending.keys()].filter(id => this.manualPlayers.get(id) === name);
        let steamId;
        if (known.length === 1 && !this.unresolved.size) {
            steamId = known[0];
        } else if (this.pending.size === 1 && !this.unresolved.size) {
            steamId = this.pending.keys().next().value;
        } else {
            for (const id of this.pending.keys()) this.unresolved.add(id);
            this.pending.clear();
            return;
        }
        const sessionId = `${steamId}/${this.pending.get(steamId)}`;
        this.pending.delete(steamId);
        this.online.set(steamId, { id: sessionId, name, owner, dead: false });
        return playerEvent('player.joined', name, steamId, sessionId);
    }
}

function renderMessage(event) {
    const player = event.displayName || event.player;
    switch (event.type) {
        case 'player.joined': return `${player} ist Valheim beigetreten.`;
        case 'player.left': return `${player} hat Valheim verlassen.`;
        case 'player.died': return `${player} ist gestorben.`;
        case 'player.respawned': return `${player} ist wiederbelebt.`;
        case 'world.random_event': return `Valheim: ${event.eventName}.`;
        case 'server.version': return `Valheim ${event.version} (Netzwerkversion ${event.networkVersion}).`;
        default: return `Valheim: ${eventLabels[event.type]}.`;
    }
}

module.exports = { EventReader, eventLabels, renderMessage };
