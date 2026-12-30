const SW_VERSION = '__SW_VERSION__';
const CACHE_NAME = 'taxi-static-__SW_VERSION__';
const OFFLINE_URL = '/offline.html';
const STATIC_ASSET_PREFIX = '/build/assets/';

function isCacheableResponse(response) {
    return Boolean(response)
        && response.status === 200
        && response.ok !== false
        && response.redirected !== true
        && response.type !== 'opaque'
        && response.type !== 'opaqueredirect';
}

function isSameOriginStaticAsset(url) {
    const origin = self.location?.origin ?? '';

    return url.origin === origin && url.pathname.startsWith(STATIC_ASSET_PREFIX);
}

self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE_NAME);
        const response = await fetch(OFFLINE_URL, { cache: 'reload' });

        if (!isCacheableResponse(response)) {
            throw new Error('Unable to precache the offline page');
        }

        await cache.put(OFFLINE_URL, response);
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        const staleKeys = keys.filter((key) => key !== CACHE_NAME);

        await Promise.all(staleKeys.map((key) => caches.delete(key)));

        if (self.clients && typeof self.clients.claim === 'function') {
            await self.clients.claim();
        }
    })());
});

self.addEventListener('fetch', (event) => {
    const request = event.request;

    if (!request || request.method !== 'GET') {
        return;
    }

    let url;

    try {
        url = new URL(request.url);
    } catch {
        return;
    }

    if (request.mode === 'navigate' || request.destination === 'document') {
        event.respondWith((async () => {
            try {
                return await fetch(request);
            } catch {
                const cache = await caches.open(CACHE_NAME);
                const offlineResponse = await cache.match(OFFLINE_URL);

                if (offlineResponse) {
                    return offlineResponse;
                }

                return new Response('Offline', {
                    status: 503,
                    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
                });
            }
        })());

        return;
    }

    if (!isSameOriginStaticAsset(url)) {
        return;
    }

    event.respondWith((async () => {
        const cache = await caches.open(CACHE_NAME);
        const cachedResponse = await cache.match(request);

        if (cachedResponse) {
            return cachedResponse;
        }

        try {
            const response = await fetch(request);

            if (isCacheableResponse(response)) {
                try {
                    await cache.put(request, response.clone());
                } catch {
                    // Caching failure must not fail an otherwise successful network response.
                }
            }

            return response;
        } catch (error) {
            const fallback = await cache.match(request);

            if (fallback) {
                return fallback;
            }

            throw error;
        }
    })());
});
