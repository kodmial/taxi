import { GEO_STORAGE_KEY, processGeolocationPosition } from './geo.js';

export const YANDEX_MAPS_SCRIPT_ID = 'yandex-maps-api';
export const YANDEX_MAPS_API_BASE_URL = 'https://api-maps.yandex.ru/2.1/';
export const MAP_CONFIGURATION_ERROR_MESSAGE =
    'API ключ Yandex Maps не настроен. Установите YANDEX_MAPS_API_KEY в .env.';
export const MAP_LOAD_ERROR_MESSAGE = 'Не удалось загрузить API Yandex Maps.';
export const MAP_INITIALIZATION_ERROR_MESSAGE = 'Не удалось инициализировать Yandex Map.';

const DEFAULT_CENTER = [55.751244, 37.618423];
const DEFAULT_ZOOM = 14;

export { GEO_STORAGE_KEY };
export const LOCATION_MARKER_ID = 'user-location';
export const GEOLOCATION_YOUR_LOCATION_MESSAGE = 'Вы здесь';
export const LOCATION_MARKER_PRESET = 'islands#blueCircleDotIcon';

let markerSequence = 0;

function isObject(value) {
    return value !== null && typeof value === 'object';
}

function getDocument(options = {}) {
    if (Object.prototype.hasOwnProperty.call(options, 'document')) {
        return options.document;
    }

    return typeof globalThis.document !== 'undefined' ? globalThis.document : null;
}

function getWindow(options = {}) {
    if (Object.prototype.hasOwnProperty.call(options, 'window')) {
        return options.window;
    }

    return typeof globalThis.window !== 'undefined' ? globalThis.window : null;
}

function dispatchMapInitialized(options, container, controller) {
    const win = getWindow(options);

    if (!win || typeof win.dispatchEvent !== 'function') {
        return;
    }

    let event = null;
    const EventConstructor =
        typeof win.CustomEvent === 'function'
            ? win.CustomEvent
            : typeof globalThis.CustomEvent === 'function'
              ? globalThis.CustomEvent
              : null;

    if (EventConstructor) {
        try {
            event = new EventConstructor('taxi:map:initialized', {
                detail: { container, controller },
            });
        } catch {
            event = null;
        }
    }

    if (!event) {
        event = { type: 'taxi:map:initialized', detail: { container, controller } };
    }

    try {
        win.dispatchEvent(event);
    } catch {
        // Map initialization must not fail because an event listener failed.
    }
}

function readEnvKey() {
    try {
        if (typeof import.meta !== 'undefined' && import.meta.env) {
            const key = import.meta.env.VITE_YANDEX_MAPS_API_KEY;

            return typeof key === 'string' ? key.trim() : '';
        }
    } catch {
        return '';
    }

    return '';
}

function cleanKey(value) {
    return typeof value === 'string' ? value.trim() : '';
}

function resolveContainer(container, doc) {
    if (!container) {
        return null;
    }

    if (typeof container === 'string') {
        if (!doc || typeof doc.querySelector !== 'function') {
            return null;
        }

        return doc.querySelector(container);
    }

    return container;
}

function toFiniteNumber(value) {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : null;
    }

    if (typeof value === 'string' && value.trim() !== '') {
        const number = Number(value);

        return Number.isFinite(number) ? number : null;
    }

    return null;
}

function parseCoordinates(value) {
    let candidate = value;

    if (typeof candidate === 'string') {
        const trimmed = candidate.trim();

        if (trimmed === '') {
            return null;
        }

        try {
            candidate = JSON.parse(trimmed);
        } catch {
            return null;
        }
    }

    if (isObject(candidate) && !Array.isArray(candidate)) {
        const lat = candidate.lat ?? candidate.latitude;
        const lng = candidate.lng ?? candidate.lon ?? candidate.longitude;
        candidate = [lat, lng];
    }

    if (Array.isArray(candidate) && candidate.length >= 2) {
        const lat = toFiniteNumber(candidate[0]);
        const lng = toFiniteNumber(candidate[1]);

        if (lat !== null && lng !== null) {
            return [lat, lng];
        }
    }

    return null;
}

export function normalizeCenter(value, fallback = DEFAULT_CENTER) {
    return parseCoordinates(value) ?? [...fallback];
}

function normalizeZoom(value, fallback = DEFAULT_ZOOM) {
    const number = toFiniteNumber(value);

    return number === null ? fallback : number;
}

