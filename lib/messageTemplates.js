'use strict';

const { native: defaults } = require('../io-package.json');

const templateFields = {
    'player.joined': 'templatePlayerJoined',
    'player.left': 'templatePlayerLeft',
    'player.died': 'templatePlayerDied',
    'player.respawned': 'templatePlayerRespawned',
    'world.random_event': 'templateWorldRandomEvent',
    'world.saved': 'templateWorldSaved',
    'world.save_failed': 'templateWorldSaveFailed',
    'world.legacy_loaded': 'templateWorldLegacyLoaded',
    'server.version': 'templateServerVersion',
    'server.ready': 'templateServerReady',
    'server.restarted': 'templateServerRestarted',
    'server.backup.started': 'templateBackupStarted',
    'server.backup.finished': 'templateBackupFinished',
    'server.backup.failed': 'templateBackupFailed',
    'server.join_code_changed': 'templateJoinCodeChanged',
    'adapter.test': 'templateTest',
};

const englishRaidNames = {
    army_eikthyr: "Eikthyr's forest creatures",
    army_theelder: 'Greydwarf raid',
    army_bonemass: 'Draugr and skeletons',
    army_moder: 'Drake raid',
    army_goblin: 'Fuling horde',
    foresttrolls: 'Troll raid',
    blobs: 'Blob raid',
    skeletons: 'Skeleton surprise',
    surtlings: 'Surtling raid',
    wolves: 'Wolf hunt',
    bats: 'Bat raid',
    army_seekers: 'Seeker raid',
};

function templateValues(event) {
    switch (event.type) {
        case 'player.joined':
        case 'player.left':
        case 'player.died':
        case 'player.respawned':
            return { player: event.displayName || event.player || 'Player' };
        case 'world.random_event': {
            const eventId = event.eventId || '';
            const eventName = Object.hasOwn(englishRaidNames, eventId)
                ? englishRaidNames[eventId] : event.eventName || eventId || 'Random event';
            return { eventName, eventId };
        }
        case 'world.saved':
            return { durationMs: event.durationMs ?? '' };
        case 'server.version':
            return { version: event.version ?? '', networkVersion: event.networkVersion ?? '' };
        case 'server.join_code_changed':
            return { joinCode: event.joinCode ?? '' };
        default:
            return {};
    }
}

function renderMessage(event, configuration = {}) {
    const field = event.type === 'server.join_code_changed' && configuration.joinCodeLanguage === 'de'
        ? 'templateJoinCodeChangedDe' : templateFields[event.type];
    if (!field) return '';
    const configured = configuration[field];
    const template = typeof configured === 'string' && configured.trim() ? configured : defaults[field];
    const values = templateValues(event);
    // Mumbot does not recognize Markdown backslash escapes. Keep inserted
    // values on one line and keep their markers out of the author's formatting.
    return template.replace(/\{\{\s*([a-zA-Z][a-zA-Z0-9]*)\s*\}\}/g, (original, key) => {
        if (!Object.hasOwn(values, key)) return original;
        return String(values[key]).replace(/[\r\n\t]+/g, ' ').replace(/\*/g, '∗').replace(/`/g, 'ˋ').trim();
    });
}

module.exports = { renderMessage, templateFields };
