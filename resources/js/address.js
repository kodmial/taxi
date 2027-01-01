import {
    getLastPosition,
    startGeolocationWatch,
    subscribeGeolocationError,
    subscribePosition,
} from './geo.js';
import { loadYandexMaps } from './yandex-maps.js';

export const ADDRESS_FIELDS = Object.freeze(['pickup', 'destination']);
export const ADDRESS_MARKER_IDS = Object.freeze({
    pickup: 'address-pickup',
    destination: 'address-destination',
});
export const ADDRESS_RESULT_FIELDS = Object.freeze([
    'pickup_address',
    'pickup_lat',
    'pickup_lng',
    'destination_address',
    'destination_lat',
    'destination_lng',
]);
export const EMPTY_ADDRESS_MESSAGE = 'Введите адрес.';
export const PICKUP_EMPTY_MESSAGE = 'Введите адрес посадки.';
export const DESTINATION_EMPTY_MESSAGE = 'Введите адрес назначения.';
export const GEOCODER_ERROR_MESSAGE = 'Не удалось найти адрес. Пожалуйста, попробуйте снова.';
export const GEOLOCATION_MANUAL_MESSAGE =
    'Определение местоположения недоступно. Введите адрес посадки вручную.';
export const ORDER_SUBMIT_ERROR_MESSAGE = 'Не удалось создать заказ. Пожалуйста, попробуйте снова.';
export const ORDER_CONFLICT_MESSAGE = 'У вас уже есть активный заказ.';
export const SELECT_ON_MAP_MESSAGE = 'Выберите точку на карте.';

function isObject(value) {
    return value !== null && typeof value === 'object';
}

function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
}

function finiteNumber(value) {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : null;
    }

    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value);

        return Number.isFinite(parsed) ? parsed : null;
    }

    return null;
}

export function isValidAddressCoordinates(lat, lng) {
    const latitude = finiteNumber(lat);
    const longitude = finiteNumber(lng);

    return (
        latitude !== null
        && longitude !== null
        && latitude >= -90
        && latitude <= 90
        && longitude >= -180
        && longitude <= 180
    );
}

export function normalizeAddressCoordinates(value) {
    let candidate = value;

    if (typeof candidate === 'string' && candidate.trim() !== '') {
        try {
            candidate = JSON.parse(candidate);
        } catch {
            return null;
        }
    }

    if (Array.isArray(candidate) && candidate.length >= 2) {
        candidate = { lat: candidate[0], lng: candidate[1] };
    }

    if (!isObject(candidate)) {
        return null;
    }

    const lat = finiteNumber(candidate.lat ?? candidate.latitude);
    const lng = finiteNumber(candidate.lng ?? candidate.lon ?? candidate.longitude);

    if (!isValidAddressCoordinates(lat, lng)) {
        return null;
    }

    return { lat, lng };
}

function readProperty(geoObject, key) {
    const properties = geoObject?.properties;

    if (properties && typeof properties.get === 'function') {
        try {
            const value = properties.get(key);

            if (value !== undefined && value !== null) {
                return value;
            }
        } catch {
            // Fall through to plain object access.
        }
    }

    if (properties && key in properties && properties[key] !== undefined) {
        return properties[key];
    }

    if (geoObject && key in geoObject && geoObject[key] !== undefined) {
        return geoObject[key];
    }

    return undefined;
}

function geoObjectAddress(geoObject) {
    if (!isObject(geoObject)) {
        return '';
    }

    let addressLine = null;

    if (typeof geoObject.getAddressLine === 'function') {
        try {
            addressLine = geoObject.getAddressLine();
        } catch {
            addressLine = null;
        }
    }

    const candidates = [
        addressLine,
        readProperty(geoObject, 'metaDataProperty.GeocoderMetaData.text'),
        readProperty(geoObject, 'text'),
        readProperty(geoObject, 'name'),
        geoObject.address,
        geoObject.formattedAddress,
    ];

    for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate.trim() !== '') {
            return candidate.trim();
        }
    }

    return '';
}

function geoObjectCoordinates(geoObject) {
    if (!isObject(geoObject)) {
        return null;
    }

    const geometry = geoObject.geometry;
    let raw = null;

    if (geometry && typeof geometry.getCoordinates === 'function') {
        try {
            raw = geometry.getCoordinates();
        } catch {
            raw = null;
        }
    }

    if (!raw && isObject(geometry)) {
        raw = geometry.coordinates ?? geometry.coords ?? null;
    }

    if (!raw) {
        raw = geoObject.coords ?? geoObject.coordinates ?? null;
    }

    if (!raw) {
        raw = {
            lat: geoObject.lat ?? geoObject.latitude,
            lng: geoObject.lng ?? geoObject.lon ?? geoObject.longitude,
        };
    }

    return normalizeAddressCoordinates(raw);
}

function geoObjectsFromResponse(response) {
    if (!response) {
        return [];
    }

    if (Array.isArray(response)) {
        return response;
    }

    const collection = response.geoObjects ?? response;

    if (Array.isArray(collection)) {
        return collection;
    }

    if (
        collection
        && typeof collection.get === 'function'
        && typeof collection.getLength === 'function'
    ) {
        const items = [];

        try {
            const length = Number(collection.getLength());

            for (let index = 0; index < length; index += 1) {
                const item = collection.get(index);

                if (item) {
                    items.push(item);
                }
            }
        } catch {
            return items;
        }

        return items;
    }

    if (collection && typeof collection.get === 'function') {
        try {
            const first = collection.get(0);

            if (first) {
                return [first];
            }
        } catch {
            return [];
        }
    }

    if (isObject(collection) && (collection.address || collection.coords || collection.geometry)) {
        return [collection];
    }

    return [];
}

