export const LOCATION_ENDPOINT = '/api/location';

export function getLocationCsrfToken(root = typeof document !== 'undefined' ? document : null) {
    if (!root || typeof root.querySelector !== 'function') {
        return '';
    }

    const meta = root.querySelector('meta[name="csrf-token"]');

    return meta ? String(meta.getAttribute('content') || '') : '';
}

export function locationRequestHeaders(token) {
    const headers = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
    };

    if (typeof token === 'string' && token.length > 0) {
        headers['X-CSRF-TOKEN'] = token;
    }

    return headers;
}

export function isValidLocation(latitude, longitude) {
    return (
        typeof latitude === 'number' &&
        Number.isFinite(latitude) &&
        latitude >= -90 &&
        latitude <= 90 &&
        typeof longitude === 'number' &&
        Number.isFinite(longitude) &&
        longitude >= -180 &&
        longitude <= 180
    );
}

export async function updateLocation(latitude, longitude, options = {}) {
    if (!isValidLocation(latitude, longitude)) {
        return { ok: false, status: 422, data: null };
    }

    const fetchImpl = options.fetch || (typeof globalThis.fetch === 'function'
        ? globalThis.fetch.bind(globalThis)
        : null);

    if (typeof fetchImpl !== 'function') {
        return { ok: false, status: 0, data: null };
    }

    const root = options.document || (typeof document !== 'undefined' ? document : null);
    const token = options.csrfToken ?? getLocationCsrfToken(root);
    const endpoint = options.endpoint || LOCATION_ENDPOINT;

    try {
        const response = await fetchImpl(endpoint, {
            method: 'PUT',
            headers: locationRequestHeaders(token),
            body: JSON.stringify({ latitude, longitude }),
            credentials: 'same-origin',
        });

        let data = null;
        if (typeof response.json === 'function') {
            try {
                data = await response.json();
            } catch {
                data = null;
            }
        }

        const status = typeof response.status === 'number' ? response.status : 0;
        const ok = typeof response.ok === 'boolean' ? response.ok : status >= 200 && status < 300;

        return { ok, status, data };
    } catch {
        return { ok: false, status: 0, data: null };
    }
}

export function initLocationTracking(root = typeof document !== 'undefined' ? document : null, options = {}) {
    if (!root || typeof root.querySelectorAll !== 'function') {
        return null;
    }

    const targets = Array.from(root.querySelectorAll('[data-location-track]'));

    if (targets.length === 0) {
        return null;
    }

    const geolocation = options.geolocation
        || (typeof globalThis.navigator !== 'undefined' ? globalThis.navigator.geolocation : null);

    if (!geolocation || typeof geolocation.watchPosition !== 'function') {
        return null;
    }

    const requestOptions = { ...options, document: root };

    let lastSentAt = 0;
    let inFlight = false;
    let pending = null;
    let timer = null;

    const flush = async () => {
        if (inFlight || !pending) {
            return;
        }

        const { latitude, longitude } = pending;
        pending = null;
        inFlight = true;
        lastSentAt = Date.now();

        try {
            await updateLocation(latitude, longitude, requestOptions);
        } finally {
            inFlight = false;

            if (pending && !timer) {
                const delay = Math.max(0, 1000 - (Date.now() - lastSentAt));
                timer = setTimeout(() => {
                    timer = null;
                    void flush();
                }, delay);
            }
        }
    };

    return geolocation.watchPosition(
        (position) => {
            pending = {
                latitude: position && position.coords ? position.coords.latitude : null,
                longitude: position && position.coords ? position.coords.longitude : null,
            };

            if (!inFlight && !timer && Date.now() - lastSentAt >= 1000) {
                void flush();
            } else if (!timer) {
                const delay = Math.max(0, 1000 - (Date.now() - lastSentAt));
                timer = setTimeout(() => {
                    timer = null;
                    void flush();
                }, delay);
            }
        },
        undefined,
        {
            enableHighAccuracy: true,
            maximumAge: 30000,
            timeout: 30000,
        },
    );
}
