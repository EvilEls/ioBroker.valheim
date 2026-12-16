'use strict';

const query = new URLSearchParams(location.search);
const instance = /^\d+$/.test(query.get('instance') ?? '') ? query.get('instance') : '0';
const namespace = `valheim.${instance}`;
const locale = document.documentElement;
locale.dataset.theme = query.get('react') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

const labels = {
    server: ['Game server', 'Spielserver'], lastSave: ['Last world save', 'Letzter Welt-Save'],
    serverVersion: ['Valheim version', 'Valheim-Version'],
    dockerHubUnavailable: ['Docker Hub unavailable', 'Docker Hub nicht erreichbar'],
    dockerStable: ['Highest stable tag', 'Höchster stabiler Tag'],
    lastRestart: ['Last restart', 'Letzter Neustart'], lastPoll: ['Last poll', 'Letzter Abruf'],
    restartServer: ['Restart server', 'Server neu starten'],
    cancel: ['Cancel', 'Abbrechen'],
    restartWarning: ['Valheim will briefly go offline and connected players will be disconnected.',
        'Valheim ist kurz offline und verbundene Spieler werden getrennt.'],
    restartOnline: ['Players currently detected online', 'Derzeit als online erkannte Spieler'],
    restartSending: ['Restarting container…', 'Container startet neu …'],
    restartWaiting: ['Waiting for Valheim to be ready…', 'Warte auf die Spielbereitschaft …'],
    restartReady: ['Ready after restart', 'Nach Neustart spielbereit'],
    restartTimeout: ['Valheim did not report readiness within 10 minutes.', 'Valheim hat innerhalb von 10 Minuten keine Spielbereitschaft gemeldet.'],
    restartFailed: ['Restart failed. Check the Docker helper, sudoers and adapter log.',
        'Neustart fehlgeschlagen. Prüfe Docker-Helper, sudoers und Adapter-Log.'],
    restartDenied: ['The restart request was denied.', 'Die Neustart-Anfrage wurde abgelehnt.'],
    restartBusy: ['A restart is already in progress.', 'Ein Neustart läuft bereits.'],
    restartUnavailable: ['The Valheim container is currently unavailable.', 'Der Valheim-Container ist derzeit nicht erreichbar.'],
    restartNoReply: ['No reply from the adapter. Check the status before trying again.',
        'Keine Antwort vom Adapter. Prüfe vor einem weiteren Versuch den Status.'],
    events: ['Events', 'Ereignisse'], logs: ['Docker logs', 'Docker-Logs'], players: ['Players', 'Spieler'],
    search: ['Search', 'Suche'], category: ['Category', 'Kategorie'], all: ['All events', 'Alle Ereignisse'],
    joinCode: ['Crossplay join code', 'Crossplay-Joincode'], noJoinCode: ['Unavailable', 'Kein Code verfügbar'],
    world: ['World', 'Welt'], backup: ['Backup', 'Backup'], errors: ['Errors', 'Fehler'],
    date: ['Local time', 'Ortszeit'], event: ['Event', 'Ereignis'], detail: ['Details', 'Details'],
    line: ['Log line', 'Logzeile'], character: ['Character', 'Charakter'], steam: ['Steam ID', 'Steam-ID'],
    lastSeen: ['Last seen', 'Zuletzt gesehen'], online: ['Online', 'Online'],
    fromLog: ['Name in log', 'Name im Log'], entries: ['entries', 'Einträge'],
    noEvents: ['No events detected yet.', 'Bisher wurden keine Ereignisse erkannt.'],
    noLogs: ['No Docker log lines available.', 'Keine Docker-Logzeilen vorhanden.'],
    noPlayers: ['No players detected or configured yet.', 'Bisher wurden keine Spieler erkannt oder hinterlegt.'],
    noMatches: ['No matching entries.', 'Keine passenden Einträge.'],
    loading: ['Connecting to ioBroker…', 'Verbindung zu ioBroker wird aufgebaut …'],
    connected: ['Connected to ioBroker', 'Mit ioBroker verbunden'],
    disconnected: ['Connection to ioBroker lost.', 'Verbindung zu ioBroker verloren.'],
    readError: ['Could not read the adapter states.', 'Die Adapter-States konnten nicht gelesen werden.'],
    waiting: ['Waiting for the Valheim adapter to provide data.', 'Warte auf Daten vom Valheim-Adapter.'],
    stale: ['Docker is unreachable. The lists show the last available data.',
        'Docker ist nicht erreichbar. Die Listen zeigen die zuletzt verfügbaren Daten.'],
    ready: ['Ready', 'Spielbereit'], unconfirmed: ['Unconfirmed', 'Nicht bestätigt'],
    running: ['Running', 'Läuft'], starting: ['Starting', 'Startet'], restarting: ['Restarting', 'Startet neu'],
    exited: ['Stopped', 'Gestoppt'], stopped: ['Stopped', 'Gestoppt'], paused: ['Paused', 'Pausiert'],
    created: ['Created', 'Erstellt'], unavailable: ['Unavailable', 'Nicht erreichbar'],
    'player.joined': ['Player joined', 'Spieler beigetreten'], 'player.left': ['Player left', 'Spieler gegangen'],
    'player.died': ['Player died', 'Spieler gestorben'], 'player.respawned': ['Player respawned', 'Spieler wiederbelebt'],
    'world.random_event': ['Raid / random event', 'Raid / Zufallsereignis'],
    'world.saved': ['World saved', 'Welt gespeichert'], 'world.save_failed': ['World save failed', 'Speichern fehlgeschlagen'],
    'world.legacy_loaded': ['Legacy world loaded', 'Alte Welt geladen'],
    'server.version': ['Server version', 'Serverversion'], 'server.ready': ['Server ready', 'Server spielbereit'],
    'server.restarted': ['Ready after restart', 'Nach Neustart spielbereit'],
    'server.backup.started': ['Backup started', 'Backup gestartet'],
    'server.backup.finished': ['Backup finished', 'Backup abgeschlossen'],
    'server.backup.failed': ['Backup failed', 'Backup fehlgeschlagen'],
};