/**
 * Normalize a Yandex Geocoder response into address + coordinates entries.
 */
export function extractGeocodeResults(response) {
    const results = [];

    for (const geoObject of geoObjectsFromResponse(response)) {
        const address = geoObjectAddress(geoObject);
        const coordinates = geoObjectCoordinates(geoObject);

        if (!address || !coordinates) {
            continue;
        }

        results.push({
            address,
            lat: coordinates.lat,
            lng: coordinates.lng,
        });
    }

    return results;
}

async function requestGeocode(ymaps, request, options = {}) {
    if (!ymaps || typeof ymaps.geocode !== 'function') {
        return { ok: false, results: [], error: GEOCODER_ERROR_MESSAGE };
    }

    let response;

    try {
        const pending = ymaps.geocode(request, {
            results: options.results ?? 1,
            ...(options.geocodeOptions ?? {}),
        });
        response = pending && typeof pending.then === 'function'
            ? await pending
            : await Promise.resolve(pending);
    } catch {
        return { ok: false, results: [], error: GEOCODER_ERROR_MESSAGE };
    }

    const results = extractGeocodeResults(response);

    if (results.length === 0) {
        return { ok: false, results: [], error: GEOCODER_ERROR_MESSAGE };
    }

    return {
        ok: true,
        address: results[0].address,
        lat: results[0].lat,
        lng: results[0].lng,
        results,
        error: '',
    };
}

/**
 * Forward-geocode a free-form address through the shared Yandex Maps loader.
 */
export async function geocodeAddress(ymaps, query, options = {}) {
    const text = typeof query === 'string' ? query.trim() : '';

    if (text === '') {
        return { ok: false, results: [], error: EMPTY_ADDRESS_MESSAGE };
    }

    return requestGeocode(ymaps, text, options);
}

/**
 * Reverse-geocode a map point into a human-readable address.
 */
export async function reverseGeocode(ymaps, coords, options = {}) {
    const normalized = normalizeAddressCoordinates(coords);

    if (!normalized) {
        return { ok: false, results: [], error: GEOCODER_ERROR_MESSAGE };
    }

    return requestGeocode(ymaps, [normalized.lat, normalized.lng], {
        ...options,
        results: options.results ?? 1,
    });
}

export function emptyAddressResult() {
    return {
        pickup_address: '',
        pickup_lat: null,
        pickup_lng: null,
        destination_address: '',
        destination_lat: null,
        destination_lng: null,
    };
}

function createFieldState() {
    return {
        address: '',
        lat: null,
        lng: null,
        manual: false,
        source: 'initial',
        error: '',
    };
}

function resolveSubmitControl(form, doc) {
    const internal = query(form, '[data-address-submit]')
        ?? query(form, 'button[type="submit"]');

    if (internal) {
        return internal;
    }

    const formId = readAttribute(form, 'id');

    if (!formId || !doc || typeof doc.querySelectorAll !== 'function') {
        return null;
    }

    let candidates = [];

    try {
        candidates = Array.from(doc.querySelectorAll('[data-address-submit], button[type="submit"]'));
    } catch {
        return null;
    }

    return candidates.find((element) => element
        && (element.form === form || readAttribute(element, 'form') === formId)) ?? null;
}

function query(root, selector) {
    if (!root || typeof root.querySelector !== 'function') {
        return null;
    }

    try {
        return root.querySelector(selector);
    } catch {
        return null;
    }
}

function readAttribute(element, name) {
    if (!element || typeof element.getAttribute !== 'function') {
        return '';
    }

    try {
        const value = element.getAttribute(name);

        return value === null || value === undefined ? '' : String(value);
    } catch {
        return '';
    }
}

function firstNonEmptyValue(...values) {
    for (const value of values) {
        if (typeof value === 'string' && value.trim() !== '') {
            return value.trim();
        }
    }

    return null;
}

function setAttribute(element, name, value) {
    if (element && typeof element.setAttribute === 'function') {
        try {
            element.setAttribute(name, String(value));
        } catch {
            // Ignore attribute failures in minimal DOM environments.
        }
    }
}

function setText(element, text) {
    if (!element) {
        return;
    }

    element.textContent = text;

    if ('hidden' in element) {
        element.hidden = text === '';
    }
}

function setInputValue(element, value) {
    if (!element) {
        return;
    }

    const next = value === null || value === undefined ? '' : String(value);

    if (element.value !== next) {
        element.value = next;
    }
}

function redirectAfterSubmit(url, options, win) {
    if (typeof url !== 'string' || url.trim() === '') {
        return false;
    }

    const location = hasOwn(options, 'location')
        ? options.location
        : win?.location ?? globalThis.location ?? null;

    if (!location) {
        return false;
    }

    if (typeof location.assign === 'function') {
        try {
            location.assign(url);

            return true;
        } catch {
            return false;
        }
    }

    try {
        location.href = url;

        return true;
    } catch {
        return false;
    }
}

