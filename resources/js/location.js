import {
    getLastPosition,
    startGeolocationWatch,
    stopGeolocationWatch,
    subscribeGeolocationError,
    subscribePosition,
} from './geo.js';

export const LOCATION_ENDPOINT = '/api/location';
export const LOCATION_THROTTLE_MS = 5000;
export const LOCATION_MARKER_ID = 'user-location';
export const GEOLOCATION_UNAVAILABLE_MESSAGE =
    'Геолокация недоступна или не поддерживается этим браузером.';
export const GEOLOCATION_DENIED_MESSAGE =
    'Доступ к геолокации запрещен. Включите доступ к определению местоположения, чтобы показать вашу позицию.';
export const GEOLOCATION_ERROR_MESSAGE =
    'Не удалось определить ваше текущее местоположение.';
export const GEOLOCATION_YOUR_LOCATION_MESSAGE = 'Вы здесь';

let cleanupActiveTracking = null;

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

    const fetchImpl = options.fetch
        || options.fetchImpl
        || (typeof globalThis.fetch === 'function'
            ? globalThis.fetch.bind(globalThis)
            : null);

    if (typeof fetchImpl !== 'function') {
        return { ok: false, status: 0, data: null };
    }

    const root = options.document || (typeof document !== 'undefined' ? document : null);
    const token = options.csrfToken ?? options.token ?? getLocationCsrfToken(root);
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

function getEventWindow(options = {}) {
    if (Object.prototype.hasOwnProperty.call(options, 'window')) {
        return options.window;
    }

    try {
        if (typeof globalThis.window !== 'undefined' && globalThis.window !== null) {
            return globalThis.window;
        }
    } catch {
        return null;
    }

    return typeof globalThis !== 'undefined' ? globalThis : null;
}

function findLocationErrorElement(root) {
    if (!root) {
        return null;
    }

    if (typeof root.querySelector === 'function') {
        try {
            const direct = root.querySelector('[data-location-error]');

            if (direct) {
                return direct;
            }
        } catch {
            // Fall through to other lookups.
        }
    }

    if (typeof root.querySelectorAll === 'function') {
        try {
            const matches = Array.from(root.querySelectorAll('[data-location-error]'));

            if (matches.length > 0) {
                return matches[0];
            }
        } catch {
            // Fall through to tracking target lookups.
        }

        try {
            const tracks = Array.from(root.querySelectorAll('[data-location-track]'));

            for (const track of tracks) {
                if (track && typeof track.querySelector === 'function') {
                    const nested = track.querySelector('[data-location-error]');

                    if (nested) {
                        return nested;
                    }
                }
            }
        } catch {
            // Ignore lookup failures.
        }
    }

    return null;
}

function createLocationErrorElement(root) {
    const doc =
        root && typeof root.createElement === 'function'
            ? root
            : root?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);

    if (!doc || typeof doc.createElement !== 'function') {
        return null;
    }

    const element = doc.createElement('p');
    element.setAttribute?.('role', 'alert');
    element.setAttribute?.('data-location-error', '');
    element.setAttribute?.(
        'class',
        'rounded-card border border-taxi-danger/30 bg-red-50 px-4 py-3 text-sm text-red-900',
    );
    element.hidden = true;
    element.textContent = '';

    let host = null;

    if (root && typeof root.querySelectorAll === 'function') {
        try {
            host = Array.from(root.querySelectorAll('[data-location-track]'))[0] ?? null;
        } catch {
            host = null;
        }
    }

    if (!host) {
        host = root?.body ?? (root && typeof root.appendChild === 'function' ? root : null);
    }

    if (host && typeof host.appendChild === 'function') {
        try {
            host.appendChild(element);
        } catch {
            // Leave the element detached when the DOM cannot accept it.
        }
    }

    return element;
}