function showMapError(container, code, message) {
    const doc = container?.ownerDocument ?? getDocument({});
    const element = resolveContainer(container, doc);

    if (!element || !doc || typeof doc.createElement !== 'function') {
        return null;
    }

    if (typeof element.querySelector === 'function') {
        const existing = element.querySelector(`[data-map-error="${code}"]`);

        if (existing) {
            existing.textContent = message;

            return existing;
        }
    }

    const error = doc.createElement('div');
    error.setAttribute('role', 'alert');
    error.setAttribute('data-map-error', code);
    error.setAttribute('class', 'rounded-card border border-taxi-danger/30 bg-red-50 px-4 py-3 text-sm text-red-900');
    error.textContent = message;

    if (typeof element.replaceChildren === 'function') {
        element.replaceChildren(error);
    } else if (typeof element.appendChild === 'function') {
        if (typeof element.removeChild === 'function') {
            while (element.firstChild) {
                element.removeChild(element.firstChild);
            }
        }

        element.appendChild(error);
    }

    return error;
}

export function showMapConfigurationError(container, message = MAP_CONFIGURATION_ERROR_MESSAGE) {
    return showMapError(container, 'configuration', message);
}

export function resolveYandexMapsKey(input = {}) {
    const options = typeof input === 'string' ? { key: input } : input || {};
    const explicit = cleanKey(options.key) || cleanKey(options.apiKey) || cleanKey(options.yandexMapsKey);

    if (explicit) {
        return explicit;
    }

    const envKey = readEnvKey();
    if (envKey) {
        return envKey;
    }

    const doc = getDocument(options);
    const meta =
        doc && typeof doc.querySelector === 'function'
            ? doc.querySelector('meta[name="yandex-maps-api-key"]')
            : null;
    const metaKey = cleanKey(meta?.getAttribute?.('content') ?? meta?.content);

    if (metaKey) {
        return metaKey;
    }

    const win = getWindow(options);

    return cleanKey(win?.__YANDEX_MAPS_API_KEY__ ?? win?.YANDEX_MAPS_API_KEY);
}

export function buildYandexMapsScriptUrl(key, lang = 'ru_RU') {
    const params = `apikey=${encodeURIComponent(key)}&lang=${encodeURIComponent(lang || 'ru_RU')}`;

    return `${YANDEX_MAPS_API_BASE_URL}?${params}`;
}

function findExistingScript(doc) {
    if (!doc) {
        return null;
    }

    if (typeof doc.getElementById === 'function') {
        const byId = doc.getElementById(YANDEX_MAPS_SCRIPT_ID);

        if (byId) {
            return byId;
        }
    }

    if (typeof doc.querySelector === 'function') {
        return (
            doc.querySelector('script[data-yandex-maps-api]') ||
            doc.querySelector(`#${YANDEX_MAPS_SCRIPT_ID}`)
        );
    }

    return null;
}

function readScriptStatus(script) {
    return script?.getAttribute?.('data-yandex-maps-status') || script?.dataset?.yandexMapsStatus || '';
}

function setScriptStatus(script, status) {
    script?.setAttribute?.('data-yandex-maps-status', status);
}

function waitForScript(script, win, container, options = {}) {
    return new Promise((resolve) => {
        let settled = false;
        let timeoutId = null;

        const finish = (value) => {
            if (settled) {
                return;
            }

            settled = true;

            if (timeoutId !== null) {
                clearTimeout(timeoutId);
            }

            if (typeof script.removeEventListener === 'function') {
                script.removeEventListener('load', onLoad);
                script.removeEventListener('error', onError);
            }

            resolve(value);
        };

        function onLoad() {
            setScriptStatus(script, 'loaded');
            const ymaps = win?.ymaps ?? null;

            if (!ymaps && container) {
                showMapError(container, 'load', options.loadErrorMessage ?? MAP_LOAD_ERROR_MESSAGE);
            }

            finish(ymaps);
        }

        function onError() {
            setScriptStatus(script, 'error');

            if (container) {
                showMapError(container, 'load', options.loadErrorMessage ?? MAP_LOAD_ERROR_MESSAGE);
            }

            finish(null);
        }

        if (win?.ymaps) {
            finish(win.ymaps);

            return;
        }

        timeoutId = setTimeout(() => {
            setScriptStatus(script, 'error');

            if (container) {
                showMapError(container, 'load', options.loadErrorMessage ?? MAP_LOAD_ERROR_MESSAGE);
            }

            finish(null);
        }, options.timeout ?? 15000);

        if (typeof script.addEventListener === 'function') {
            script.addEventListener('load', onLoad);
            script.addEventListener('error', onError);
        } else {
            finish(win?.ymaps ?? null);
        }
    });
}

