import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { renderServiceWorker } from './build-sw.mjs';

const ORIGIN = 'https://taxi.example';
const VERSION = '1.2.3-abc1234';
const CURRENT_CACHE = `taxi-static-${VERSION}`;

function canonicalUrl(request) {
    if (typeof request === 'string') {
        return new URL(request, ORIGIN).href;
    }

    return new URL(request.url, ORIGIN).href;
}

function createFakeResponse(status = 200, body = 'ok', options = {}) {
    return {
        status,
        ok: status >= 200 && status < 300,
        body,
        redirected: Boolean(options.redirected),
        type: options.type ?? 'basic',
        headers: options.headers ?? {},
        clone() {
            return createFakeResponse(status, body, options);
        },
        async text() {
            return body;
        },
    };
}

function createServiceWorkerHarness(fetchImpl) {
    const cachesMap = new Map();
    const listeners = new Map();
    const skippedWaiting = vi.fn().mockResolvedValue(undefined);
    const claimed = vi.fn().mockResolvedValue(undefined);

    const openCache = (name) => {
        if (!cachesMap.has(name)) {
            cachesMap.set(name, new Map());
        }

        const store = cachesMap.get(name);

        return {
            async match(request) {
                return store.get(canonicalUrl(request)) ?? undefined;
            },
            async put(request, response) {
                store.set(canonicalUrl(request), response);
            },
            async keys() {
                return [...store.keys()].map((url) => ({ url }));
            },
        };
    };

    const caches = {
        async open(name) {
            return openCache(name);
        },
        async keys() {
            return [...cachesMap.keys()];
        },
        async delete(name) {
            return cachesMap.delete(name);
        },
    };

    const self = {
        location: { origin: ORIGIN },
        addEventListener(type, listener) {
            const list = listeners.get(type) ?? [];
            list.push(listener);
            listeners.set(type, list);
        },
        skipWaiting: skippedWaiting,
        clients: { claim: claimed },
    };

    const sandbox = {
        self,
        caches,
        fetch: fetchImpl,
        URL,
        Response: globalThis.Response,
        console,
    };

    const rendered = renderServiceWorker(readFileSync('resources/pwa/sw.js', 'utf8'), VERSION);
    vm.runInNewContext(rendered, sandbox);

    async function dispatchLifecycle(type) {
        let waitPromise = null;
        const event = {
            waitUntil(promise) {
                waitPromise = promise;
            },
        };

        for (const listener of listeners.get(type) ?? []) {
            listener(event);
        }

        if (waitPromise) {
            await waitPromise;
        }
    }

    async function dispatchFetch(request) {
        const event = {
            request,
            responsePromise: null,
            respondWith(promise) {
                this.responsePromise = promise;
            },
        };

        for (const listener of listeners.get('fetch') ?? []) {
            listener(event);
        }

        if (event.responsePromise) {
            return event.responsePromise;
        }

        return null;
    }

    return {
        cachesMap,
        dispatchLifecycle,
        dispatchFetch,
        openCache,
        store(name) {
            return cachesMap.get(name);
        },
        skippedWaiting,
        claimed,
        listeners,
    };
}

async function installAndActivate(harness, fetchImpl = vi.fn()) {
    harness.dispatchLifecycle = harness.dispatchLifecycle.bind(harness);
    const offlineResponse = createFakeResponse(200, '<!doctype html><title>offline</title>');

    fetchImpl.mockImplementation((request) => {
        if (canonicalUrl(request) === `${ORIGIN}/offline.html`) {
            return Promise.resolve(offlineResponse);
        }

        return Promise.resolve(createFakeResponse(200, 'network'));
    });

    await harness.dispatchLifecycle('install');
    await harness.dispatchLifecycle('activate');

    return offlineResponse;
}