const stateIds = [
    'info.dashboard', 'info.connection', 'info.containerStatus', 'info.gameReady', 'info.lastPoll', 'info.joinCode',
    'info.serverVersion', 'info.dockerImageLatest', 'info.restartStatus',
    'world.lastSuccessfulSave', 'info.lastRestart', 'info.lastError', 'info.configurationError', 'info.lastMumbleError',
].map(id => `${namespace}.${id}`);
const trackedIds = new Set(stateIds);
const states = new Map();
const filters = { events: '', logs: '', players: '' };
const byId = id => document.getElementById(id);
let language;
let formatter;
let view = 'events';
let dashboard;
let connection = 'loading';
let renderPending = false;
let entriesDirty = true;
let socket;
let restartPending = false;
let restartFeedback = '';

function t(key) {
    return Object.hasOwn(labels, key) ? labels[key][language === 'de' ? 1 : 0] : key;
}

function setLanguage(value) {
    const next = /^de(?:-|$)/i.test(value ?? '') ? 'de' : 'en';
    if (language === next) return;
    language = locale.lang = next;
    formatter = new Intl.DateTimeFormat(next, { dateStyle: 'short', timeStyle: 'medium' });
    for (const element of document.querySelectorAll('[data-label]')) element.textContent = t(element.dataset.label);
    scheduleRender(true);
}

function element(tag, value, className) {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    if (className) node.className = className;
    return node;
}

function time(value) {
    const date = new Date(value || NaN);
    if (!Number.isFinite(date.getTime())) return element('span', '—');
    const node = element('time', formatter.format(date));
    node.dateTime = date.toISOString();
    node.title = value;
    return node;
}

function pill(value, tone) {
    const node = element('span', value, 'pill');
    node.dataset.tone = tone;
    return node;
}

function get(id) {
    return states.get(`${namespace}.${id}`)?.val;
}

