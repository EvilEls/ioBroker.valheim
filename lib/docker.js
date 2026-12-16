'use strict';

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execute = promisify(execFile);
const helper = '/usr/local/libexec/iobroker-valheim-docker';

function normalizeTimestamp(value) {
    const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/.exec(value);
    return match && `${match[1]}.${(match[2] || '').padEnd(9, '0')}Z`;
}

async function docker(command, signal) {
    const { stdout } = await execute('/usr/bin/sudo', ['-n', helper, command], {
        signal, timeout: command === 'restart' ? 150000 : 5000, maxBuffer: 8 * 1024 * 1024,
    });
    return stdout;
}

function restartDocker(signal) {
    return docker('restart', signal);
}

async function readDocker(signal, executeHelper = docker) {
    const raw = await executeHelper('status', signal);
    const [id, status, rawStartedAt, rawGameStatus] = raw.trim().split(/\s+/);
    const startedAt = normalizeTimestamp(rawStartedAt);
    if (!/^[a-f0-9]{64}$/.test(id) || !status || !startedAt) throw new Error('Ungültige Docker-Statusantwort.');
    const snapshot = await executeHelper('logs', signal);
    const entries = snapshot.split(/\r?\n/).flatMap(line => {
        const space = line.indexOf(' ');
        const ts = space > 0 && normalizeTimestamp(line.slice(0, space));
        return ts ? [{ ts, line: line.slice(space + 1).trimEnd() }] : [];
    });
    entries.sort((a, b) => a.ts.localeCompare(b.ts));
    const gameStatus = ['starting', 'running', 'stopping', 'stopped'].includes(rawGameStatus) ? rawGameStatus : undefined;
    return { id, status, startedAt, gameStatus, entries };
}

// Keep the overlapping tail at the cursor. Docker can timestamp multiple
// identical lines alike, so count occurrences at that timestamp.
class LogCursor {
    constructor() {
        this.timestamp = '';
        this.offset = 0;
    }

    read(entries) {
        let skipped = 0;
        const fresh = entries.filter(entry => entry.ts > this.timestamp
            || (entry.ts === this.timestamp && skipped++ >= this.offset));
        for (const entry of fresh) {
            if (entry.ts === this.timestamp) {
                this.offset++;
            } else {
                this.timestamp = entry.ts;
                this.offset = 1;
            }
        }
        return fresh;
    }
}

module.exports = { readDocker, restartDocker, LogCursor, normalizeTimestamp };