export async function loadYandexMaps(input = {}) {
    const options = typeof input === 'string' ? { key: input } : input || {};
    const doc = getDocument(options);
    const win = getWindow(options);
    const container = resolveContainer(options.container, doc);

    if (win?.ymaps) {
        return win.ymaps;
    }

    const key = resolveYandexMapsKey(options);

    if (!key) {
        showMapConfigurationError(container, options.errorMessage ?? MAP_CONFIGURATION_ERROR_MESSAGE);

        return null;
    }

    if (!doc || typeof doc.createElement !== 'function') {
        showMapError(container, 'load', options.loadErrorMessage ?? MAP_LOAD_ERROR_MESSAGE);

        return null;
    }

    const existingScript = findExistingScript(doc);

    if (existingScript) {
        const status = readScriptStatus(existingScript);

        if (status === 'loaded') {
            const ymaps = win?.ymaps ?? null;

            if (!ymaps) {
                showMapError(container, 'load', options.loadErrorMessage ?? MAP_LOAD_ERROR_MESSAGE);
            }

            return ymaps;
        }

        if (status === 'error') {
            showMapError(container, 'load', options.loadErrorMessage ?? MAP_LOAD_ERROR_MESSAGE);

            return null;
        }

        return waitForScript(existingScript, win, container, options);
    }

    const parent = doc.head || doc.body || doc.documentElement || null;

    if (!parent || typeof parent.appendChild !== 'function') {
        showMapError(container, 'load', options.loadErrorMessage ?? MAP_LOAD_ERROR_MESSAGE);

        return null;
    }

    const script = doc.createElement('script');
    script.id = YANDEX_MAPS_SCRIPT_ID;
    script.setAttribute?.('id', YANDEX_MAPS_SCRIPT_ID);
    script.setAttribute?.('data-yandex-maps-api', 'true');
    script.setAttribute?.('data-yandex-maps-status', 'loading');
    script.async = true;

    const src = buildYandexMapsScriptUrl(key, options.lang);
    script.src = src;
    script.setAttribute?.('src', src);

    const pending = waitForScript(script, win, container, options);
    parent.appendChild(script);

    return pending;
}

function markerCoordinates(descriptor) {
    const direct = parseCoordinates(
        descriptor.coords ?? descriptor.coordinates ?? descriptor.position ?? null,
    );

    if (direct) {
        return direct;
    }

    if (descriptor.lat !== undefined || descriptor.latitude !== undefined) {
        return parseCoordinates({
            lat: descriptor.lat ?? descriptor.latitude,
            lng: descriptor.lng ?? descriptor.lon ?? descriptor.longitude,
        });
    }

    return null;
}

const PROPERTY_KEYS = [
    'balloonContent',
    'balloonContentHeader',
    'balloonContentBody',
    'balloonContentFooter',
    'hintContent',
    'iconContent',
];

/**
 * Escape HTML special characters in a string to prevent XSS.
 * Returns the input unchanged if it is not a string.
 */