function errorMessageFromPayload(payload) {
    if (typeof payload?.message === 'string' && payload.message.trim() !== '') {
        return payload.message;
    }

    if (payload?.errors && typeof payload.errors === 'object') {
        for (const value of Object.values(payload.errors)) {
            if (Array.isArray(value) && typeof value[0] === 'string' && value[0].trim() !== '') {
                return value[0];
            }

            if (typeof value === 'string' && value.trim() !== '') {
                return value;
            }
        }
    }

    return '';
}

function resolveFieldElements(form, field) {
    const input = query(form, `[data-address-input="${field}"]`)
        ?? query(form, `[name="${field}_address"]`);
    const lat = query(form, `[data-address-lat="${field}"]`)
        ?? query(form, `[name="${field}_lat"]`);
    const lng = query(form, `[data-address-lng="${field}"]`)
        ?? query(form, `[name="${field}_lng"]`);
    const group = query(form, `[data-address-field="${field}"]`)
        ?? input?.closest?.(`[data-address-field="${field}"]`)
        ?? null;
    const suggestions = query(form, `[data-address-suggestions="${field}"]`);
    const pick = query(form, `[data-address-pick="${field}"]`);
    const error = query(form, `[data-address-field-error="${field}"]`);

    return { input, lat, lng, group, suggestions, pick, error };
}

function resolveMapElement(doc) {
    if (!doc || typeof doc.querySelector !== 'function') {
        return null;
    }

    for (const selector of ['[data-address-map]', '[data-order-map]']) {
        try {
            const element = doc.querySelector(selector);

            if (element) {
                return element;
            }
        } catch {
            // Try the next selector.
        }
    }

    try {
        return doc.querySelector('[data-taxi-map]');
    } catch {
        return null;
    }
}

function controllerFromElement(element) {
    if (!element) {
        return null;
    }

    if (element.__taxiMapController) {
        return element.__taxiMapController;
    }

    const nested = query(element, '[data-taxi-map], [data-address-map], [data-order-map]');

    return nested?.__taxiMapController ?? null;
}

function readMapEventCoords(event) {
    let raw = null;

    if (event && typeof event.get === 'function') {
        try {
            raw = event.get('coords');
        } catch {
            raw = null;
        }
    }

    if (!raw) {
        raw = event?.coords ?? event?.coordinates ?? event?.detail?.coords ?? event;
    }

    return normalizeAddressCoordinates(raw);
}

function clearContainer(element) {
    if (!element) {
        return;
    }

    if (typeof element.replaceChildren === 'function') {
        try {
            element.replaceChildren();
            return;
        } catch {
            // Fall through to manual cleanup.
        }
    }

    if (Array.isArray(element.children)) {
        element.children.length = 0;
    }

    if ('textContent' in element) {
        element.textContent = '';
    }

    if ('innerHTML' in element) {
        element.innerHTML = '';
    }
}

/**
 * Create a controller for an address form (pickup + destination).
 */