function renderStatus() {
    const status = get('info.containerStatus');
    const ready = get('info.gameReady');
    byId('connection').textContent = t(connection);
    byId('docker').replaceChildren(pill(status ? t(status) : '—',
        status === 'running' ? 'green' : status === 'unavailable' ? 'red' : ''));
    const operation = get('info.restartStatus');
    const restarting = restartPending || ['restartSending', 'restartWaiting'].includes(operation);
    byId('ready').replaceChildren(pill(restarting ? t('restarting')
        : ready === true ? t('ready') : ready === false ? t('unconfirmed') : '—',
    restarting ? 'amber' : ready === true ? 'green' : ready === false ? 'amber' : ''));
    byId('restartServer').disabled = restarting || connection !== 'connected' || get('info.connection') !== true
        || status !== 'running';
    const restartStatus = byId('restartStatus');
    const feedback = operation === 'restartSending' || operation === 'restartWaiting' ? operation : restartFeedback || operation;
    restartStatus.textContent = feedback ? t(feedback) : '';
    restartStatus.hidden = !feedback;
    restartStatus.dataset.tone = feedback === 'restartReady' ? 'green' : feedback && !restarting ? 'red' : '';
    const installed = status === 'running' ? getJson('info.serverVersion') : null;
    byId('serverVersion').textContent = installed?.version ?? '—';
    const image = getJson('info.dockerImageLatest');
    byId('dockerImageLatest').textContent = image?.alias || image?.digest?.slice(0, 19) || '—';
    byId('dockerImageLatest').title = image?.digest ?? '';
    const versionDetails = [image?.updatedAt ? time(image.updatedAt).textContent : '',
        image?.stableDiffers ? `${t('dockerStable')} · ${image.stableTag}` : '',
        image?.error ? t('dockerHubUnavailable') : ''];
    byId('dockerImageDetails').textContent = versionDetails.filter(Boolean).join(' · ');
    byId('save').replaceChildren(time(get('world.lastSuccessfulSave')));
    byId('restart').replaceChildren(time(get('info.lastRestart')));
    byId('poll').replaceChildren(time(get('info.lastPoll')));
    const joinCode = connection === 'connected' && get('info.connection') === true && status === 'running'
        ? get('info.joinCode') : '';
    byId('joinCodeDisplay').hidden = view !== 'logs';
    byId('joinCode').textContent = typeof joinCode === 'string' && /^\d{6}$/.test(joinCode) ? joinCode : t('noJoinCode');
    const message = connection === 'disconnected' || connection === 'readError' ? t(connection)
        : get('info.connection') === false ? t('stale')
            : connection === 'connected' && !dashboard ? t('waiting') : '';
    byId('notice').hidden = !message;
    byId('notice').textContent = message;
    const errors = ['info.lastError', 'info.configurationError', 'info.lastMumbleError'].map(get).filter(Boolean);
    byId('errors').hidden = !errors.length;
    byId('errors').replaceChildren(...errors.map(value => element('li', value)));
}

function getJson(id) {
    try { return JSON.parse(get(id) || 'null'); } catch { return null; }
}

function eventCategory(type) {
    return type.startsWith('server.backup.') ? 'backup' : type.split('.')[0];
}

function isError(type) {
    return type.endsWith('failed');
}

function visibleRows(rows) {
    const needle = filters[view].trim().toLocaleLowerCase(language);
    const category = byId('category').value;
    return rows.filter(row => {
        if (view === 'events' && category
            && (category === 'error' ? !isError(row.type) : eventCategory(row.type) !== category)) return false;
        if (!needle) return true;
        const fields = view === 'events' ? [row.type, t(row.type), row.detail]
            : view === 'logs' ? [row.line] : [row.name, row.id, row.observedName];
        return [...fields, row.ts, row.lastSeen].some(value => String(value ?? '').toLocaleLowerCase(language).includes(needle));
    });
}