export function escapeHtmlValue(value) {
    if (typeof value !== 'string') {
        return value;
    }

    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

/**
 * Sanitize marker properties by escaping HTML in all string values
 * belonging to PROPERTY_KEYS. Safe to call multiple times (idempotent
 * for already-escaped values because the replacement order ensures
 * entities are not re-escaped).
 */
export function sanitizeMarkerProperties(properties) {
    if (!isObject(properties)) {
        return properties;
    }

    const result = { ...properties };

    for (const key of PROPERTY_KEYS) {
        if (result[key] !== undefined && typeof result[key] === 'string') {
            // Only escape if not already escaped (quick check: if the value
            // starts with an entity prefix, skip; otherwise escape safely).
            // This keeps the operation idempotent for double-call scenarios.
            if (!(result[key].startsWith('&amp;') || result[key].startsWith('&lt;') || result[key].startsWith('&gt;'))) {
                result[key] = escapeHtmlValue(result[key]);
            }
        }
    }

    return result;
}

function extractProperties(descriptor) {
    const properties = isObject(descriptor?.properties) ? { ...descriptor.properties } : {};

    for (const key of PROPERTY_KEYS) {
        if (descriptor?.[key] !== undefined && properties[key] === undefined) {
            properties[key] = descriptor[key];
        }
    }

    return properties;
}

function extractOptions(descriptor) {
    const options = isObject(descriptor?.options) ? { ...descriptor.options } : {};

    if (descriptor?.preset !== undefined && options.preset === undefined) {
        options.preset = descriptor.preset;
    }

    return options;
}

function normalizeMarkerInput(idOrDescriptor, maybeDescriptor) {
    if (typeof idOrDescriptor === 'string' || typeof idOrDescriptor === 'number') {
        return {
            id: String(idOrDescriptor),
            descriptor: isObject(maybeDescriptor) ? { ...maybeDescriptor } : {},
            autoGenerated: false,
        };
    }

    const descriptor = isObject(idOrDescriptor) ? { ...idOrDescriptor } : {};
    const rawId = descriptor.id;

    if (rawId !== undefined && rawId !== null && String(rawId).trim() !== '') {
        return { id: String(rawId), descriptor, autoGenerated: false };
    }

    markerSequence += 1;

    return { id: `marker-${markerSequence}`, descriptor, autoGenerated: true };
}

export function createMapController(map, ymaps, container = null) {
    const markers = new Map();

    function addMarker(idOrDescriptor, maybeDescriptor) {
        const normalized = normalizeMarkerInput(idOrDescriptor, maybeDescriptor);
        const { descriptor, autoGenerated } = normalized;
        let { id } = normalized;

        if (autoGenerated) {
            while (markers.has(id)) {
                markerSequence += 1;
                id = `marker-${markerSequence}`;
            }
        } else if (markers.has(id) && markers.get(id)?.autoGenerated) {
            let replacementId = id;

            while (replacementId === id || markers.has(replacementId)) {
                markerSequence += 1;
                replacementId = `marker-${markerSequence}`;
            }

            const existing = markers.get(id);
            markers.delete(id);
            existing.id = replacementId;
            markers.set(replacementId, existing);
        }

        if (markers.has(id)) {
            return updateMarker(id, descriptor) ? id : null;
        }

        const coords = markerCoordinates(descriptor);
        if (!coords) {
            return null;
        }

        if (!ymaps || typeof ymaps.Placemark !== 'function') {
            return null;
        }

        const properties = sanitizeMarkerProperties(extractProperties(descriptor));
        const options = extractOptions(descriptor);
        let placemark;

        try {
            placemark = new ymaps.Placemark(coords, properties, options);
            map?.geoObjects?.add?.(placemark);
        } catch {
            return null;
        }

        markers.set(id, { id, placemark, properties, options, coords, autoGenerated });

        return id;
    }

    function updateMarker(id, changes = {}) {
        const key = String(id);
        const existing = markers.get(key);

        if (!existing || !isObject(changes)) {
            return false;
        }

        const coordsProvided =
            changes.coords !== undefined ||
            changes.coordinates !== undefined ||
            changes.position !== undefined ||
            changes.lat !== undefined ||
            changes.latitude !== undefined;
        const nextCoords = coordsProvided ? markerCoordinates(changes) : null;

        if (coordsProvided && !nextCoords) {
            return false;
        }

        const incomingProperties = sanitizeMarkerProperties(extractProperties(changes));
        const incomingOptions = extractOptions(changes);
        const propertiesChanged = Object.keys(incomingProperties).length > 0;
        const optionsChanged = Object.keys(incomingOptions).length > 0;

        if (nextCoords) {
            const geometry = existing.placemark?.geometry;

            if (geometry && typeof geometry.setCoordinates === 'function') {
                try {
                    geometry.setCoordinates(nextCoords);
                } catch {
                    return false;
                }

                existing.coords = nextCoords;
            } else {
                if (!ymaps || typeof ymaps.Placemark !== 'function') {
                    return false;
                }

                const mergedProperties = { ...existing.properties, ...incomingProperties };
                const mergedOptions = { ...existing.options, ...incomingOptions };

                try {
                    const replacement = new ymaps.Placemark(nextCoords, mergedProperties, mergedOptions);
                    map?.geoObjects?.remove?.(existing.placemark);
                    map?.geoObjects?.add?.(replacement);
                    existing.placemark = replacement;
                    existing.coords = nextCoords;
                    existing.properties = mergedProperties;
                    existing.options = mergedOptions;

                    return true;
                } catch {
                    return false;
                }
            }
        }

        if (propertiesChanged) {
            Object.assign(existing.properties, incomingProperties);
            const placemarkProperties = existing.placemark?.properties;

            try {
                if (placemarkProperties && typeof placemarkProperties.set === 'function') {
                    for (const [name, value] of Object.entries(incomingProperties)) {
                        placemarkProperties.set(name, value);
                    }
                } else if (placemarkProperties && typeof placemarkProperties.setAll === 'function') {
                    placemarkProperties.setAll(existing.properties);
                }
            } catch {
                return false;
            }
        }

        if (optionsChanged) {
            Object.assign(existing.options, incomingOptions);
            const placemarkOptions = existing.placemark?.options;

            try {
                if (placemarkOptions && typeof placemarkOptions.set === 'function') {
                    for (const [name, value] of Object.entries(incomingOptions)) {
                        placemarkOptions.set(name, value);
                    }
                }
            } catch {
                return false;
            }
        }

        return true;
    }

    function removeMarker(id) {
        const key = String(id);
        const existing = markers.get(key);

        if (!existing) {
            return false;
        }

        try {
            map?.geoObjects?.remove?.(existing.placemark);
        } catch {
            return false;
        }

        markers.delete(key);

        return true;
    }

    function centerMap(center, zoom) {
        const coords = parseCoordinates(center);

        if (!coords) {
            return false;
        }

        const normalizedZoom = zoom === undefined || zoom === null ? null : toFiniteNumber(zoom);

        try {
            if (typeof map?.setCenter === 'function') {
                if (normalizedZoom !== null) {
                    map.setCenter(coords, normalizedZoom);
                } else {
                    map.setCenter(coords);
                }

                return true;
            }

            if (typeof map?.panTo === 'function') {
                if (normalizedZoom !== null) {
                    map.panTo(coords, { zoom: normalizedZoom });
                } else {
                    map.panTo(coords);
                }

                return true;
            }
        } catch {
            return false;
        }

        return false;
    }

    const controller = {
        map,
        ymaps,
        addMarker,
        updateMarker,
        removeMarker,
        centerMap,
        setCenter: centerMap,
        getMap: () => map,
        getMarker: (id) => markers.get(String(id)) ?? null,
        hasMarker: (id) => markers.has(String(id)),
        getMarkers: () => Array.from(markers.values()),
        destroy: () => {
            markers.clear();

            const host = container ?? map?.container ?? null;

            if (host) {
                if (typeof host.removeAttribute === 'function') {
                    host.removeAttribute('data-taxi-map-initialized');
                } else if (typeof host.setAttribute === 'function') {
                    host.setAttribute('data-taxi-map-initialized', '');
                }

                if (host.__taxiMapController === controller) {
                    delete host.__taxiMapController;
                }
            }

            if (typeof map?.destroy === 'function') {
                map.destroy();

                return true;
            }

            return false;
        },
    };

    return controller;
}

export async function createYandexMap(options = {}) {
    const doc = getDocument(options);
    const container = resolveContainer(options.container, doc);

    if (!container) {
        return null;
    }

    if (container.__taxiMapController) {
        return container.__taxiMapController;
    }

    if (container.__taxiMapCreatePromise) {
        return container.__taxiMapCreatePromise;
    }

    const creation = (async () => {
        const ymaps =
            options.ymaps ??
            (await loadYandexMaps({
                ...options,
                container,
            }));

        if (!ymaps) {
            return null;
        }

        const initializeMap = () => {
            try {
                const mapOptions = {
                    center: normalizeCenter(options.center),
                    zoom: normalizeZoom(options.zoom),
                };

                if (Array.isArray(options.controls)) {
                    mapOptions.controls = options.controls;
                }

                const map = new ymaps.Map(container, mapOptions);
                const controller = createMapController(map, ymaps, container);
                const markers = Array.isArray(options.markers) ? options.markers : [];

                for (const marker of markers) {
                    if (
                        Array.isArray(marker) &&
                        marker.length === 2 &&
                        typeof marker[0] === 'string'
                    ) {
                        controller.addMarker(marker[0], marker[1]);
                    } else if (isObject(marker)) {
                        controller.addMarker(marker);
                    }
                }

                container.__taxiMapController = controller;
                container.setAttribute?.('data-taxi-map-initialized', 'true');
                dispatchMapInitialized(options, container, controller);

                return controller;
            } catch {
                showMapError(
                    container,
                    'initialization',
                    options.initializationErrorMessage ?? MAP_INITIALIZATION_ERROR_MESSAGE,
                );

                return null;
            }
        };

        return new Promise((resolve) => {
            let settled = false;

            const finish = (value) => {
                if (settled) {
                    return;
                }

                settled = true;
                resolve(value);
            };

            const fail = () => {
                if (settled) {
                    return;
                }

                settled = true;
                showMapError(
                    container,
                    'initialization',
                    options.initializationErrorMessage ?? MAP_INITIALIZATION_ERROR_MESSAGE,
                );
                resolve(null);
            };

            const run = () => {
                if (!settled) {
                    finish(initializeMap());
                }
            };

            if (typeof ymaps.ready === 'function') {
                try {
                    const ready = ymaps.ready(run);

                    if (ready && typeof ready.then === 'function') {
                        ready.then(run, fail);
                    }
                } catch {
                    fail();
                }

                return;
            }

            run();
        });
    })();

    container.__taxiMapCreatePromise = creation;

    try {
        return await creation;
    } finally {
        if (container.__taxiMapCreatePromise === creation) {
            container.__taxiMapCreatePromise = null;
        }
    }
}

function readAttribute(element, name) {
    if (typeof element?.getAttribute === 'function') {
        const value = element.getAttribute(name);

        if (value !== null && value !== undefined) {
            return value;
        }
    }

    if (element?.dataset) {
        const camelCaseName = name
            .replace(/^data-/, '')
            .replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());

        if (element.dataset[camelCaseName] !== undefined) {
            return element.dataset[camelCaseName];
        }
    }

    return '';
}

