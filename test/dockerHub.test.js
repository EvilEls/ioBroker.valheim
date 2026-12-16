'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { dockerHubVersion } = require('../lib/dockerHub');

test('Docker Hub identifies the published Valheim build by digest', async () => {
    const repository = 'lloesche/valheim-server';
    const latest = { digest: 'sha256:' + 'a'.repeat(64), last_updated: '2026-10-20T08:00:00Z' };
    const fetcher = async url => {
        assert.match(url, /\/namespaces\/lloesche\/repositories\/valheim-server\/tags/);
        return Response.json(url.endsWith('/latest') ? latest : {
            results: [{ name: 'sha-0ab6cdcc16dd', digest: latest.digest }],
        });
    };
    assert.deepEqual(await dockerHubVersion(repository, undefined, fetcher), {
        repository, digest: latest.digest, updatedAt: latest.last_updated,
        alias: 'sha-0ab6cdcc16dd', stableTag: '', stableDiffers: false,
    });
});