export function createAddressController(form, options = {}) {
    if (!form) {
        return null;
    }

    const doc = hasOwn(options, 'document')
        ? options.document
        : form.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
    const win = hasOwn(options, 'window')
        ? options.window
        : typeof window !== 'undefined'
          ? window
          : null;

    const fields = {
        pickup: createFieldState(),
        destination: createFieldState(),
    };
    const elements = {
        pickup: resolveFieldElements(form, 'pickup'),
        destination: resolveFieldElements(form, 'destination'),
    };
    const ui = {
        error: query(form, '[data-address-error]'),
        status: query(form, '[data-address-geolocation-status]'),
        feedback: query(form, '[data-address-feedback]'),
        submit: resolveSubmitControl(form, doc),
    };

    let ymaps = options.ymaps ?? null;
    let ymapsPromise = null;
    let mapController = null;
    let mapClickMap = null;
    let mapClickHandler = null;
    let mapInitializedListener = null;
    let activeField = 'pickup';
    let awaitingMapPick = null;
    let geolocationDenied = false;
    let submitting = false;
    let disposed = false;
    const pendingGeocode = new Map();
    const suggestionTimers = new Map();
    const suggestionQueries = new Map();
    const fieldVersions = {
        pickup: 0,
        destination: 0,
    };
    const cleanups = [];

    function bumpFieldVersion(field) {
        fieldVersions[field] = (fieldVersions[field] ?? 0) + 1;

        return fieldVersions[field];
    }

    function currentYmaps() {
        if (ymaps) {
            return ymaps;
        }

        if (mapController?.ymaps) {
            ymaps = mapController.ymaps;

            return ymaps;
        }

        if (win?.ymaps) {
            ymaps = win.ymaps;

            return ymaps;
        }

        return null;
    }

    async function resolveYmaps() {
        const immediate = currentYmaps();

        if (immediate) {
            return immediate;
        }

        if (!ymapsPromise) {
            const key = firstNonEmptyValue(
                options.key,
                readAttribute(form, 'data-address-key'),
                readAttribute(form, 'data-map-key'),
            );
            const lang = firstNonEmptyValue(
                options.lang,
                readAttribute(form, 'data-map-lang'),
            ) ?? undefined;

            if (typeof options.loadMaps === 'function') {
                ymapsPromise = Promise.resolve(options.loadMaps({
                    key,
                    lang,
                    document: doc,
                    window: win,
                    form,
                }));
            } else {
                ymapsPromise = loadYandexMaps({
                    key,
                    lang,
                    document: doc,
                    window: win,
                });
            }
        }

        try {
            const loaded = await ymapsPromise;

            if (loaded) {
                ymaps = loaded;
            }

            return ymaps;
        } catch {
            return null;
        }
    }

    function renderField(field) {
        const state = fields[field];
        const els = elements[field];

        setInputValue(els.input, state.address);
        setInputValue(els.lat, state.lat);
        setInputValue(els.lng, state.lng);
        setText(els.error, state.error);

        if (els.input && typeof els.input.setAttribute === 'function') {
            setAttribute(els.input, 'aria-invalid', state.error ? 'true' : 'false');
        }

        if (els.group) {
            setAttribute(
                els.group,
                'data-address-state',
                state.error ? 'error' : state.lat !== null && state.lng !== null ? 'ready' : 'empty',
            );
            setAttribute(els.group, 'data-address-source', state.source);
        }

        syncMarker(field);
    }

    function render() {
        ADDRESS_FIELDS.forEach(renderField);

        setAttribute(
            form,
            'data-address-geolocation',
            geolocationDenied ? 'manual' : 'auto',
        );
        setAttribute(form, 'data-address-active-field', awaitingMapPick ?? activeField);
    }

    function showError(message) {
        setText(ui.error, message ?? '');

        if (ui.error) {
            setAttribute(ui.error, 'role', 'alert');
        }
    }

    function showFieldError(field, message) {
        fields[field].error = message ?? '';
        renderField(field);
    }

    function showStatus(message) {
        setText(ui.status, message ?? '');
    }

    function showFeedback(message, type = 'success') {
        setText(ui.feedback, message ?? '');

        if (ui.feedback) {
            setAttribute(ui.feedback, 'data-feedback-type', type);
        }
    }

    function clearFieldMessages() {
        ADDRESS_FIELDS.forEach((field) => {
            fields[field].error = '';
        });
        showError('');
    }

    function syncMarker(field) {
        if (!mapController) {
            return;
        }

        const state = fields[field];
        const markerId = ADDRESS_MARKER_IDS[field];

        try {
            if (state.lat === null || state.lng === null) {
                mapController.removeMarker?.(markerId);

                return;
            }

            const descriptor = {
                coords: [state.lat, state.lng],
                properties: {
                    hintContent: field === 'pickup' ? 'Посадка' : 'Назначение',
                },
            };
            const exists = typeof mapController.hasMarker === 'function'
                ? mapController.hasMarker(markerId)
                : false;

            if (exists && typeof mapController.updateMarker === 'function') {
                mapController.updateMarker(markerId, descriptor);
            } else if (typeof mapController.addMarker === 'function') {
                mapController.addMarker(markerId, descriptor);
            }
        } catch {
            // Marker failures must not prevent address selection.
        }
    }

    function renderSuggestions(field, results) {
        const list = elements[field].suggestions;

        if (!list) {
            return;
        }

        clearContainer(list);

        if (!Array.isArray(results) || results.length === 0) {
            list.hidden = true;

            return;
        }

        results.forEach((result) => {
            const item = doc?.createElement?.('button') ?? {
                textContent: '',
                setAttribute() {},
                addEventListener() {},
            };

            item.textContent = result.address;
            item.type = 'button';
            setAttribute(item, 'data-address-suggestion', field);
            setAttribute(item, 'data-address-lat', result.lat);
            setAttribute(item, 'data-address-lng', result.lng);

            if (typeof item.addEventListener === 'function') {
                item.addEventListener('mousedown', (event) => {
                    event.preventDefault();
                });
                item.addEventListener('click', () => {
                    selectAddress(field, result, 'suggestion');
                });
            }

            if (typeof list.appendChild === 'function') {
                list.appendChild(item);
            } else if (Array.isArray(list.children)) {
                list.children.push(item);
            }
        });

        list.hidden = false;
    }

    function hideSuggestions(field) {
        const timer = suggestionTimers.get(field);

        if (timer !== null && timer !== undefined) {
            clearTimeout(timer);
            suggestionTimers.delete(field);
        }

        suggestionQueries.delete(field);
        renderSuggestions(field, []);
    }

    function applyResult(field, result, source) {
        const normalized = normalizeAddressCoordinates(result);

        if (
            !normalized
            || typeof result?.address !== 'string'
            || result.address.trim() === ''
        ) {
            return false;
        }

        const state = fields[field];
        state.address = result.address.trim();
        state.lat = normalized.lat;
        state.lng = normalized.lng;
        state.manual = source === 'manual';
        state.source = source;
        state.error = '';
        bumpFieldVersion(field);

        hideSuggestions(field);
        renderField(field);
        showError('');

        options.onChange?.(field, { ...state });

        return true;
    }

    function selectAddress(field, result, source = 'suggestion') {
        if (!ADDRESS_FIELDS.includes(field)) {
            return false;
        }

        const applied = applyResult(field, result, source);

        if (applied) {
            options.onSelect?.(field, { ...fields[field] });
        }

        return applied;
    }

    function setManualInput(field, value) {
        if (!ADDRESS_FIELDS.includes(field)) {
            return false;
        }

        const state = fields[field];
        const text = typeof value === 'string' ? value : '';

        state.address = text;
        state.lat = null;
        state.lng = null;
        state.manual = true;
        state.source = 'manual';
        state.error = '';
        suggestionQueries.delete(field);
        bumpFieldVersion(field);
        renderField(field);
        showError('');
        render();

        return true;
    }

    async function geocodeManualCoordinates(field, queryText) {
        const text = typeof queryText === 'string' ? queryText.trim() : fields[field].address.trim();

        if (text === '') {
            showFieldError(field, field === 'pickup' ? PICKUP_EMPTY_MESSAGE : DESTINATION_EMPTY_MESSAGE);

            return { ok: false, results: [], error: fields[field].error };
        }

        const existing = pendingGeocode.get(field);

        if (existing && existing.query === text) {
            return existing.promise;
        }

        const promise = (async () => {
            const instance = await resolveYmaps();
            const result = await geocodeAddress(instance, text, { results: 1 });

            if (disposed || fields[field].address.trim() !== text) {
                return result;
            }

            if (result.ok) {
                const state = fields[field];

                state.lat = result.lat;
                state.lng = result.lng;
                state.error = '';
                renderField(field);
            } else {
                fields[field].lat = null;
                fields[field].lng = null;
                showFieldError(field, result.error || GEOCODER_ERROR_MESSAGE);
            }

            return result;
        })();

        const entry = { query: text, promise };
        pendingGeocode.set(field, entry);

        try {
            return await promise;
        } finally {
            if (pendingGeocode.get(field) === entry) {
                pendingGeocode.delete(field);
            }
        }
    }

    async function searchAddress(field, queryText) {
        if (!ADDRESS_FIELDS.includes(field)) {
            return { ok: false, results: [], error: EMPTY_ADDRESS_MESSAGE };
        }

        const text = typeof queryText === 'string' ? queryText.trim() : fields[field].address.trim();

        if (text === '') {
            const message = field === 'pickup' ? PICKUP_EMPTY_MESSAGE : DESTINATION_EMPTY_MESSAGE;
            showFieldError(field, message);
            showError(message);

            return { ok: false, results: [], error: message };
        }

        const instance = await resolveYmaps();
        const result = await geocodeAddress(instance, text, { results: 5 });

        if (disposed) {
            return result;
        }

        if (!result.ok) {
            fields[field].lat = null;
            fields[field].lng = null;
            showFieldError(field, result.error || GEOCODER_ERROR_MESSAGE);
            showError(result.error || GEOCODER_ERROR_MESSAGE);

            return result;
        }

        renderSuggestions(field, result.results);
        selectAddress(field, result, 'suggestion');

        return result;
    }

    function scheduleSuggestions(field, value) {
        const text = typeof value === 'string' ? value.trim() : '';

        hideSuggestions(field);

        if (text === '') {
            return;
        }

        const delay = options.suggestionDelay ?? 250;
        const timer = setTimeout(() => {
            suggestionTimers.delete(field);

            if (disposed || fields[field].address.trim() !== text) {
                return;
            }

            suggestionQueries.set(field, text);
            void resolveYmaps().then(async (instance) => {
                if (disposed || suggestionQueries.get(field) !== text) {
                    return;
                }

                const result = await geocodeAddress(instance, text, { results: 5 });

                if (
                    disposed
                    || suggestionQueries.get(field) !== text
                    || fields[field].address.trim() !== text
                ) {
                    return;
                }

                if (!result.ok) {
                    fields[field].lat = null;
                    fields[field].lng = null;
                    showFieldError(field, result.error || GEOCODER_ERROR_MESSAGE);

                    return;
                }

                const state = fields[field];
                state.lat = null;
                state.lng = null;
                state.error = '';
                renderField(field);
                renderSuggestions(field, result.results);
            });
        }, delay);

        suggestionTimers.set(field, timer);
    }

    async function handleMapPoint(field, coords) {
        if (!ADDRESS_FIELDS.includes(field)) {
            return { ok: false, results: [], error: GEOCODER_ERROR_MESSAGE };
        }

        const normalized = normalizeAddressCoordinates(coords);

        if (!normalized) {
            return { ok: false, results: [], error: GEOCODER_ERROR_MESSAGE };
        }

        activeField = field;
        awaitingMapPick = null;
        render();
        clearFieldMessages();
        const version = bumpFieldVersion(field);

        const instance = await resolveYmaps();
        const result = await reverseGeocode(instance, normalized, { results: 1 });

        if (disposed || fieldVersions[field] !== version) {
            return result;
        }

        if (!result.ok) {
            const state = fields[field];
            const message = result.error || GEOCODER_ERROR_MESSAGE;

            // Keep the normalized coordinates from the map click, clear only the
            // text address, and show the geocoding error so valid coordinates are not lost.
            state.address = '';
            state.lat = normalized.lat;
            state.lng = normalized.lng;
            state.manual = false;
            state.source = 'map';
            showFieldError(field, message);
            showError(message);

            return result;
        }

        selectAddress(
            field,
            { address: result.address, lat: normalized.lat, lng: normalized.lng },
            'map',
        );

        return result;
    }

    function enterManualPickup() {
        geolocationDenied = true;
        const pickup = fields.pickup;
        pickup.manual = true;

        if (!pickup.address) {
            pickup.source = 'manual';
        }

        showStatus(GEOLOCATION_MANUAL_MESSAGE);
        render();

        if (elements.pickup.input && typeof elements.pickup.input.focus === 'function') {
            try {
                elements.pickup.input.focus();
            } catch {
                // Focus is best-effort.
            }
        }

        options.onGeolocationDenied?.();

        return true;
    }

    function isPickupLocked() {
        const pickup = fields.pickup;

        return Boolean(
            pickup.manual
            || geolocationDenied
            || pickup.source === 'map'
            || pickup.source === 'suggestion',
        );
    }

    async function applyGeolocation(position) {
        const lat = finiteNumber(position?.latitude ?? position?.lat);
        const lng = finiteNumber(position?.longitude ?? position?.lng ?? position?.lon);

        if (!isValidAddressCoordinates(lat, lng)) {
            return false;
        }

        if (isPickupLocked()) {
            return false;
        }

        const pickup = fields.pickup;
        pickup.lat = lat;
        pickup.lng = lng;
        pickup.source = 'geolocation';
        showStatus('');
        renderField('pickup');

        const instance = await resolveYmaps();
        const result = await reverseGeocode(instance, [lat, lng], { results: 1 });

        if (disposed || isPickupLocked() || pickup.lat !== lat || pickup.lng !== lng) {
            return result;
        }

        if (!result.ok) {
            // Keep valid coordinates; do not zero them on geocoding failure.
            showFieldError('pickup', result.error || GEOCODER_ERROR_MESSAGE);
            showError(result.error || GEOCODER_ERROR_MESSAGE);

            return result;
        }

        selectAddress(
            'pickup',
            { address: result.address, lat, lng },
            'geolocation',
        );

        return result;
    }

    function handleGeolocationError() {
        if (disposed) {
            return false;
        }

        return enterManualPickup();
    }

    function getResult() {
        const pickup = fields.pickup;
        const destination = fields.destination;

        return {
            pickup_address: pickup.address.trim(),
            pickup_lat: pickup.lat,
            pickup_lng: pickup.lng,
            destination_address: destination.address.trim(),
            destination_lat: destination.lat,
            destination_lng: destination.lng,
        };
    }

    async function validate() {
        const errors = [];

        for (const field of ADDRESS_FIELDS) {
            const state = fields[field];
            const address = state.address.trim();

            if (address === '') {
                const message = field === 'pickup' ? PICKUP_EMPTY_MESSAGE : DESTINATION_EMPTY_MESSAGE;

                showFieldError(field, message);
                errors.push(message);
                continue;
            }

            if (!isValidAddressCoordinates(state.lat, state.lng)) {
                const result = await geocodeManualCoordinates(field, address);

                if (!result.ok) {
                    const message = result.error || GEOCODER_ERROR_MESSAGE;

                    showFieldError(field, message);
                    errors.push(message);
                    continue;
                }
            }

            if (!isValidAddressCoordinates(state.lat, state.lng)) {
                const message = GEOCODER_ERROR_MESSAGE;

                showFieldError(field, message);
                errors.push(message);
            } else if (state.error) {
                showFieldError(field, '');
            }
        }

        const result = getResult();
        const valid = errors.length === 0
            && isValidAddressCoordinates(result.pickup_lat, result.pickup_lng)
            && isValidAddressCoordinates(result.destination_lat, result.destination_lng);

        if (!valid) {
            setAttribute(form, 'data-address-valid', 'false');
            showError(errors[0] || GEOCODER_ERROR_MESSAGE);

            return { ok: false, result, errors: errors.length > 0 ? errors : [GEOCODER_ERROR_MESSAGE] };
        }

        setAttribute(form, 'data-address-valid', 'true');
        showError('');

        return { ok: true, result, errors: [] };
    }

    async function submitOrder(event, submitOptions = {}) {
        if (event && typeof event.preventDefault === 'function') {
            event.preventDefault();
        }

        if (submitting) {
            return { ok: false, result: getResult(), errors: [] };
        }

        submitting = true;
        setAttribute(form, 'aria-busy', 'true');

        try {
            const validation = await validate();

            if (!validation.ok) {
                options.onValidationError?.(validation);

                return validation;
            }

            options.onResult?.(validation.result);

            if (submitOptions.submit === false || options.submit === false) {
                return { ...validation, submitted: false };
            }

            const fetchImpl = submitOptions.fetch
                ?? options.fetch
                ?? (typeof globalThis.fetch === 'function'
                    ? globalThis.fetch.bind(globalThis)
                    : null);

            if (typeof fetchImpl !== 'function') {
                return { ...validation, submitted: false };
            }

            const action = firstNonEmptyValue(
                options.endpoint,
                readAttribute(form, 'data-address-endpoint'),
                readAttribute(form, 'action'),
            );

            if (!action) {
                showError(ORDER_SUBMIT_ERROR_MESSAGE);

                return { ok: false, result: validation.result, errors: [ORDER_SUBMIT_ERROR_MESSAGE] };
            }

            const token = options.csrfToken
                ?? query(doc, 'meta[name="csrf-token"]')?.getAttribute?.('content')
                ?? '';

            let response;

            try {
                response = await fetchImpl(action, {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: {
                        Accept: 'application/json',
                        'Content-Type': 'application/json',
                        ...(token ? { 'X-CSRF-TOKEN': String(token) } : {}),
                    },
                    body: JSON.stringify(validation.result),
                });
            } catch {
                showError(ORDER_SUBMIT_ERROR_MESSAGE);

                return { ok: false, result: validation.result, errors: [ORDER_SUBMIT_ERROR_MESSAGE] };
            }

            let payload = null;

            if (response && typeof response.json === 'function') {
                try {
                    payload = await response.json();
                } catch {
                    payload = null;
                }
            }

            const status = typeof response?.status === 'number' ? response.status : 0;
            const ok = typeof response?.ok === 'boolean'
                ? response.ok
                : status >= 200 && status < 300;

            if (!ok) {
                const message = errorMessageFromPayload(payload)
                    || (status === 409 ? ORDER_CONFLICT_MESSAGE : ORDER_SUBMIT_ERROR_MESSAGE);

                showError(message);

                if (status === 409) {
                    setAttribute(form, 'data-address-conflict', 'true');

                    if (ui.submit && 'disabled' in ui.submit) {
                        ui.submit.disabled = true;
                    }
                }

                return { ok: false, status, result: validation.result, errors: [message], payload };
            }

            showError('');
            showFeedback(options.successMessage ?? 'Order created.', 'success');
            options.onSuccess?.(payload, validation.result);

            try {
                form.dispatchEvent?.(new (win?.CustomEvent ?? globalThis.CustomEvent)(
                    'taxi:address:submitted',
                    { detail: { payload, result: validation.result } },
                ));
            } catch {
                // Event dispatch is best-effort.
            }

            const redirectUrl = firstNonEmptyValue(
                submitOptions.redirectUrl,
                options.redirectUrl,
                readAttribute(form, 'data-address-redirect-url'),
                readAttribute(form, 'data-address-success-url'),
            );
            const redirectOptions = submitOptions.location !== undefined || options.location !== undefined
                ? {
                    ...options,
                    ...(submitOptions.location !== undefined ? { location: submitOptions.location } : {}),
                }
                : options;

            redirectAfterSubmit(redirectUrl, redirectOptions, win);

            return { ok: true, status, result: validation.result, errors: [], payload, submitted: true };
        } finally {
            submitting = false;
            setAttribute(form, 'aria-busy', 'false');
        }
    }

    function attachMap(controller) {
        if (!controller) {
            return false;
        }

        if (mapController === controller && mapClickHandler) {
            ADDRESS_FIELDS.forEach(syncMarker);

            return true;
        }

        detachMap();
        mapController = controller;

        if (controller.ymaps && !ymaps) {
            ymaps = controller.ymaps;
        }

        const map = typeof controller.getMap === 'function'
            ? controller.getMap()
            : controller.map ?? null;

        if (map && map.events && typeof map.events.add === 'function') {
            mapClickHandler = (event) => {
                const coords = readMapEventCoords(event);

                if (!coords) {
                    return;
                }

                const field = awaitingMapPick ?? activeField;
                void handleMapPoint(field, coords);
            };

            try {
                map.events.add('click', mapClickHandler);
                mapClickMap = map;
            } catch {
                mapClickHandler = null;
                mapClickMap = null;
            }
        }

        ADDRESS_FIELDS.forEach(syncMarker);

        return true;
    }

    function detachMap() {
        if (mapClickMap && mapClickHandler && mapClickMap.events?.remove) {
            try {
                mapClickMap.events.remove('click', mapClickHandler);
            } catch {
                // Ignore map listener cleanup failures.
            }
        }

        mapClickMap = null;
        mapClickHandler = null;
    }

    function findAndAttachMap() {
        if (options.mapController) {
            return attachMap(options.mapController);
        }

        const element = resolveMapElement(doc);
        const controller = controllerFromElement(element);

        if (controller) {
            return attachMap(controller);
        }

        if (form.__taxiMapController) {
            return attachMap(form.__taxiMapController);
        }

        return false;
    }

    function bind(element, event, listener) {
        if (!element || typeof element.addEventListener !== 'function') {
            return;
        }

        element.addEventListener(event, listener);
        cleanups.push(() => {
            if (typeof element.removeEventListener === 'function') {
                element.removeEventListener(event, listener);
            }
        });
    }

    ADDRESS_FIELDS.forEach((field) => {
        const els = elements[field];

        bind(els.input, 'focus', () => {
            activeField = field;
            render();
        });

        bind(els.input, 'click', () => {
            activeField = field;
            render();
        });

        bind(els.input, 'input', (event) => {
            const value = event?.target?.value ?? els.input?.value ?? '';

            setManualInput(field, value);
            scheduleSuggestions(field, value);
        });

        bind(els.input, 'change', () => {
            hideSuggestions(field);

            if (fields[field].address.trim() !== '' && !isValidAddressCoordinates(fields[field].lat, fields[field].lng)) {
                void geocodeManualCoordinates(field);
            }
        });

        bind(els.input, 'blur', () => {
            hideSuggestions(field);

            if (fields[field].address.trim() !== '' && !isValidAddressCoordinates(fields[field].lat, fields[field].lng)) {
                void geocodeManualCoordinates(field);
            }
        });

        bind(els.pick, 'click', () => {
            awaitingMapPick = field;
            activeField = field;
            showStatus(SELECT_ON_MAP_MESSAGE);
            render();
        });
    });

    bind(form, 'submit', (event) => {
        void submitOrder(event);
    });

    if (options.mapController) {
        attachMap(options.mapController);
    } else {
        findAndAttachMap();
    }

    if (win && typeof win.addEventListener === 'function') {
        mapInitializedListener = (event) => {
            if (disposed) {
                return;
            }

            const detailController = event?.detail?.controller ?? null;
            const detailContainer = event?.detail?.container ?? null;
            const designated = resolveMapElement(doc);

            if (designated) {
                const controller = controllerFromElement(designated);

                if (controller) {
                    attachMap(controller);
                } else if (detailContainer === designated && detailController) {
                    attachMap(detailController);
                }

                return;
            }

            if (detailController) {
                attachMap(detailController);
            }
        };

        try {
            win.addEventListener('taxi:map:initialized', mapInitializedListener);
            cleanups.push(() => {
                win.removeEventListener?.('taxi:map:initialized', mapInitializedListener);
            });
        } catch {
            mapInitializedListener = null;
        }
    }

    const unsubscribePosition = subscribePosition((position) => {
        if (!disposed) {
            void applyGeolocation(position);
        }
    });
    const unsubscribeError = subscribeGeolocationError(() => {
        handleGeolocationError();
    });
    cleanups.push(unsubscribePosition, unsubscribeError);

    const lastPosition = getLastPosition();
    if (lastPosition) {
        void applyGeolocation(lastPosition);
    }

    if (options.geolocation !== null) {
        const watchOptions = {
            ...options,
            document: doc,
            window: win,
        };

        if (hasOwn(options, 'geolocation')) {
            watchOptions.geolocation = options.geolocation;
        }

        const watchId = startGeolocationWatch(watchOptions);

        if (watchId === null) {
            handleGeolocationError();
        }
    } else {
        handleGeolocationError();
    }

    render();

    const controller = {
        form,
        fields,
        elements,
        get activeField() {
            return awaitingMapPick ?? activeField;
        },
        setActiveField(field) {
            if (!ADDRESS_FIELDS.includes(field)) {
                return false;
            }

            activeField = field;
            render();

            return true;
        },
        selectAddress,
        setManualInput,
        searchAddress,
        handleManualInput(field, value) {
            if (!ADDRESS_FIELDS.includes(field)) {
                return false;
            }

            const result = setManualInput(field, value);
            scheduleSuggestions(field, fields[field].address);

            return result;
        },
        geocodeManualCoordinates,
        handleMapPoint,
        attachMap,
        detachMap,
        applyGeolocation,
        enterManualPickup,
        handleGeolocationError,
        selectSuggestion(field, result) {
            return selectAddress(field, result, 'suggestion');
        },
        getResult,
        validate,
        submit: submitOrder,
        reset() {
            ADDRESS_FIELDS.forEach((field) => {
                fields[field] = createFieldState();
                hideSuggestions(field);
                renderField(field);
            });
            geolocationDenied = false;
            showError('');
            showStatus('');
            showFeedback('');
            render();
        },
        setMapController(controllerValue) {
            return attachMap(controllerValue);
        },
        destroy() {
            disposed = true;
            detachMap();
            ADDRESS_FIELDS.forEach(hideSuggestions);
            cleanups.splice(0).forEach((cleanup) => {
                try {
                    cleanup();
                } catch {
                    // Ignore cleanup failures.
                }
            });

            return true;
        },
    };

    return controller;
}