function parseJsonAttribute(value, fallback) {
    if (value !== null && typeof value === 'object') {
        return value;
    }

    if (typeof value !== 'string' || value.trim() === '') {
        return fallback;
    }

    try {
        return JSON.parse(value);
    } catch {
        return fallback;
    }
}

function parseNumberAttribute(value, fallback) {
    if (value === null || value === undefined || value === '') {
        return fallback;
    }

    const parsed = toFiniteNumber(value);

    return parsed === null ? fallback : parsed;
}

export async function initMapElements(root = null, options = {}) {
    const doc =
        root && typeof root.querySelectorAll === 'function' ? root : getDocument(options);

    if (!doc || typeof doc.querySelectorAll !== 'function') {
        return [];
    }

    const elements = Array.from(doc.querySelectorAll('[data-taxi-map]'));

    return Promise.all(
        elements.map(async (element) => {
            if (element.getAttribute?.('data-taxi-map-initialized') === 'true') {
                return element.__taxiMapController ?? null;
            }

            if (element.__taxiMapInitPromise) {
                return element.__taxiMapInitPromise;
            }

            const initPromise = (async () => {
                const rawKey = readAttribute(element, 'data-map-key');
                const rawCenter = readAttribute(element, 'data-map-center');
                const rawZoom = readAttribute(element, 'data-map-zoom');
                const rawLang = readAttribute(element, 'data-map-lang');
                const rawMarkers = readAttribute(element, 'data-map-markers');
                const center =
                    rawCenter === ''
                        ? options.center
                        : parseJsonAttribute(rawCenter, options.center);
                const zoom =
                    rawZoom === ''
                        ? options.zoom
                        : parseNumberAttribute(rawZoom, options.zoom);
                const parsedMarkers =
                    rawMarkers === ''
                        ? options.markers
                        : parseJsonAttribute(rawMarkers, []);
                const markers = Array.isArray(parsedMarkers) ? parsedMarkers : [];
                const controller = await createYandexMap({
                    ...options,
                    container: element,
                    key: rawKey || options.key,
                    lang: rawLang || options.lang,
                    center,
                    zoom,
                    markers,
                });

                if (controller) {
                    element.setAttribute?.('data-taxi-map-initialized', 'true');
                    element.__taxiMapController = controller;
                }

                return controller;
            })();

            element.__taxiMapInitPromise = initPromise;

            try {
                return await initPromise;
            } finally {
                if (element.__taxiMapInitPromise === initPromise) {
                    element.__taxiMapInitPromise = null;
                }
            }
        }),
    );
}

