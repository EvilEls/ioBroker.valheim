'use strict';

const { channelNumber, defaultChannel } = require('./mumble');
const mumbleInstance = /^mumble-server\.\d+$/;
const aliveState = /^system\.adapter\.(mumble-server\.\d+)\.alive$/;

function descriptionDestination(config) {
    if (!mumbleInstance.test(config.joinCodeDescriptionInstance ?? '')) {
        throw new Error('Bitte eine laufende Mumble-Server-Instanz für die Joincode-Beschreibung auswählen.');
    }
    return {
        instance: config.joinCodeDescriptionInstance,
        channelId: channelNumber(String(config.joinCodeDescriptionChannel ?? '').trim() || defaultChannel(config)),
    };
}

function runningInstances(states) {
    return Object.entries(states ?? {}).flatMap(([id, state]) => {
        const match = aliveState.exec(id);
        return match && state?.val === true ? [{ value: match[1], label: match[1] }] : [];
    }).sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
}

function channelOptions(channels) {
    const byId = new Map(channels.map(channel => [channel.id, channel]));
    return channels.map(channel => {
        const parts = [channel.name];
        const seen = new Set([channel.id]);
        let parent = byId.get(channel.parent);
        while (parent && !seen.has(parent.id)) {
            seen.add(parent.id);
            parts.unshift(parent.name);
            parent = byId.get(parent.parent);
        }
        return { value: String(channel.id), label: `${parts.join(' / ')} (#${channel.id})` };
    });
}

module.exports = { descriptionDestination, runningInstances, channelOptions, mumbleInstance };