describe('public/sw.js contract', () => {
    it('precaches only the static offline page during install and activates immediately', async () => {
        const fetchImpl = vi.fn();
        const harness = createServiceWorkerHarness(fetchImpl);

        await installAndActivate(harness, fetchImpl);

        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(canonicalUrl(fetchImpl.mock.calls[0][0])).toBe(`${ORIGIN}/offline.html`);
        expect(harness.skippedWaiting).toHaveBeenCalledTimes(1);
        expect([...harness.store(CURRENT_CACHE).keys()]).toEqual([`${ORIGIN}/offline.html`]);
        expect(harness.cachesMap.size).toBe(1);
    });

    it('cleans every cache from previous versions during activation', async () => {
        const fetchImpl = vi.fn();
        const harness = createServiceWorkerHarness(fetchImpl);

        harness.openCache('taxi-static-0.9.0-oldsha');
        harness.openCache('taxi-static-1.0.0-oldsha');
        harness.openCache('unrelated-legacy-cache');

        await installAndActivate(harness, fetchImpl);

        expect([...harness.cachesMap.keys()]).toEqual([CURRENT_CACHE]);
        expect(harness.claimed).toHaveBeenCalledTimes(1);
    });

    it('serves /build/assets/* cache-first and caches successful versioned responses only', async () => {
        const fetchImpl = vi.fn();
        const harness = createServiceWorkerHarness(fetchImpl);
        await installAndActivate(harness, fetchImpl);
        fetchImpl.mockReset();

        const assetRequest = {
            method: 'GET',
            url: `${ORIGIN}/build/assets/app-abc123.js`,
            mode: 'cors',
            destination: 'script',
        };
        const networkResponse = createFakeResponse(200, 'console.log(1)', { headers: { 'content-type': 'text/javascript' } });
        fetchImpl.mockResolvedValue(networkResponse);

        const first = await harness.dispatchFetch(assetRequest);

        expect(await first.text()).toBe('console.log(1)');
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(harness.store(CURRENT_CACHE).get(`${ORIGIN}/build/assets/app-abc123.js`)).toBeDefined();

        const second = await harness.dispatchFetch(assetRequest);

        expect(await second.text()).toBe('console.log(1)');
        expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('does not cache failed, redirected, opaque or non-asset responses', async () => {
        const fetchImpl = vi.fn();
        const harness = createServiceWorkerHarness(fetchImpl);
        await installAndActivate(harness, fetchImpl);
        fetchImpl.mockReset();

        const cases = [
            {
                url: `${ORIGIN}/build/assets/missing.js`,
                response: createFakeResponse(404, 'not found'),
            },
            {
                url: `${ORIGIN}/build/assets/redirect.js`,
                response: createFakeResponse(200, 'redirected', { redirected: true }),
            },
            {
                url: `${ORIGIN}/build/assets/opaque.js`,
                response: createFakeResponse(200, '', { type: 'opaque' }),
            },
        ];

        for (const testCase of cases) {
            fetchImpl.mockResolvedValueOnce(testCase.response);
            const response = await harness.dispatchFetch({
                method: 'GET',
                url: testCase.url,
                mode: 'cors',
                destination: 'script',
            });

            expect(response).toBe(testCase.response);
        }

        expect([...harness.store(CURRENT_CACHE).keys()]).toEqual([`${ORIGIN}/offline.html`]);

        for (const url of [
            `${ORIGIN}/api/orders/active`,
            `${ORIGIN}/api/orders`,
            `${ORIGIN}/client`,
            `${ORIGIN}/login`,
            `${ORIGIN}/manifest-client.webmanifest`,
        ]) {
            const response = await harness.dispatchFetch({
                method: 'GET',
                url,
                mode: 'cors',
                destination: '',
            });
            expect(response).toBeNull();
        }

        const nonGet = await harness.dispatchFetch({
            method: 'POST',
            url: `${ORIGIN}/build/assets/app-abc123.js`,
            mode: 'cors',
            destination: '',
        });
        expect(nonGet).toBeNull();
        expect([...harness.store(CURRENT_CACHE).keys()]).toEqual([`${ORIGIN}/offline.html`]);
    });

    it('keeps online navigations network-only and serves only /offline.html when navigation fails', async () => {
        const fetchImpl = vi.fn();
        const harness = createServiceWorkerHarness(fetchImpl);
        const offlineResponse = await installAndActivate(harness, fetchImpl);
        fetchImpl.mockReset();

        const navigationRequest = {
            method: 'GET',
            url: `${ORIGIN}/client`,
            mode: 'navigate',
            destination: 'document',
        };
        const onlineResponse = createFakeResponse(200, '<html>private client page</html>');
        fetchImpl.mockResolvedValueOnce(onlineResponse);

        const online = await harness.dispatchFetch(navigationRequest);

        expect(online).toBe(onlineResponse);
        expect([...harness.store(CURRENT_CACHE).keys()]).toEqual([`${ORIGIN}/offline.html`]);

        fetchImpl.mockRejectedValueOnce(new Error('offline'));
        const offline = await harness.dispatchFetch({
            ...navigationRequest,
            url: `${ORIGIN}/driver`,
        });

        expect(offline).toBe(offlineResponse);
        expect(await offline.text()).toContain('offline');

        fetchImpl.mockRejectedValueOnce(new Error('offline'));
        const documentFallback = await harness.dispatchFetch({
            method: 'GET',
            url: `${ORIGIN}/login`,
            mode: 'same-origin',
            destination: 'document',
        });
        expect(documentFallback).toBe(offlineResponse);
    });

    it('never caches private API, auth or HTML requests across online and logout-like traffic', async () => {
        const fetchImpl = vi.fn();
        const harness = createServiceWorkerHarness(fetchImpl);
        await installAndActivate(harness, fetchImpl);
        fetchImpl.mockReset();
        fetchImpl.mockImplementation(() => Promise.resolve(createFakeResponse(200, 'private')));

        for (const request of [
            { method: 'GET', url: `${ORIGIN}/api/orders/active`, mode: 'cors', destination: '' },
            { method: 'GET', url: `${ORIGIN}/api/location`, mode: 'cors', destination: '' },
            { method: 'POST', url: `${ORIGIN}/api/orders`, mode: 'cors', destination: '' },
            { method: 'GET', url: `${ORIGIN}/login`, mode: 'navigate', destination: 'document' },
            { method: 'GET', url: `${ORIGIN}/register`, mode: 'navigate', destination: 'document' },
            { method: 'GET', url: `${ORIGIN}/client`, mode: 'navigate', destination: 'document' },
        ]) {
            const response = await harness.dispatchFetch(request);

            if (request.mode !== 'navigate') {
                expect(response).toBeNull();
            }
        }

        expect([...harness.store(CURRENT_CACHE).keys()]).toEqual([`${ORIGIN}/offline.html`]);
    });
});