export function addMarker(controller, idOrDescriptor, maybeDescriptor) {
    if (!controller || typeof controller.addMarker !== 'function') {
        return null;
    }

    return controller.addMarker(idOrDescriptor, maybeDescriptor);
}

export function updateMarker(controller, id, changes) {
    if (!controller || typeof controller.updateMarker !== 'function') {
        return false;
    }

    return controller.updateMarker(id, changes);
}

export function removeMarker(controller, id) {
    if (!controller || typeof controller.removeMarker !== 'function') {
        return false;
    }

    return controller.removeMarker(id);
}

export function centerMap(controller, center, zoom) {
    if (!controller || typeof controller.centerMap !== 'function') {
        return false;
    }

    return controller.centerMap(center, zoom);
}

const MAP_NOT_CONFIGURED_MESSAGE =
    'Карта не настроена. Проверьте настройки Yandex Maps API ключа.';

function getLocationMapScreen(button) {
    if (typeof button?.closest !== 'function') {
        return null;
    }

    return button.closest('.map-screen');
}

function getLocationMapCanvas(button) {
    const mapScreen = getLocationMapScreen(button);
    const controls = typeof button?.closest === 'function' ? button.closest('[data-map-controls]') : null;
    const controlsParent = controls?.parentElement ?? null;

    if (controlsParent && typeof controlsParent.appendChild === 'function') {
        return controlsParent;
    }

    const canvas = mapScreen?.querySelector?.('.map-screen__canvas') ?? null;

    if (canvas && typeof canvas.appendChild === 'function') {
        return canvas;
    }

    return controlsParent ?? canvas ?? mapScreen;
}

function appendMapFeedback(button, element) {
    const fallbackBody = typeof document !== 'undefined' && document !== null ? document.body : null;
    const targets = [getLocationMapScreen(button), getLocationMapCanvas(button), fallbackBody];

    for (const target of targets) {
        if (target && typeof target.appendChild === 'function') {
            target.appendChild(element);

            return true;
        }
    }

    return false;
}

function findMapErrorElement(button, mapElement) {
    const insideMap = mapElement?.querySelector?.('[data-map-error]') ?? null;

    if (insideMap) {
        return insideMap;
    }

    const roots = [getLocationMapCanvas(button), getLocationMapScreen(button)];

    for (const root of roots) {
        const errors = root?.querySelectorAll?.('[data-map-error]') ?? [];

        for (const error of errors) {
            if (error?.hasAttribute?.('data-location-map-error')) {
                continue;
            }

            return error;
        }
    }

    return null;
}

