'use strict';

const TTL = 6 * 60 * 60 * 1000;
const RETRY = 15 * 60 * 1000;
const versionPattern = /^v?(\d+)\.(\d+)\.(\d+)(?:-(\d+))?$/;
const digestPattern = /^sha256:[a-f0-9]{64}$/;

function compareVersionTags(left, right) {
    const a = versionPattern.exec(left).slice(1);
    const b = versionPattern.exec(right).slice(1);
    for (let index = 0; index < a.length; index++) {
        const difference = Number(a[index] ?? -1) - Number(b[index] ?? -1);
        if (difference) return difference;
    }
    return 0;
}

async function dockerHubVersion(repository, signal, fetcher = fetch) {
    const [namespace, name] = repository.split('/');
    const base = 'https://hub.docker.com/v2/namespaces/' + namespace + '/repositories/' + name + '/tags';
    const request = async suffix => {
        const timeout = AbortSignal.timeout(6000);
        const response = await fetcher(base + suffix, {
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
            headers: { Accept: 'application/json' },
        });
        if (!response.ok) throw new Error('Docker Hub HTTP ' + response.status);
        return response.json();
    };
    const [latest, listed] = await Promise.allSettled([request('/latest'), request('?page_size=100&ordering=last_updated')]);
    if (latest.status === 'rejected') throw latest.reason;
    const { digest, last_updated: updatedAt } = latest.value;
    if (!digestPattern.test(digest ?? '') || !Number.isFinite(Date.parse(updatedAt))) {
        throw new Error('Invalid Docker Hub tag metadata');
    }
    const tags = Array.isArray(listed.value?.results) ? listed.value.results : [];
    const stable = tags.filter(tag => versionPattern.test(tag?.name ?? '') && digestPattern.test(tag?.digest ?? ''))
        .sort((a, b) => compareVersionTags(b.name, a.name));
    const alias = stable.find(tag => tag.digest === digest)?.name
        ?? tags.find(tag => tag?.digest === digest && /^sha-[a-f0-9]{7,40}$/.test(tag?.name ?? ''))?.name
        ?? '';
    return {
        repository, digest, updatedAt, alias,
        stableTag: stable[0]?.name ?? '',
        stableDiffers: Boolean(stable[0] && stable[0].digest !== digest),
    };
}

function startDockerHubMonitor(adapter, repository, signal) {
    const stateId = 'info.dockerImageLatest';
    let timer;
    let last = {};
    let stopped = false;

    async function refresh() {
        let delay = TTL;
        try {
            const metadata = await dockerHubVersion(repository, signal);
            last = { ...metadata, checkedAt: new Date().toISOString(), error: '' };
        } catch {
            if (stopped || signal?.aborted) return;
            last = { ...last, repository, error: 'unavailable' };
            delay = RETRY;
        }
        if (stopped || signal?.aborted) return;
        try {
            await adapter.setStateChangedAsync(stateId, JSON.stringify(last), true);
        } catch (error) {
            if (!stopped) adapter.log.warn('Docker Hub status could not be saved: ' + error.message);
        } finally {
            if (!stopped) timer = setTimeout(() => void refresh(), delay);
        }
    }

    void (async () => {
        try {
            const cached = JSON.parse((await adapter.getStateAsync(stateId))?.val || '{}');
            if (cached?.repository === repository) last = cached;
        } catch {
            // Recover from a missing or invalid cached state.
        }
        if (stopped || signal?.aborted) return;
        const age = Date.now() - Date.parse(last.checkedAt);
        if (!last.error && age >= 0 && age < TTL) timer = setTimeout(() => void refresh(), TTL - age);
        else void refresh();
    })();

    return () => {
        stopped = true;
        clearTimeout(timer);
    };
}

module.exports = { dockerHubVersion, startDockerHubMonitor };