export function createAddressForm(form, options = {}) {
    return createAddressController(form, options);
}

function isAddressForm(element) {
    if (!element) {
        return false;
    }

    if (typeof element.matches === 'function') {
        try {
            if (element.matches('[data-address-form]')) {
                return true;
            }
        } catch {
            // Fall through to attribute detection.
        }
    }

    if (typeof element.getAttribute === 'function') {
        try {
            return element.getAttribute('data-address-form') !== null;
        } catch {
            return false;
        }
    }

    return Boolean(element.hasAttribute?.('data-address-form'));
}

function findForms(root) {
    if (!root) {
        return [];
    }

    if (isAddressForm(root)) {
        return [root];
    }

    if (typeof root.querySelectorAll !== 'function') {
        return [];
    }

    try {
        return Array.from(root.querySelectorAll('[data-address-form]'));
    } catch {
        return [];
    }
}

/**
 * Initialize the first address form under root.
 */
export function initAddressForm(root = typeof document !== 'undefined' ? document : null, options = {}) {
    if (!root) {
        return null;
    }

    if (isAddressForm(root)) {
        if (root.__taxiAddressController) {
            return root.__taxiAddressController;
        }

        const controller = createAddressController(root, options);
        root.__taxiAddressController = controller;

        return controller;
    }

    const form = query(root, '[data-address-form]');

    if (!form) {
        return null;
    }

    if (form.__taxiAddressController) {
        return form.__taxiAddressController;
    }

    const controller = createAddressController(form, options);
    form.__taxiAddressController = controller;

    return controller;
}

/**
 * Initialize every address form under root.
 */
export function initAddressForms(root = typeof document !== 'undefined' ? document : null, options = {}) {
    if (!root) {
        return [];
    }

    return findForms(root).map((form) => {
        if (form.__taxiAddressController) {
            return form.__taxiAddressController;
        }

        const controller = createAddressController(form, options);
        form.__taxiAddressController = controller;

        return controller;
    });
}

export function destroyAddressForms(root = typeof document !== 'undefined' ? document : null) {
    if (!root) {
        return 0;
    }

    let count = 0;

    for (const form of findForms(root)) {
        const controller = form.__taxiAddressController;

        if (controller) {
            controller.destroy();
            delete form.__taxiAddressController;
            count += 1;
        }
    }

    return count;
}