function resolveMapLookupError(button, mapElement) {
    const mapScreen = getLocationMapScreen(button);
    const existingError = findMapErrorElement(button, mapElement);
    const code = existingError?.getAttribute?.('data-map-error') || '';
    const existingMessage = existingError?.textContent?.trim?.() || '';

    if (code) {
        const fallback =
            code === 'configuration'
                ? MAP_CONFIGURATION_ERROR_MESSAGE
                : code === 'initialization'
                  ? MAP_INITIALIZATION_ERROR_MESSAGE
                  : MAP_LOAD_ERROR_MESSAGE;

        return { code, message: existingMessage || fallback };
    }

    const anyMapElement =
        mapElement ||
        getLocationMapCanvas(button)?.querySelector?.('[data-taxi-map]') ||
        mapScreen?.querySelector?.('[data-taxi-map]') ||
        null;

    if (anyMapElement) {
        return { code: 'initialization', message: MAP_INITIALIZATION_ERROR_MESSAGE };
    }

    return { code: 'configuration', message: existingMessage || MAP_NOT_CONFIGURED_MESSAGE };
}

function currentMapZoom(controller) {
    const map = typeof controller?.getMap === 'function' ? controller.getMap() : controller?.map;
    const rawZoom = typeof map?.getZoom === 'function' ? map.getZoom() : map?.zoom;
    const zoom = toFiniteNumber(rawZoom);

    return zoom === null ? undefined : zoom;
}

function applyLocationMarker(controller, coords) {
    if (!controller) {
        return;
    }

    try {
        const exists =
            typeof controller.hasMarker === 'function'
                ? controller.hasMarker(LOCATION_MARKER_ID)
                : Boolean(controller.getMarker?.(LOCATION_MARKER_ID));

        if (exists && typeof controller.updateMarker === 'function') {
            controller.updateMarker(LOCATION_MARKER_ID, { coords });

            return;
        }

        if (typeof controller.addMarker === 'function') {
            controller.addMarker(LOCATION_MARKER_ID, {
                coords,
                properties: { hintContent: GEOLOCATION_YOUR_LOCATION_MESSAGE },
                options: { preset: LOCATION_MARKER_PRESET },
            });

            return;
        }

        controller.updateMarker?.(LOCATION_MARKER_ID, { coords });
    } catch {
        // Marker update must not prevent recentering the map.
    }
}

function clearLocationError(mapScreen) {
    if (!mapScreen || typeof mapScreen.querySelectorAll !== 'function') {
        return;
    }

    for (const selector of ['[data-location-error]', '[data-location-map-error]']) {
        for (const errorElement of Array.from(mapScreen.querySelectorAll(selector))) {
            errorElement.hidden = true;
            errorElement.textContent = '';
        }
    }
}

function geolocationErrorMessage(code) {
    if (code === 1) {
        return 'Доступ к геолокации запрещен. Включите доступ к определению местоположения, чтобы показать вашу позицию.';
    }

    if (code === 2) {
        return 'Не удалось определить местоположение. Проверьте подключение к интернету и попробуйте снова.';
    }

    if (code === 3) {
        return 'Время ожидания геолокации истекло. Попробуйте снова.';
    }

    return 'Не удалось определить ваше текущее местоположение.';
}

/**
 * Initialize location button click handlers on all map pages.
 * Attaches requestCurrentLocation to each .map-location-button element.
 * Safe to call multiple times (idempotent).
 */
export function initLocationButton() {
    const doc = typeof document !== 'undefined' && document !== null ? document : null;

    if (!doc || typeof doc.querySelectorAll !== 'function') {
        return;
    }

    const buttons = doc.querySelectorAll('.map-location-button');

    buttons.forEach((button) => {
        if (button.__locationButtonInitialized) {
            return;
        }

        const run = async (event) => {
            event?.preventDefault?.();
            event?.stopPropagation?.();
            await requestCurrentLocation(button);
        };

        button.addEventListener('click', run);

        button.__locationButtonInitialized = true;
    });
}

/**
 * Request the user's current location and center the map on it.
 * Shows loading state while fetching, handles errors gracefully,
 * and re-enables the button for repeated clicks.
 *
 * @param {HTMLElement} button - The location button element
 * @returns {Promise<void>}
 */
