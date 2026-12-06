'use strict';

const { eventLabels } = require('./events');
const { renderMessage } = require('./messageTemplates');

function channelNumber(value) {
    const text = String(value ?? '').trim();
    if (!text) throw new Error('Bitte einen Mumble-Kanal auswählen oder seine ID eingeben.');
    const digits = /^#?(\d+)$/.exec(text);
    if (!digits) throw new Error('Ungültige Mumble-Kanal-ID. Erlaubt sind z. B. 1 oder #1.');
    const channel = Number(digits[1]);
    if (!Number.isSafeInteger(channel) || channel > 0xffffffff) throw new Error('Ungültige Mumble-Kanal-ID.');
    return channel;
}

function defaultChannel(config) {
    return String(config.manualChannel ?? '').trim() || config.defaultChannel;
}

function boundedSeconds(value, fallback, min, max) {
    if (value === '' || value === null || value === undefined) return fallback;
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.trunc(number))) : fallback;
}

class Mumbot {
    constructor(url, key, fetchImpl = fetch) {
        this.url = new URL(url);
        this.key = key;
        this.fetch = fetchImpl;
        if (!['http:', 'https:'].includes(this.url.protocol)
            || this.url.username || this.url.password || this.url.search || this.url.hash) {
            throw new Error('Die Mumbot-Basis-URL muss HTTP oder HTTPS ohne Zugangsdaten sein.');
        }
        if (!key) throw new Error('Der Mumbot-API-Schlüssel fehlt.');
    }

    async request(path, body) {
        const url = new URL(this.url);
        url.pathname = url.pathname.replace(/\/$/, '') + path;
        let response;
        try {
            response = await this.fetch(url, {
                method: body === undefined ? 'GET' : 'POST',
                headers: { 'X-API-Key': this.key, ...(body && { 'Content-Type': 'application/json' }) },
                body: body === undefined ? undefined : JSON.stringify(body),
                redirect: 'error',
                signal: AbortSignal.timeout(8000),
            });
        } catch (error) {
            const reason = error.cause?.code || error.name || 'NETWORK_ERROR';
            const descriptions = {
                ECONNREFUSED: 'Verbindung abgewiesen. Host-Port und Docker-Portfreigabe prüfen.',
                ENOTFOUND: 'Hostname konnte nicht aufgelöst werden.',
                ETIMEDOUT: 'Zeitüberschreitung. Host-Port und Firewall prüfen.',
                TimeoutError: 'Zeitüberschreitung. Host-Port und Firewall prüfen.',
                UND_ERR_CONNECT_TIMEOUT: 'Zeitüberschreitung. Host-Port und Firewall prüfen.',
            };
            const detail = Object.hasOwn(descriptions, reason) ? descriptions[reason] : 'API nicht erreichbar.';
            throw new Error(`Mumbot ${url.host}: ${detail} (${reason})`, { cause: error });
        }
        if (response.status === 401) throw new Error('Mumbot antwortet mit HTTP 401. API-Schlüssel prüfen.');
        if (response.status === 403) throw new Error('Mumbot antwortet mit HTTP 403. Freigabe für diese Kanal-ID prüfen.');
        if (!response.ok) throw new Error(`Mumbot antwortet mit HTTP ${response.status}.`);
        return response.json();
    }

    async channels() {
        const response = await this.request('/channels');
        const channels = Array.isArray(response) ? response : response.channels;
        if (!Array.isArray(channels)) throw new Error('Mumbot hat keine Kanalliste zurückgegeben.');
        return channels.map(({ id, name, path }) => ({
            value: String(channelNumber(id)), label: `${path || name || id} (#${id})`,
        }));
    }

    async post(channel, message) {
        const response = await this.request('/message', { channel: channelNumber(channel), message });
        if (response.delivered !== true) throw new Error('Mumbot hat die Zustellung nicht bestätigt.');
    }
}

class PostingQueue {
    constructor(defaultChannel, rules, minimumGap, messageTemplates) {
        this.gap = boundedSeconds(minimumGap, 3, 0, 3600) * 1000;
        this.messageTemplates = messageTemplates;
        this.rules = [];
        for (const rule of rules || []) {
            if (rule.enabled === false || !Object.hasOwn(eventLabels, rule.eventType)) continue;
            const channel = channelNumber(String(rule.channel ?? '').trim() || defaultChannel);
            this.rules.push({
                type: rule.eventType, channel, delay: boundedSeconds(rule.delay, 0, 0, 3600) * 1000,
            });
        }
        this.items = [];
        this.lastAttempt = new Map();
    }

    add(event, now) {
        if (event.type === 'player.left') {
            this.items = this.items.filter(item => !item.sessionId || item.sessionId !== event.sessionId);
        }
        const targets = new Set();
        let dropped = 0;
        for (const rule of this.rules) {
            if (rule.type !== event.type || targets.has(rule.channel)) continue;
            targets.add(rule.channel);
            if (this.items.length >= 100) {
                dropped++;
                continue;
            }
            this.items.push({
                channel: rule.channel, message: renderMessage(event, this.messageTemplates), due: now + rule.delay,
                sessionId: event.type === 'player.joined' ? event.sessionId : undefined,
                ...(event.type === 'server.join_code_changed' && { joinCodeNotification: true }),
            });
        }
        return dropped;
    }

    dropJoins() {
        this.items = this.items.filter(item => !item.sessionId);
    }

    dropJoinCode() {
        this.items = this.items.filter(item => !item.joinCodeNotification);
    }

    next() {
        let candidate;
        for (const [index, item] of this.items.entries()) {
            const due = Math.max(item.due, (this.lastAttempt.get(item.channel) ?? -Infinity) + this.gap);
            if (!candidate || due < candidate.due) candidate = { index, due };
        }
        return candidate;
    }

    take(now) {
        const candidate = this.next();
        if (!candidate || candidate.due > now) return;
        const [item] = this.items.splice(candidate.index, 1);
        this.lastAttempt.set(item.channel, now);
        return item;
    }
}

module.exports = { Mumbot, PostingQueue, boundedSeconds, channelNumber, defaultChannel };