function getMapControllers(root, options = {}) {
    const controllers = [];

    const add = (controller) => {
        if (
            controller &&
            typeof controller === 'object' &&
            (typeof controller.addMarker === 'function' || typeof controller.updateMarker === 'function') &&
            !controllers.includes(controller)
        ) {
            controllers.push(controller);
        }
    };

    add(options.mapController);
    add(options.controller);
    add(options.map);

    if (Array.isArray(options.mapControllers)) {
        options.mapControllers.forEach(add);
    }

    if (Array.isArray(options.maps)) {
        options.maps.forEach(add);
    }

    if (root && root.__taxiMapController) {
        add(root.__taxiMapController);
    }

    if (root && typeof root.querySelectorAll === 'function') {
        let elements = [];

        try {
            elements = Array.from(root.querySelectorAll('[data-taxi-map]'));
        } catch {
            elements = [];
        }

        elements.forEach((element) => {
            if (element && element.__taxiMapController) {
                add(element.__taxiMapController);
            }
        });
    }

    return controllers;
}

function geolocationErrorMessage(error) {
    if (error && error.code === 1) {
        return GEOLOCATION_DENIED_MESSAGE;
    }

    return GEOLOCATION_ERROR_MESSAGE;
}

export function initLocationTracking(root = typeof document !== 'undefined' ? document : null, options = {}) {
    if (!root || typeof root.querySelectorAll !== 'function') {
        return null;
    }

    const targets = Array.from(root.querySelectorAll('[data-location-track]'));

    if (targets.length === 0) {
        return null;
    }

    if (typeof cleanupActiveTracking === 'function') {
        cleanupActiveTracking();
        cleanupActiveTracking = null;
    }

    const geolocation = Object.prototype.hasOwnProperty.call(options, 'geolocation')
        ? options.geolocation
        : (typeof globalThis.navigator !== 'undefined' && globalThis.navigator !== null
            ? globalThis.navigator.geolocation
            : null);

    let errorElement = findLocationErrorElement(root);

    const setError = (message) => {
        if (!errorElement) {
            errorElement = createLocationErrorElement(root);
        }

        if (!errorElement) {
            return;
        }

        errorElement.textContent = message;
        errorElement.hidden = message === '';
        errorElement.setAttribute?.('role', 'alert');
    };

    let markerControllers = new WeakSet();

    const applyPositionToMaps = (position) => {
        if (!position) {
            return;
        }

        const coords = [position.latitude, position.longitude];
        const controllers = getMapControllers(root, options);

        controllers.forEach((controller) => {
            try {
                let exists;

                if (typeof controller.hasMarker === 'function') {
                    exists = controller.hasMarker(LOCATION_MARKER_ID);
                } else if (typeof controller.getMarker === 'function') {
                    exists = Boolean(controller.getMarker(LOCATION_MARKER_ID));
                } else {
                    exists = markerControllers.has(controller);
                }

                if (exists && typeof controller.updateMarker === 'function') {
                    controller.updateMarker(LOCATION_MARKER_ID, { coords });
                    markerControllers.add(controller);
                } else if (typeof controller.addMarker === 'function') {
                    const addedId = controller.addMarker(LOCATION_MARKER_ID, {
                        coords,
                        properties: { hintContent: GEOLOCATION_YOUR_LOCATION_MESSAGE },
                        options: { preset: 'islands#blueCircleDotIcon' },
                    });

                    if (addedId !== null) {
                        markerControllers.add(controller);
                    }
                } else if (typeof controller.updateMarker === 'function') {
                    controller.updateMarker(LOCATION_MARKER_ID, { coords });
                }

                if (typeof controller.centerMap === 'function') {
                    controller.centerMap(coords);
                }
            } catch {
                // A map failure must not prevent location updates.
            }
        });
    };

    const cachedPosition = getLastPosition();
    if (cachedPosition) {
        applyPositionToMaps(cachedPosition);
    }

    const win = getEventWindow(options);
    const onMapInitialized = () => {
        const position = getLastPosition();

        if (position) {
            applyPositionToMaps(position);
        }
    };

    let mapReadyTarget = null;
    if (win && typeof win.addEventListener === 'function') {
        mapReadyTarget = win;
        try {
            win.addEventListener('taxi:map:initialized', onMapInitialized);
        } catch {
            mapReadyTarget = null;
        }
    }

    if (!geolocation || typeof geolocation.watchPosition !== 'function') {
        if (mapReadyTarget) {
            try {
                mapReadyTarget.removeEventListener?.('taxi:map:initialized', onMapInitialized);
            } catch {
                // Ignore cleanup failures.
            }
        }

        setError(GEOLOCATION_UNAVAILABLE_MESSAGE);
        return null;
    }

    const requestOptions = { ...options, document: root };

    let disposed = false;
    let lastAttemptAt = null;
    let inFlight = false;
    let pending = null;
    let timer = null;

    const flush = async () => {
        if (disposed || inFlight || !pending) {
            return;
        }

        const payload = pending;
        pending = null;
        inFlight = true;
        lastAttemptAt = Date.now();

        let result = { ok: false, status: 0, data: null };

        try {
            result = await updateLocation(payload.latitude, payload.longitude, requestOptions);
        } finally {
            inFlight = false;

            if (!disposed) {
                if (!result || !result.ok) {
                    lastAttemptAt = null;

                    if (pending && timer === null) {
                        void flush();
                    }
                } else if (pending && timer === null) {
                    const delay = Math.max(0, LOCATION_THROTTLE_MS - (Date.now() - lastAttemptAt));

                    if (delay === 0) {
                        void flush();
                    } else {
                        timer = setTimeout(() => {
                            timer = null;
                            void flush();
                        }, delay);
                    }
                }
            }
        }
    };

    const scheduleUpdate = (position) => {
        if (disposed) {
            return;
        }

        pending = {
            latitude: position.latitude,
            longitude: position.longitude,
        };

        if (inFlight || timer !== null) {
            return;
        }

        const delay = lastAttemptAt === null
            ? 0
            : Math.max(0, LOCATION_THROTTLE_MS - (Date.now() - lastAttemptAt));

        if (delay === 0) {
            void flush();
        } else {
            timer = setTimeout(() => {
                timer = null;
                void flush();
            }, delay);
        }
    };

    const unsubscribePosition = subscribePosition((position) => {
        setError('');
        applyPositionToMaps(position);
        scheduleUpdate(position);
    });

    const unsubscribeError = subscribeGeolocationError((error) => {
        setError(geolocationErrorMessage(error));
        // Apply last valid position from sessionStorage as fallback
        const cachedPosition = getLastPosition();
        if (cachedPosition) {
            applyPositionToMaps(cachedPosition);
        }
    });

    const cleanup = () => {
        disposed = true;
        unsubscribePosition();
        unsubscribeError();
        stopGeolocationWatch();

        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }

        pending = null;

        if (mapReadyTarget) {
            try {
                mapReadyTarget.removeEventListener?.('taxi:map:initialized', onMapInitialized);
            } catch {
                // Ignore cleanup failures.
            }
        }

        try {
            win?.removeEventListener?.('pagehide', cleanup);
            win?.removeEventListener?.('beforeunload', cleanup);
        } catch {
            // Ignore cleanup failures.
        }
    };
    cleanupActiveTracking = cleanup;

    try {
        win?.addEventListener?.('pagehide', cleanup);
        win?.addEventListener?.('beforeunload', cleanup);
    } catch {
        // Ignore lifecycle listener failures.
    }

    const watchId = startGeolocationWatch({
        ...options,
        geolocation,
    });

    if (watchId === null) {
        cleanup();

        if (cleanupActiveTracking === cleanup) {
            cleanupActiveTracking = null;
        }

        setError(
            options.geolocationErrorMessage
                || (typeof geolocation.watchPosition === 'function'
                    ? GEOLOCATION_ERROR_MESSAGE
                    : GEOLOCATION_UNAVAILABLE_MESSAGE),
        );

        return null;
    }

    return watchId;
}