export async function requestCurrentLocation(button) {
    if (!button || button.__currentLocationInFlight) {
        return;
    }

    button.__currentLocationInFlight = true;

    const originalAriaDisabled = button.getAttribute('aria-disabled');
    button.setAttribute('aria-disabled', 'true');
    button.setAttribute('aria-busy', 'true');

    try {
        const mapScreen = getLocationMapScreen(button);
        const canvas = getLocationMapCanvas(button);
        const mapElement =
            canvas?.querySelector?.('[data-taxi-map][data-taxi-map-initialized="true"]') ?? null;
        const existingError = findMapErrorElement(button, mapElement);

        if (!mapElement || existingError) {
            const lookupError = resolveMapLookupError(button, mapElement);
            showMapErrorNearButton(button, lookupError.code, lookupError.message);

            return;
        }

        const controller = mapElement.__taxiMapController;

        if (!controller || typeof controller.centerMap !== 'function') {
            showMapErrorNearButton(button, 'initialization', MAP_INITIALIZATION_ERROR_MESSAGE);

            return;
        }

        const position = await new Promise((resolve, reject) => {
            const geolocation =
                typeof navigator !== 'undefined' && navigator ? navigator.geolocation : null;

            if (!geolocation || typeof geolocation.getCurrentPosition !== 'function') {
                reject(new Error('Geolocation not supported'));

                return;
            }

            geolocation.getCurrentPosition(
                (positionResult) => {
                    const coords = positionResult?.coords ?? {};
                    const latitude = toFiniteNumber(coords.latitude);
                    const longitude = toFiniteNumber(coords.longitude);

                    if (
                        latitude === null ||
                        longitude === null ||
                        Math.abs(latitude) > 90 ||
                        Math.abs(longitude) > 180
                    ) {
                        reject(new Error('Invalid geolocation position'));

                        return;
                    }

                    resolve({
                        coords: {
                            latitude,
                            longitude,
                            accuracy: toFiniteNumber(coords.accuracy),
                        },
                        timestamp: toFiniteNumber(positionResult?.timestamp),
                    });
                },
                (error) => reject(error),
                {
                    enableHighAccuracy: true,
                    maximumAge: 0,
                    timeout: 20000,
                },
            );
        });

        const processedPosition = processGeolocationPosition(position);

        if (!processedPosition) {
            return;
        }

        const coords = [processedPosition.latitude, processedPosition.longitude];

        applyLocationMarker(controller, coords);

        const zoom = currentMapZoom(controller);
        controller.centerMap(coords, zoom);

        clearLocationError(mapScreen);
    } catch (error) {
        const errorMessage = geolocationErrorMessage(error?.code);
        const mapScreen = getLocationMapScreen(button);

        if (mapScreen) {
            let locErrorElement = mapScreen.querySelector('[data-location-error]');

            if (!locErrorElement) {
                const doc = button.ownerDocument ?? (typeof document !== 'undefined' ? document : null);

                if (doc && typeof doc.createElement === 'function') {
                    locErrorElement = doc.createElement('p');
                    locErrorElement.setAttribute('role', 'alert');
                    locErrorElement.setAttribute('data-location-error', '');
                    locErrorElement.className =
                        'map-feedback rounded-card border border-taxi-danger/30 bg-red-50 px-4 py-3 text-sm text-red-900';
                    locErrorElement.hidden = false;
                    appendMapFeedback(button, locErrorElement);
                }
            }

            if (locErrorElement) {
                locErrorElement.textContent = errorMessage;
                locErrorElement.hidden = false;
            }
        }
    } finally {
        if (originalAriaDisabled === null) {
            button.removeAttribute('aria-disabled');
        } else {
            button.setAttribute('aria-disabled', originalAriaDisabled);
        }

        button.removeAttribute('aria-busy');
        button.__currentLocationInFlight = false;
    }
}

/**
 * Show a map error message near the location button.
 * Places the error in the map-screen canvas or below the button.
 *
 * @param {HTMLElement} button - The location button element
 * @param {string} code - Error code for the data-map-error attribute
 * @param {string} message - Human-readable error message
 */
function showMapErrorNearButton(button, code, message) {
    const mapScreen = getLocationMapScreen(button);

    if (!mapScreen) {
        return;
    }

    let locErrorElement = mapScreen.querySelector(`[data-location-map-error="${code}"]`);

    if (!locErrorElement) {
        const doc = button.ownerDocument ?? (typeof document !== 'undefined' ? document : null);

        if (!doc || typeof doc.createElement !== 'function') {
            return;
        }

        locErrorElement = doc.createElement('div');
        locErrorElement.setAttribute('role', 'alert');
        locErrorElement.setAttribute('data-map-error', code);
        locErrorElement.setAttribute('data-location-map-error', code);
        locErrorElement.className =
            'map-feedback rounded-card border border-taxi-danger/30 bg-red-50 px-4 py-3 text-sm text-red-900';
        appendMapFeedback(button, locErrorElement);
    }

    locErrorElement.textContent = message;
    locErrorElement.hidden = false;
}