function cells(row) {
    if (view === 'logs') {
        // Hide terminal styling in the preview while retaining the original state text.
        const message = row.line.replace(/(?:\u001b|\^\[)\[[0-?]*[ -/]*[@-~]/g, '');
        return [time(row.ts), element('span', message || '—', 'log-text')];
    }
    if (view === 'players') {
        const name = element('div');
        name.append(element('strong', row.name || '—'));
        if (row.online && get('info.containerStatus') === 'running' && connection === 'connected') {
            name.append(' ', pill(t('online'), 'green'));
        }
        if (row.observedName && row.observedName !== row.name) {
            name.append(element('div', t('fromLog') + ': ' + row.observedName, 'instance'));
        }
        return [name, element('span', row.id, 'steam-id'), time(row.lastSeen)];
    }
    const category = eventCategory(row.type);
    const tone = isError(row.type) || row.type === 'player.died' ? 'red'
        : row.type === 'world.random_event' ? 'amber'
            : ['player.joined', 'player.respawned', 'server.ready'].includes(row.type) ? 'green'
                : category === 'player' ? 'blue' : '';
    const badge = pill(t(row.type), tone);
    badge.title = row.type;
    return [time(row.ts), badge, element('span', row.detail || '—')];
}

function renderEntries() {
    const source = dashboard?.[view] ?? [];
    const rows = visibleRows(source);
    const shown = rows.length === source.length ? rows.length : `${rows.length} / ${source.length}`;
    byId('count').textContent = dashboard ? `${shown} ${t('entries')}` : '';
    const empty = { events: 'noEvents', logs: 'noLogs', players: 'noPlayers' };
    if (!rows.length) {
        byId('entries').replaceChildren(element('p',
            t(dashboard ? source.length ? 'noMatches' : empty[view] : 'waiting'), 'empty'));
        return;
    }
    const headers = view === 'events' ? ['date', 'event', 'detail'] : view === 'logs' ? ['date', 'line']
        : ['character', 'steam', 'lastSeen'];
    const table = element('table');
    const head = table.createTHead().insertRow();
    for (const header of headers) {
        const column = element('th', t(header), ['date', 'lastSeen'].includes(header) ? 'time-column'
            : header === 'event' ? 'event-column' : '');
        column.scope = 'col';
        head.append(column);
    }
    const body = table.createTBody();
    for (const entry of rows) {
        const row = body.insertRow();
        for (const cell of cells(entry)) row.insertCell().append(cell);
    }
    byId('entries').replaceChildren(table);
}

function scheduleRender(redraw = false) {
    entriesDirty ||= redraw;
    if (renderPending) return;
    renderPending = true;
    requestAnimationFrame(() => {
        renderPending = false;
        renderStatus();
        if (entriesDirty) renderEntries();
        entriesDirty = false;
    });
}

function activate(button) {
    view = button.dataset.view;
    for (const tab of byId('views').querySelectorAll('button')) tab.setAttribute('aria-pressed', tab === button);
    byId('search').value = filters[view];
    byId('categoryControl').hidden = view !== 'events';
    scheduleRender(true);
}

function setConnection(next) {
    connection = next;
    scheduleRender(view === 'players');
}

function updateState(id, state) {
    if (!trackedIds.has(id)) return;
    const previous = states.get(id);
    if (state && (previous?.ts ?? 0) > (state.ts ?? 0)) return;
    states.set(id, state);
    if (previous?.val === state?.val) return;
    if (id === `${namespace}.info.restartStatus`) restartFeedback = '';
    if (id === `${namespace}.info.dashboard`) {
        try {
            dashboard = JSON.parse(state?.val ?? 'null');
        } catch {
            dashboard = null;
        }
        scheduleRender(true);
    } else {
        scheduleRender(view === 'players' && id === `${namespace}.info.containerStatus`);
    }
}

function connect() {
    const socketClient = globalThis.io || globalThis.iob;
    if (!socketClient?.connect) return setConnection('readError');
    const base = new URL('../../', location.href);
    socket = socketClient.connect(location.origin + (globalThis.socketPath || ''), {
        path: base.pathname + 'socket.io', query: 'ws=true', name: namespace, timeout: 5000,
    });
    let generation = 0;
    let timeout;
    socket.on('stateChange', updateState);
    function load() {
        const current = ++generation;
        clearTimeout(timeout);
        timeout = setTimeout(() => setConnection('readError'), 8000);
        socket.emit('authenticate', (ok, secure) => {
            if (current !== generation || (secure && !ok)) return;
            socket.emit('subscribe', stateIds);
            socket.emit('getObject', 'system.config', (error, config) => {
                if (!error && current === generation && config?.common?.language) setLanguage(config.common.language);
            });
            socket.emit('getStates', stateIds, (error, snapshot) => {
                if (current !== generation) return;
                clearTimeout(timeout);
                if (error || !snapshot) return setConnection('readError');
                for (const id of stateIds) updateState(id, snapshot[id]);
                setConnection('connected');
            });
        });
    }
    socket.on('connect', load);
    socket.on('reconnect', load);
    for (const event of ['disconnect', 'connect_error', 'error']) {
        socket.on(event, () => {
            generation++;
            clearTimeout(timeout);
            setConnection('disconnected');
        });
    }
    timeout = setTimeout(() => setConnection('readError'), 8000);
}

function submitRestart(event) {
    if (event.submitter?.value !== 'restart') return;
    event.preventDefault();
    byId('restartDialog').close();
    if (!socket || byId('restartServer').disabled) return;
    restartPending = true;
    restartFeedback = '';
    scheduleRender();
    let completed = false;
    const finish = response => {
        if (completed) return;
        completed = true;
        clearTimeout(timeout);
        restartPending = false;
        if (response?.code !== 'accepted') {
            const errors = ['restartBusy', 'restartDenied', 'restartUnavailable'];
            restartFeedback = errors.includes(response?.code) ? response.code : 'restartNoReply';
        }
        scheduleRender();
    };
    const timeout = setTimeout(finish, 8000);
    socket.emit('sendTo', namespace, 'restartServer', { confirmed: true }, finish);
}

byId('instance').textContent = namespace;
byId('restartServer').addEventListener('click', () => {
    const detected = dashboard?.players?.filter(player => player.online).length;
    byId('onlinePlayers').textContent = detected === undefined ? '' : `${t('restartOnline')} · ${detected}`;
    byId('restartDialog').showModal();
});
byId('restartForm').addEventListener('submit', submitRestart);
byId('views').addEventListener('click', event => {
    const button = event.target.closest('button[data-view]');
    if (button) activate(button);
});
byId('search').addEventListener('input', event => {
    filters[view] = event.target.value;
    scheduleRender(true);
});
byId('category').addEventListener('change', () => scheduleRender(true));
setLanguage(navigator.language);
connect();
