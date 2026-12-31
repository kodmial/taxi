export const GEO_STORAGE_KEY = 'taxi.geo.last';
export const GEO_POSITION_EVENT = 'taxi:geo:position';
export const GEO_ERROR_EVENT = 'taxi:geo:error';

export const DEFAULT_GEOLOCATION_OPTIONS = Object.freeze({
    enableHighAccuracy: true,
    maximumAge: 30000,
    timeout: 30000,
});

const positionListeners = new Set();
const errorListeners = new Set();
let lastPosition = null;
let lastAcceptedTimestamp = null;
let activeWatch = null;

function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
}

export function isValidGeoCoordinates(latitude, longitude) {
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

function normalizeAccuracy(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function normalizePosition(candidate) {
    if (!candidate || typeof candidate !== 'object') {
        return null;
    }

    const latitude = candidate.latitude;
    const longitude = candidate.longitude;

    if (!isValidGeoCoordinates(latitude, longitude)) {
        return null;
    }

    const updatedAt = typeof candidate.updatedAt === 'string' && candidate.updatedAt.trim() !== ''
        ? candidate.updatedAt
        : new Date().toISOString();

    return {
        latitude,
        longitude,
        accuracy: normalizeAccuracy(candidate.accuracy),
        updatedAt,
    };
}

function positionFromCoordinates(coords) {
    if (!coords || typeof coords !== 'object') {
        return null;
    }

    return normalizePosition({
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: coords.accuracy,
    });
}

function getGlobalGeolocation() {
    try {
        if (typeof globalThis.navigator !== 'undefined' && globalThis.navigator !== null) {
            return globalThis.navigator.geolocation ?? null;
        }
    } catch {
        return null;
    }

    return null;
}

function getGlobalStorage() {
    try {
        if (typeof globalThis.sessionStorage !== 'undefined' && globalThis.sessionStorage !== null) {
            return globalThis.sessionStorage;
        }
    } catch {
        return null;
    }

    return null;
}

function resolveStorage(storage) {
    if (storage !== undefined) {
        return storage;
    }

    return getGlobalStorage();
}

function readStoredPosition(storage) {
    const store = resolveStorage(storage);

    if (!store || typeof store.getItem !== 'function') {
        return null;
    }

    try {
        const raw = store.getItem(GEO_STORAGE_KEY);

        if (typeof raw !== 'string' || raw.trim() === '') {
            return null;
        }

        return normalizePosition(JSON.parse(raw));
    } catch {
        return null;
    }
}

function persistPosition(position, storage) {
    const store = resolveStorage(storage);

    if (!store || typeof store.setItem !== 'function') {
        return;
    }

    try {
        store.setItem(GEO_STORAGE_KEY, JSON.stringify(position));
    } catch {
        // Storage may be unavailable (private mode, quota, security errors).
    }
}

function getWindow(options = {}) {
    if (hasOwn(options, 'window')) {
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

function dispatchWindowEvent(type, detail, options = {}) {
    const win = getWindow(options);
    const target =
        win && typeof win.dispatchEvent === 'function'
            ? win
            : typeof globalThis.dispatchEvent === 'function'
              ? globalThis
              : null;

    if (!target) {
        return;
    }

    let event = null;
    const EventConstructor =
        typeof win?.CustomEvent === 'function'
            ? win.CustomEvent
            : typeof globalThis.CustomEvent === 'function'
              ? globalThis.CustomEvent
              : null;

    if (EventConstructor) {
        try {
            event = new EventConstructor(type, { detail });
        } catch {
            event = null;
        }
    }

    if (!event) {
        event = { type, detail };
    }

    try {
        target.dispatchEvent(event);
    } catch {
        // Event dispatch must never break geolocation processing.
    }
}

function notifyPosition(position, options = {}) {
    const snapshot = { ...position };

    dispatchWindowEvent(GEO_POSITION_EVENT, snapshot, options);

    for (const listener of Array.from(positionListeners)) {
        try {
            listener(snapshot);
        } catch {
            // A subscriber failure must not stop other subscribers.
        }
    }
}

function notifyError(error, options = {}) {
    dispatchWindowEvent(GEO_ERROR_EVENT, error ?? null, options);

    for (const listener of Array.from(errorListeners)) {
        try {
            listener(error ?? null);
        } catch {
            // Ignore subscriber failures.
        }
    }

    if (typeof options.onError === 'function') {
        try {
            options.onError(error ?? null);
        } catch {
            // Ignore callback failures.
        }
    }
}

function resolvePositionTimestamp(position, options = {}) {
    const positionTimestamp =
        typeof position?.timestamp === 'number' && Number.isFinite(position.timestamp)
            ? position.timestamp
            : null;

    if (positionTimestamp !== null) {
        return positionTimestamp;
    }

    const optionTimestamp =
        typeof options.timestamp === 'number' && Number.isFinite(options.timestamp)
            ? options.timestamp
            : null;

    return optionTimestamp !== null ? optionTimestamp : Date.now();
}

/**
 * Process a geolocation position through the shared pipeline: validate and
 * normalize coordinates, reject stale positions, update the in-memory cache and
 * sessionStorage, and notify subscribers/window listeners.
 */
export function processGeolocationPosition(position, options = {}) {
    const coords = position && typeof position === 'object' ? position.coords : null;
    const nextPosition = positionFromCoordinates(coords);

    if (!nextPosition) {
        return null;
    }

    const timestamp = resolvePositionTimestamp(position, options);

    if (lastAcceptedTimestamp !== null && timestamp < lastAcceptedTimestamp) {
        return null;
    }

    lastAcceptedTimestamp = timestamp;
    lastPosition = nextPosition;
    persistPosition(nextPosition, options.sessionStorage);
    notifyPosition(nextPosition, options);

    return snapshotPosition(nextPosition);
}

function processGeolocationError(error, options = {}) {
    notifyError(error, options);
}

function snapshotPosition(position) {
    return position ? { ...position } : null;
}

function addLifecycleListeners(options) {
    const win = getWindow(options);
    const documentCandidate = hasOwn(options, 'document')
        ? options.document
        : typeof globalThis.document !== 'undefined'
          ? globalThis.document
          : null;
    const targets = [];

    const addTarget = (candidate) => {
        if (
            candidate &&
            typeof candidate.addEventListener === 'function' &&
            !targets.includes(candidate)
        ) {
            targets.push(candidate);
        }
    };

    addTarget(win);
    addTarget(documentCandidate);

    if (targets.length === 0) {
        addTarget(globalThis);
    }

    if (targets.length === 0) {
        return null;
    }

    const handler = () => {
        stopGeolocationWatch();
    };
    const registered = [];

    for (const target of targets) {
        try {
            target.addEventListener('pagehide', handler);
            target.addEventListener('beforeunload', handler);
            registered.push(target);
        } catch {
            // Try the remaining event targets.
        }
    }

    return registered.length > 0 ? { targets: registered, handler } : null;
}

function removeLifecycleListeners(registration) {
    if (!registration || !Array.isArray(registration.targets)) {
        return;
    }

    for (const target of registration.targets) {
        try {
            if (typeof target.removeEventListener === 'function') {
                target.removeEventListener('pagehide', registration.handler);
                target.removeEventListener('beforeunload', registration.handler);
            }
        } catch {
            // Ignore listener cleanup errors.
        }
    }
}

export function subscribePosition(listener) {
    if (typeof listener !== 'function') {
        return () => {};
    }

    positionListeners.add(listener);

    return () => {
        positionListeners.delete(listener);
    };
}

export function subscribeGeolocationError(listener) {
    if (typeof listener !== 'function') {
        return () => {};
    }

    errorListeners.add(listener);

    return () => {
        errorListeners.delete(listener);
    };
}

export function getLastPosition() {
    if (lastPosition === null) {
        const restored = readStoredPosition();

        if (restored) {
            lastPosition = restored;
        }
    }

    return snapshotPosition(lastPosition);
}

export function startGeolocationWatch(options = {}) {
    const settings = options || {};

    if (activeWatch) {
        return activeWatch.id;
    }

    const geolocation = hasOwn(settings, 'geolocation')
        ? settings.geolocation
        : getGlobalGeolocation();

    if (!geolocation || typeof geolocation.watchPosition !== 'function') {
        return null;
    }

    const positionOptions = settings.positionOptions ?? settings.watchOptions ?? DEFAULT_GEOLOCATION_OPTIONS;
    const record = {
        id: null,
        geolocation,
        lifecycle: null,
        options: settings,
    };

    activeWatch = record;

    let watchId;

    try {
        watchId = geolocation.watchPosition(
            (position) => {
                if (activeWatch !== record) {
                    return;
                }

                processGeolocationPosition(position, settings);
            },
            (error) => {
                if (activeWatch !== record) {
                    return;
                }

                processGeolocationError(error, settings);
            },
            positionOptions,
        );
    } catch (error) {
        if (activeWatch === record) {
            activeWatch = null;
        }

        processGeolocationError(error, settings);

        return null;
    }

    record.id = watchId;

    if (activeWatch !== record) {
        try {
            if (typeof geolocation.clearWatch === 'function') {
                geolocation.clearWatch(watchId);
            }
        } catch {
            // Ignore clearWatch failures.
        }

        return null;
    }

    record.lifecycle = addLifecycleListeners(settings);

    return watchId;
}

export function stopGeolocationWatch() {
    if (!activeWatch) {
        return false;
    }

    const current = activeWatch;
    activeWatch = null;
    removeLifecycleListeners(current.lifecycle);

    try {
        if (current.geolocation && typeof current.geolocation.clearWatch === 'function') {
            current.geolocation.clearWatch(current.id);
        }
    } catch {
        // Ignore clearWatch failures.
    }

    return true;
}

lastPosition = readStoredPosition();
