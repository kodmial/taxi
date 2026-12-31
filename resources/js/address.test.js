import { afterEach, describe, expect, it, vi } from 'vitest';

class FakeElement {
    constructor(tagName = 'div', attributes = {}) {
        this.tagName = tagName.toUpperCase();
        this.attributes = new Map(Object.entries(attributes));
        this.children = [];
        this.listeners = new Map();
        this.value = '';
        this.textContent = '';
        this.hidden = false;
        this.disabled = false;
        this.focusCount = 0;
        this.parent = null;
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
    }

    getAttribute(name) {
        return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    addEventListener(type, listener) {
        const list = this.listeners.get(type) || [];
        list.push(listener);
        this.listeners.set(type, list);
    }

    removeEventListener(type, listener) {
        const list = this.listeners.get(type) || [];
        this.listeners.set(type, list.filter((entry) => entry !== listener));
    }

    dispatchEvent(event) {
        const payload = event || { type: '' };
        payload.target = payload.target || this;
        (this.listeners.get(payload.type) || []).forEach((listener) => listener(payload));
        return true;
    }

    trigger(type, event = {}) {
        const payload = { type, target: this, preventDefault: vi.fn(), ...event };
        this.dispatchEvent(payload);
        return payload;
    }

    appendChild(child) {
        child.parent = this;
        this.children.push(child);
        return child;
    }

    replaceChildren(...children) {
        this.children = children;
        children.forEach((child) => {
            child.parent = this;
        });
    }

    closest(selector) {
        if (selector.includes('data-address-field')) {
            return this.parent || null;
        }
        return null;
    }

    focus() {
        this.focusCount += 1;
    }
}

class FakeForm extends FakeElement {
    constructor(attributes = {}) {
        super('form', attributes);
        this.selectors = new Map();
    }

    register(selector, element) {
        this.selectors.set(selector, element);
        return element;
    }

    querySelector(selector) {
        return this.selectors.get(selector) || null;
    }

    querySelectorAll() {
        return [];
    }
}

function createHarness(options = {}) {
    const doc = new FakeElement('document');
    const win = new FakeElement('window');
    win.CustomEvent = class FakeCustomEvent {
        constructor(type, init = {}) {
            this.type = type;
            this.detail = init.detail;
        }
    };
    win.ymaps = options.ymaps || undefined;

    const form = new FakeForm({
        action: '/api/orders',
        'data-address-endpoint': '/api/orders',
        'data-address-form': '',
        'data-map-key': 'test-key',
        'data-map-lang': 'ru_RU',
    });
    const elements = { fields: {} };

    for (const field of ['pickup', 'destination']) {
        const input = new FakeElement('input', {
            'data-address-input': field,
            name: `${field}_address`,
        });
        const group = new FakeElement('div', { 'data-address-field': field });
        input.parent = group;
        const lat = new FakeElement('input', { 'data-address-lat': field });
        const lng = new FakeElement('input', { 'data-address-lng': field });
        const suggestions = new FakeElement('ul', { 'data-address-suggestions': field });
        suggestions.hidden = true;
        const pick = new FakeElement('button', { 'data-address-pick': field });
        const error = new FakeElement('p', { 'data-address-field-error': field });
        error.hidden = true;

        form.register(`[data-address-input="${field}"]`, input);
        form.register(`[name="${field}_address"]`, input);
        form.register(`[data-address-lat="${field}"]`, lat);
        form.register(`[name="${field}_lat"]`, lat);
        form.register(`[data-address-lng="${field}"]`, lng);
        form.register(`[name="${field}_lng"]`, lng);
        form.register(`[data-address-field="${field}"]`, group);
        form.register(`[data-address-suggestions="${field}"]`, suggestions);
        form.register(`[data-address-pick="${field}"]`, pick);
        form.register(`[data-address-field-error="${field}"]`, error);

        elements.fields[field] = { input, group, lat, lng, suggestions, pick, error };
    }

    const globalError = new FakeElement('p', { 'data-address-error': '' });
    globalError.hidden = true;
    const status = new FakeElement('p', { 'data-address-geolocation-status': '' });
    status.hidden = true;
    const feedback = new FakeElement('p', { 'data-address-feedback': '' });
    feedback.hidden = true;
    const submit = new FakeElement('button', { 'data-address-submit': '' });

    form.register('[data-address-error]', globalError);
    form.register('[data-address-geolocation-status]', status);
    form.register('[data-address-feedback]', feedback);
    form.register('[data-address-submit]', submit);
    form.register('button[type="submit"]', submit);

    const mapElement = options.mapElement || null;
    const meta = { getAttribute: (name) => (name === 'content' ? 'csrf-token' : null) };

    doc.createElement = (tagName) => new FakeElement(tagName);
    doc.querySelector = (selector) => {
        if (selector === 'meta[name="csrf-token"]') {
            return meta;
        }
        if (selector === '[data-address-map]') {
            return mapElement?.address || null;
        }
        if (selector === '[data-order-map]') {
            return mapElement?.order || null;
        }
        if (selector === '[data-taxi-map]') {
            return mapElement?.taxi || null;
        }
        return null;
    };
    doc.querySelectorAll = (selector) => (selector === '[data-address-form]' ? [form] : []);

    const geolocation = options.geolocation
        ?? createGeolocation().geolocation;

    return {
        doc,
        win,
        form,
        elements,
        globalError,
        status,
        feedback,
        submit,
        geolocation,
        options: {
            document: doc,
            window: win,
            csrfToken: 'csrf-token',
            geolocation,
            ...options.controllerOptions,
        },
    };
}

function createGeolocation() {
    let success = null;
    let error = null;
    let positionOptions = null;
    const geolocation = {
        watchPosition: vi.fn((onSuccess, onError, opts) => {
            success = onSuccess;
            error = onError;
            positionOptions = opts;
            return 21;
        }),
        clearWatch: vi.fn(),
    };

    return {
        geolocation,
        emitPosition(latitude, longitude) {
            success?.({ coords: { latitude, longitude, accuracy: 5 } });
        },
        emitError(err) {
            error?.(err);
        },
        get positionOptions() {
            return positionOptions;
        },
    };
}

function geoObject(address, lat, lng) {
    return {
        getAddressLine: () => address,
        geometry: { getCoordinates: () => [lat, lng] },
    };
}

function geocodeCollection(items) {
    return {
        geoObjects: {
            getLength: () => items.length,
            get: (index) => items[index],
        },
    };
}

function createYmaps(handler) {
    return {
        geocode: vi.fn(handler),
    };
}

function createMapController() {
    const events = new Map();
    const markers = new Map();
    const map = {
        events: {
            add: vi.fn((type, handler) => {
                events.set(type, handler);
            }),
            remove: vi.fn((type) => {
                events.delete(type);
            }),
        },
    };

    return {
        map,
        markers,
        ymaps: null,
        getMap: () => map,
        hasMarker: (id) => markers.has(id),
        addMarker: vi.fn((id, descriptor) => {
            markers.set(id, descriptor);
            return id;
        }),
        updateMarker: vi.fn((id, descriptor) => {
            markers.set(id, descriptor);
            return true;
        }),
        removeMarker: vi.fn((id) => markers.delete(id)),
        click(lat, lng) {
            const handler = events.get('click');
            handler?.({
                get: (key) => (key === 'coords' ? [lat, lng] : null),
            });
        },
        get clickHandler() {
            return events.get('click');
        },
        get removeClick() {
            return map.events.remove;
        },
    };
}

async function flushPromises() {
    for (let index = 0; index < 6; index += 1) {
        await Promise.resolve();
    }
}

async function load() {
    vi.resetModules();
    const address = await import('./address.js');
    const geo = await import('./geo.js');
    return { address, geo };
}

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('address geocoder helpers', () => {
    it('normalizes coordinates and validates ranges', async () => {
        const { address } = await load();

        expect(address.isValidAddressCoordinates(55, 37)).toBe(true);
        expect(address.isValidAddressCoordinates(-90, 180)).toBe(true);
        expect(address.isValidAddressCoordinates(91, 37)).toBe(false);
        expect(address.isValidAddressCoordinates(55, -181)).toBe(false);
        expect(address.isValidAddressCoordinates('55', '37')).toBe(true);
        expect(address.isValidAddressCoordinates(NaN, 37)).toBe(false);
        expect(address.normalizeAddressCoordinates([55.1, 37.2])).toEqual({ lat: 55.1, lng: 37.2 });
        expect(address.normalizeAddressCoordinates('{"lat":55,"lng":37}')).toEqual({ lat: 55, lng: 37 });
        expect(address.normalizeAddressCoordinates({ latitude: 55, longitude: 37 })).toEqual({ lat: 55, lng: 37 });
        expect(address.normalizeAddressCoordinates('not-json')).toBeNull();
        expect(address.normalizeAddressCoordinates(null)).toBeNull();
        expect(address.normalizeAddressCoordinates({ lat: 100, lng: 37 })).toBeNull();
    });

    it('extracts addresses from every Yandex geocoder response shape', async () => {
        const { address } = await load();

        const fromCollection = address.extractGeocodeResults(geocodeCollection([
            geoObject('Tverskaya 1, Moscow', 55.75, 37.61),
        ]));
        expect(fromCollection).toEqual([{ address: 'Tverskaya 1, Moscow', lat: 55.75, lng: 37.61 }]);

        const fromArray = address.extractGeocodeResults({
            geoObjects: [{
                properties: { get: (key) => (key === 'metaDataProperty.GeocoderMetaData.text' ? 'Array Street' : null) },
                geometry: { coordinates: [55.1, 37.2] },
            }],
        });
        expect(fromArray).toEqual([{ address: 'Array Street', lat: 55.1, lng: 37.2 }]);

        const fromDirect = address.extractGeocodeResults({
            address: 'Direct Street',
            lat: 55.2,
            lng: 37.3,
        });
        expect(fromDirect).toEqual([{ address: 'Direct Street', lat: 55.2, lng: 37.3 }]);

        expect(address.extractGeocodeResults(null)).toEqual([]);
        expect(address.extractGeocodeResults({ geoObjects: [] })).toEqual([]);
        expect(address.extractGeocodeResults({
            geoObjects: { get: () => ({ properties: {}, geometry: {} }) },
        })).toEqual([]);
        expect(address.extractGeocodeResults({
            geoObjects: { getLength: () => 1, get: () => { throw new Error('bad'); } },
        })).toEqual([]);
        expect(address.extractGeocodeResults([
            { properties: { name: 'Named Place' }, coords: { lat: 1, lng: 2 } },
        ])).toEqual([{ address: 'Named Place', lat: 1, lng: 2 }]);
        expect(address.extractGeocodeResults([{
            getAddressLine: () => { throw new Error('bad'); },
            properties: { text: 'Fallback Place' },
            coords: { lat: 3, lng: 4 },
        }])).toEqual([{ address: 'Fallback Place', lat: 3, lng: 4 }]);
    });

    it('geocodes addresses and reverse-geocodes coordinates through ymaps', async () => {
        const { address } = await load();
        const ymaps = createYmaps(async (request) => {
            if (Array.isArray(request)) {
                return geocodeCollection([geoObject('Reverse Address', request[0], request[1])]);
            }
            return geocodeCollection([geoObject('Forward Address', 55.7, 37.6)]);
        });

        const forward = await address.geocodeAddress(ymaps, ' Forward query ');
        expect(forward).toMatchObject({
            ok: true,
            address: 'Forward Address',
            lat: 55.7,
            lng: 37.6,
        });
        expect(ymaps.geocode).toHaveBeenCalledWith('Forward query', { results: 1 });

        const reverse = await address.reverseGeocode(ymaps, [55.75, 37.62]);
        expect(reverse).toMatchObject({
            ok: true,
            address: 'Reverse Address',
            lat: 55.75,
            lng: 37.62,
        });
        expect(ymaps.geocode).toHaveBeenLastCalledWith([55.75, 37.62], { results: 1 });

        expect((await address.geocodeAddress(ymaps, '   ')).error).toBe(address.EMPTY_ADDRESS_MESSAGE);
        expect((await address.reverseGeocode(ymaps, null)).ok).toBe(false);
        expect((await address.geocodeAddress(null, 'Any')).ok).toBe(false);
        expect((await address.geocodeAddress({}, 'Any')).ok).toBe(false);
    });

    it('returns geocoder errors for rejected, empty and throwing geocoder responses', async () => {
        const { address } = await load();

        const rejected = createYmaps(() => Promise.reject(new Error('network')));
        expect(await address.geocodeAddress(rejected, 'Street')).toEqual({
            ok: false,
            results: [],
            error: address.GEOCODER_ERROR_MESSAGE,
        });

        const empty = createYmaps(() => Promise.resolve(geocodeCollection([])));
        expect(await address.geocodeAddress(empty, 'Unknown')).toEqual({
            ok: false,
            results: [],
            error: address.GEOCODER_ERROR_MESSAGE,
        });

        const sync = createYmaps(() => geocodeCollection([geoObject('Sync Street', 1, 2)]));
        expect((await address.geocodeAddress(sync, 'Sync')).address).toBe('Sync Street');
    });
});

describe('address form controller', () => {
    it('returns ORDER-05 fields after selecting a geocoded address', async () => {
        const { address, geo } = await load();
        const ymaps = createYmaps(async (request) => geocodeCollection([
            geoObject(request === 'Destination query' ? 'Destination Avenue, 2' : 'Pickup Street, 1', 55.8, 37.7),
        ]));
        const harness = createHarness({ ymaps });
        const controller = address.createAddressForm(harness.form, harness.options);

        const pickup = controller.selectAddress('pickup', {
            address: 'Pickup Street, 1',
            lat: 55.75,
            lng: 37.62,
        });
        expect(pickup).toBe(true);

        const result = await controller.searchAddress('destination', 'Destination query');

        expect(result.ok).toBe(true);
        expect(controller.getResult()).toEqual({
            pickup_address: 'Pickup Street, 1',
            pickup_lat: 55.75,
            pickup_lng: 37.62,
            destination_address: 'Destination Avenue, 2',
            destination_lat: 55.8,
            destination_lng: 37.7,
        });
        expect(harness.elements.fields.pickup.input.value).toBe('Pickup Street, 1');
        expect(harness.elements.fields.pickup.lat.value).toBe('55.75');
        expect(harness.elements.fields.pickup.lng.value).toBe('37.62');
        expect(harness.elements.fields.destination.input.value).toBe('Destination Avenue, 2');
        expect(harness.elements.fields.destination.lat.value).toBe('55.8');

        controller.destroy();
        geo.stopGeolocationWatch();
    });

    it('blocks submission for empty addresses and reports field errors', async () => {
        const { address } = await load();
        const fetch = vi.fn();
        const harness = createHarness({
            controllerOptions: { fetch },
        });
        const controller = address.createAddressForm(harness.form, harness.options);

        const validation = await controller.validate();
        expect(validation.ok).toBe(false);
        expect(validation.errors).toContain(address.PICKUP_EMPTY_MESSAGE);
        expect(validation.errors).toContain(address.DESTINATION_EMPTY_MESSAGE);
        expect(harness.elements.fields.pickup.error.textContent).toBe(address.PICKUP_EMPTY_MESSAGE);
        expect(harness.elements.fields.destination.error.textContent).toBe(address.DESTINATION_EMPTY_MESSAGE);

        controller.selectAddress('pickup', { address: 'Pickup', lat: 55, lng: 37 });
        const onlyPickup = await controller.submit(null);
        expect(onlyPickup.ok).toBe(false);
        expect(onlyPickup.errors).toEqual([address.DESTINATION_EMPTY_MESSAGE]);
        expect(fetch).not.toHaveBeenCalled();

        const event = { preventDefault: vi.fn() };
        const eventResult = await controller.submit(event);
        expect(event.preventDefault).toHaveBeenCalled();
        expect(eventResult.ok).toBe(false);

        controller.destroy();
    });

    it('blocks submission when the geocoder fails', async () => {
        const { address } = await load();
        const fetch = vi.fn();
        const ymaps = createYmaps(() => Promise.reject(new Error('geocoder down')));
        const harness = createHarness({ ymaps, controllerOptions: { fetch } });
        const controller = address.createAddressForm(harness.form, harness.options);

        controller.selectAddress('pickup', { address: 'Pickup', lat: 55, lng: 37 });
        controller.setManualInput('destination', 'Unknown destination');

        const result = await controller.submit(null);

        expect(result.ok).toBe(false);
        expect(result.errors).toEqual([address.GEOCODER_ERROR_MESSAGE]);
        expect(harness.elements.fields.destination.error.textContent).toBe(address.GEOCODER_ERROR_MESSAGE);
        expect(harness.globalError.textContent).toBe(address.GEOCODER_ERROR_MESSAGE);
        expect(fetch).not.toHaveBeenCalled();

        controller.destroy();
    });

    it('fills pickup from geolocation and keeps it editable', async () => {
        const { address, geo } = await load();
        const ymaps = createYmaps(async (request) => geocodeCollection([
            geoObject('Geolocated Pickup', request[0], request[1]),
        ]));
        const geolocation = createGeolocation();
        const harness = createHarness({ ymaps, geolocation: geolocation.geolocation });
        const controller = address.createAddressForm(harness.form, harness.options);

        geolocation.emitPosition(55.76, 37.63);
        await flushPromises();

        expect(controller.getResult().pickup_address).toBe('Geolocated Pickup');
        expect(controller.getResult().pickup_lat).toBe(55.76);
        expect(controller.getResult().pickup_lng).toBe(37.63);
        expect(harness.elements.fields.pickup.input.disabled).toBe(false);
        expect(harness.elements.fields.pickup.input.getAttribute('aria-invalid')).toBe('false');

        controller.destroy();
        geo.stopGeolocationWatch();
    });

    it('switches pickup to manual input when geolocation is denied', async () => {
        const { address, geo } = await load();
        const ymaps = createYmaps(async () => geocodeCollection([]));
        const geolocation = createGeolocation();
        const harness = createHarness({ ymaps, geolocation: geolocation.geolocation });
        const controller = address.createAddressForm(harness.form, harness.options);

        geolocation.emitError({ code: 1, message: 'denied' });
        await flushPromises();

        expect(harness.form.getAttribute('data-address-geolocation')).toBe('manual');
        expect(harness.status.textContent).toBe(address.GEOLOCATION_MANUAL_MESSAGE);
        expect(harness.status.hidden).toBe(false);
        expect(controller.fields.pickup.source).toBe('manual');
        expect(harness.elements.fields.pickup.input.disabled).toBe(false);
        expect(harness.elements.fields.pickup.input.getAttribute('readonly')).toBeNull();

        const applied = await controller.applyGeolocation({ latitude: 55.75, longitude: 37.62 });
        expect(applied).toBe(false);
        expect(controller.getResult().pickup_address).toBe('');

        controller.setManualInput('pickup', 'Manual Pickup, 1');
        expect(controller.getResult().pickup_address).toBe('Manual Pickup, 1');

        controller.destroy();
        geo.stopGeolocationWatch();
    });

    it('keeps a manual pickup edit and includes it in the submitted result', async () => {
        const { address, geo } = await load();
        const ymaps = createYmaps(async (request) => {
            if (Array.isArray(request)) {
                return geocodeCollection([geoObject('Automatic Pickup', request[0], request[1])]);
            }

            if (request === 'Manual pickup text') {
                return geocodeCollection([{ properties: { text: 'Geocoder canonical' }, geometry: { getCoordinates: () => [55.71, 37.61] } }]);
            }

            return geocodeCollection([geoObject('Destination Place', 55.9, 37.8)]);
        });
        const fetch = vi.fn().mockResolvedValue({
            ok: true,
            status: 201,
            json: async () => ({ id: 1 }),
        });
        const geolocation = createGeolocation();
        const harness = createHarness({ ymaps, geolocation: geolocation.geolocation, controllerOptions: { fetch } });
        const controller = address.createAddressForm(harness.form, harness.options);

        geolocation.emitPosition(55.76, 37.63);
        await flushPromises();
        expect(controller.getResult().pickup_address).toBe('Automatic Pickup');

        harness.elements.fields.pickup.input.value = 'Manual pickup text';
        harness.elements.fields.pickup.input.trigger('input');
        expect(controller.fields.pickup.manual).toBe(true);
        expect(controller.getResult().pickup_address).toBe('Manual pickup text');

        geolocation.emitPosition(56.0, 38.0);
        await flushPromises();
        expect(controller.getResult().pickup_address).toBe('Manual pickup text');

        controller.selectAddress('destination', { address: 'Destination Place', lat: 55.9, lng: 37.8 });

        const result = await controller.submit(null);

        expect(result.ok).toBe(true);
        expect(result.result).toEqual({
            pickup_address: 'Manual pickup text',
            pickup_lat: 55.71,
            pickup_lng: 37.61,
            destination_address: 'Destination Place',
            destination_lat: 55.9,
            destination_lng: 37.8,
        });
        expect(fetch).toHaveBeenCalledTimes(1);
        const [url, request] = fetch.mock.calls[0];
        expect(url).toBe('/api/orders');
        expect(request.method).toBe('POST');
        expect(request.headers['X-CSRF-TOKEN']).toBe('csrf-token');
        expect(JSON.parse(request.body)).toEqual(result.result);
        expect(harness.feedback.textContent).toBe('Order created.');

        controller.destroy();
        geo.stopGeolocationWatch();
    });

    it('allows selecting request suggestions and marks them as the field value', async () => {
        const { address, geo } = await load();
        vi.useFakeTimers();
        const suggestions = [
            geoObject('Suggestion One', 55.1, 37.1),
            geoObject('Suggestion Two', 55.2, 37.2),
        ];
        const ymaps = createYmaps(async () => geocodeCollection(suggestions));
        const geolocation = createGeolocation();
        const harness = createHarness({
            ymaps,
            geolocation: geolocation.geolocation,
            controllerOptions: { suggestionDelay: 0 },
        });
        const controller = address.createAddressForm(harness.form, harness.options);

        harness.elements.fields.destination.input.value = 'Suggestion';
        harness.elements.fields.destination.input.trigger('input');
        await vi.runOnlyPendingTimersAsync();
        await flushPromises();

        const list = harness.elements.fields.destination.suggestions;
        expect(list.hidden).toBe(false);
        expect(list.children).toHaveLength(2);
        expect(list.children[0].textContent).toBe('Suggestion One');

        list.children[1].trigger('click');
        expect(controller.getResult().destination_address).toBe('Suggestion Two');
        expect(controller.getResult().destination_lat).toBe(55.2);
        expect(list.hidden).toBe(true);

        controller.destroy();
        geo.stopGeolocationWatch();
    });

    it('reverse geocodes a map point for the active pickup or destination field', async () => {
        const { address, geo } = await load();
        const ymaps = createYmaps(async (request) => {
            if (request[0] === 55.5) {
                return geocodeCollection([geoObject('Map Pickup', request[0], request[1])]);
            }
            return geocodeCollection([geoObject('Map Destination', request[0], request[1])]);
        });
        const mapController = createMapController();
        const harness = createHarness({
            ymaps,
            controllerOptions: { mapController },
        });
        const controller = address.createAddressForm(harness.form, harness.options);

        expect(mapController.clickHandler).toBeTypeOf('function');
        mapController.click(55.5, 37.5);
        await flushPromises();

        expect(controller.getResult().pickup_address).toBe('Map Pickup');
        expect(controller.getResult().pickup_lat).toBe(55.5);
        expect(mapController.markers.get('address-pickup')).toBeDefined();

        harness.elements.fields.destination.pick.trigger('click');
        expect(harness.status.textContent).toBe(address.SELECT_ON_MAP_MESSAGE);
        expect(harness.form.getAttribute('data-address-active-field')).toBe('destination');
        expect(controller.activeField).toBe('destination');

        mapController.click(55.9, 37.9);
        await flushPromises();

        expect(controller.getResult().destination_address).toBe('Map Destination');
        expect(controller.getResult().destination_lat).toBe(55.9);
        expect(mapController.markers.get('address-destination').coords).toEqual([55.9, 37.9]);

        controller.destroy();
        expect(mapController.removeClick).toHaveBeenCalled();
        geo.stopGeolocationWatch();
    });

    it('keeps map-click pickup coordinates and shows an error when reverse geocoding fails', async () => {
        const { address, geo } = await load();
        const ymaps = createYmaps(() => Promise.reject(new Error('reverse failed')));
        const mapController = createMapController();
        const fetch = vi.fn();
        const harness = createHarness({
            ymaps,
            controllerOptions: { mapController, fetch },
        });
        const controller = address.createAddressForm(harness.form, harness.options);

        mapController.click(55.5, 37.5);
        await flushPromises();

        expect(controller.getResult()).toMatchObject({
            pickup_address: '',
            pickup_lat: 55.5,
            pickup_lng: 37.5,
        });
        expect(controller.fields.pickup.source).toBe('map');
        expect(controller.fields.pickup.manual).toBe(false);
        expect(harness.elements.fields.pickup.lat.value).toBe('55.5');
        expect(harness.elements.fields.pickup.lng.value).toBe('37.5');
        expect(mapController.markers.get('address-pickup').coords).toEqual([55.5, 37.5]);
        expect(harness.elements.fields.pickup.error.textContent).toBe(address.GEOCODER_ERROR_MESSAGE);
        expect(harness.globalError.textContent).toBe(address.GEOCODER_ERROR_MESSAGE);
        expect(harness.globalError.textContent).not.toMatch(/[A-Za-z]/);

        const result = await controller.submit(null);
        expect(result.ok).toBe(false);
        expect(result.errors).toContain(address.PICKUP_EMPTY_MESSAGE);
        expect(fetch).not.toHaveBeenCalled();
        expect(harness.elements.fields.pickup.input.value).toBe('');

        controller.destroy();
        geo.stopGeolocationWatch();
    });

    it('keeps map-click destination coordinates when reverse geocoding fails', async () => {
        const { address, geo } = await load();
        const ymaps = createYmaps(() => Promise.reject(new Error('reverse failed')));
        const mapController = createMapController();
        const fetch = vi.fn();
        const harness = createHarness({ ymaps, controllerOptions: { mapController, fetch } });
        const controller = address.createAddressForm(harness.form, harness.options);

        harness.elements.fields.destination.pick.trigger('click');
        mapController.click(55.6, 37.6);
        await flushPromises();

        expect(controller.getResult()).toMatchObject({
            destination_address: '',
            destination_lat: 55.6,
            destination_lng: 37.6,
        });
        expect(harness.elements.fields.destination.lat.value).toBe('55.6');
        expect(harness.elements.fields.destination.lng.value).toBe('37.6');
        expect(mapController.markers.get('address-destination').coords).toEqual([55.6, 37.6]);
        expect(harness.elements.fields.destination.error.textContent).toBe(address.GEOCODER_ERROR_MESSAGE);
        expect(harness.globalError.textContent).toBe(address.GEOCODER_ERROR_MESSAGE);

        const result = await controller.submit(null);
        expect(result.ok).toBe(false);
        expect(result.errors).toContain(address.PICKUP_EMPTY_MESSAGE);
        expect(result.errors).toContain(address.DESTINATION_EMPTY_MESSAGE);
        expect(fetch).not.toHaveBeenCalled();

        controller.destroy();
        geo.stopGeolocationWatch();
    });

    it('shows exact Russian pickup error and blocks submission with empty manual address', async () => {
        const { address } = await load();
        const fetch = vi.fn();
        const harness = createHarness({ controllerOptions: { fetch } });
        const controller = address.createAddressForm(harness.form, harness.options);

        controller.selectAddress('pickup', { address: 'Temporary pickup', lat: 55.5, lng: 37.5 });
        controller.selectAddress('destination', { address: 'Destination', lat: 55.6, lng: 37.6 });
        controller.setManualInput('pickup', '');

        expect(controller.getResult()).toMatchObject({
            pickup_address: '',
            pickup_lat: null,
            pickup_lng: null,
        });
        expect(address.PICKUP_EMPTY_MESSAGE).toBe('Введите адрес посадки.');

        const result = await controller.submit(null);
        expect(result.ok).toBe(false);
        expect(result.errors).toEqual([address.PICKUP_EMPTY_MESSAGE]);
        expect(fetch).not.toHaveBeenCalled();
        expect(harness.elements.fields.pickup.error.textContent).toBe(address.PICKUP_EMPTY_MESSAGE);
        expect(harness.globalError.textContent).toBe(address.PICKUP_EMPTY_MESSAGE);
        expect(harness.globalError.textContent).not.toMatch(/[A-Za-z]/);
        expect(harness.elements.fields.pickup.input.value).toBe('');
        expect(harness.form.getAttribute('data-address-valid')).toBe('false');

        controller.destroy();
    });

    it('does not submit order when nonempty address has missing or invalid coordinates', async () => {
        const { address } = await load();
        const ymaps = createYmaps(() => Promise.reject(new Error('geocoder down')));
        const fetch = vi.fn();
        const harness = createHarness({ ymaps, controllerOptions: { fetch } });
        const controller = address.createAddressForm(harness.form, harness.options);

        controller.selectAddress('destination', { address: 'Destination', lat: 55.6, lng: 37.6 });
        controller.setManualInput('pickup', 'Pickup without resolved coordinates');

        const invalidCoordinates = [
            [null, null],
            [undefined, undefined],
            [999, 37.5],
        ];

        for (const [lat, lng] of invalidCoordinates) {
            controller.fields.pickup.lat = lat;
            controller.fields.pickup.lng = lng;

            const result = await controller.submit(null);

            expect(result.ok).toBe(false);
            expect(result.errors).toEqual([address.GEOCODER_ERROR_MESSAGE]);
            expect(fetch).not.toHaveBeenCalled();
            expect(harness.elements.fields.pickup.error.textContent).toBe(address.GEOCODER_ERROR_MESSAGE);
            expect(harness.globalError.textContent).toBe(address.GEOCODER_ERROR_MESSAGE);
            expect(harness.form.getAttribute('data-address-valid')).toBe('false');
        }

        expect(fetch).not.toHaveBeenCalled();

        controller.destroy();
    });

    it('handles geocoder failure while geolocating pickup - coordinates preserved', async () => {
        const { address, geo } = await load();
        const ymaps = createYmaps(() => Promise.reject(new Error('reverse down')));
        const geolocation = createGeolocation();
        const harness = createHarness({ ymaps, geolocation: geolocation.geolocation });
        const controller = address.createAddressForm(harness.form, harness.options);

        geolocation.emitPosition(55.76, 37.63);
        await flushPromises();

        expect(controller.getResult().pickup_address).toBe('');
        expect(harness.elements.fields.pickup.error.textContent).toBe(address.GEOCODER_ERROR_MESSAGE);
        // Coordinates should be preserved on geocoding failure, not zeroed out
        expect(controller.fields.pickup.lat).toBe(55.76);
        expect(controller.fields.pickup.lng).toBe(37.63);

        controller.destroy();
        geo.stopGeolocationWatch();
    });

    it('validates manual coordinates on change and blur events', async () => {
        const { address, geo } = await load();
        const ymaps = createYmaps(async (request) => geocodeCollection([
            geoObject(`Resolved ${request}`, 55.3, 37.3),
        ]));
        const harness = createHarness({ ymaps });
        const controller = address.createAddressForm(harness.form, harness.options);

        harness.elements.fields.pickup.input.value = 'First Address';
        harness.elements.fields.pickup.input.trigger('input');
        harness.elements.fields.pickup.input.trigger('change');
        await flushPromises();

        expect(controller.getResult().pickup_lat).toBe(55.3);
        expect(harness.elements.fields.pickup.error.textContent).toBe('');

        controller.setManualInput('destination', 'Second Address');
        harness.elements.fields.destination.input.trigger('blur');
        await flushPromises();
        expect(controller.getResult().destination_lat).toBe(55.3);

        controller.destroy();
        geo.stopGeolocationWatch();
    });

    it('handles missing geolocation, form initialization and reset lifecycle', async () => {
        const { address } = await load();
        const harness = createHarness({
            controllerOptions: { geolocation: null },
        });

        const controller = address.initAddressForm(harness.form, harness.options);
        expect(controller).not.toBeNull();
        expect(address.initAddressForm(harness.form, harness.options)).toBe(controller);
        expect(address.initAddressForms(harness.doc, harness.options)).toEqual([controller]);
        expect(harness.form.getAttribute('data-address-geolocation')).toBe('manual');

        controller.selectAddress('pickup', { address: 'Pickup', lat: 55, lng: 37 });
        expect(controller.setActiveField('destination')).toBe(true);
        expect(controller.setActiveField('unknown')).toBe(false);
        expect(controller.fields.pickup.address).toBe('Pickup');

        controller.reset();
        expect(controller.getResult().pickup_address).toBe('');
        expect(harness.elements.fields.pickup.input.value).toBe('');

        expect(address.destroyAddressForms(harness.doc)).toBe(1);
        expect(address.destroyAddressForms(harness.doc)).toBe(0);
        expect(address.destroyAddressForms(null)).toBe(0);
        expect(address.initAddressForms(null)).toEqual([]);
        expect(address.initAddressForm(null)).toBeNull();
        expect(address.createAddressForm(null)).toBeNull();
    });

    it('initializes through root form and ignores roots without forms', async () => {
        const { address } = await load();
        const harness = createHarness({ controllerOptions: { geolocation: null } });

        const controller = address.initAddressForms(harness.form, harness.options);
        expect(controller).toHaveLength(1);
        expect(controller[0].form).toBe(harness.form);

        const emptyRoot = { querySelectorAll: () => [], querySelector: () => null };
        expect(address.initAddressForms(emptyRoot, harness.options)).toEqual([]);
        expect(address.initAddressForm(emptyRoot, harness.options)).toBeNull();
        expect(address.initAddressForms({ querySelectorAll: () => { throw new Error('bad'); } }, harness.options)).toEqual([]);
    });
});

describe('address form DOM events and map discovery', () => {
    it('submits through the form submit event and prevents default', async () => {
        const { address, geo } = await load();
        const fetch = vi.fn().mockResolvedValue({ ok: false, status: 422, json: async () => ({ message: 'Invalid order' }) });
        const harness = createHarness({ controllerOptions: { fetch } });
        harness.form.attributes.delete('data-address-endpoint');
        harness.form.setAttribute('action', '/fallback-orders');
        const controller = address.createAddressForm(harness.form, harness.options);

        controller.selectAddress('pickup', { address: 'Pickup', lat: 55, lng: 37 });
        controller.selectAddress('destination', { address: 'Destination', lat: 55.1, lng: 37.1 });

        const event = harness.form.trigger('submit');
        await flushPromises();

        expect(event.preventDefault).toHaveBeenCalled();
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(fetch.mock.calls[0][0]).toBe('/fallback-orders');
        expect(harness.globalError.textContent).toBe('Invalid order');

        controller.destroy();
        geo.stopGeolocationWatch();
    });

    it('reports network and HTTP failures during order submission', async () => {
        const { address, geo } = await load();
        const harness = createHarness({
            controllerOptions: {
                fetch: vi.fn().mockRejectedValue(new Error('offline')),
            },
        });
        const controller = address.createAddressForm(harness.form, harness.options);
        controller.selectAddress('pickup', { address: 'Pickup', lat: 55, lng: 37 });
        controller.selectAddress('destination', { address: 'Destination', lat: 55.1, lng: 37.1 });

        const failed = await controller.submit(null);
        expect(failed.ok).toBe(false);
        expect(harness.globalError.textContent).toBe(address.ORDER_SUBMIT_ERROR_MESSAGE);

        controller.destroy();
        geo.stopGeolocationWatch();
    });

    it('shows API validation errors and disables the submit button on active order conflicts', async () => {
        const { address, geo } = await load();
        const errorHarness = createHarness({
            controllerOptions: {
                fetch: vi.fn().mockResolvedValue({
                    ok: false,
                    status: 422,
                    json: async () => ({ errors: { pickup_address: ['Invalid pickup.'] } }),
                }),
            },
        });
        const errorController = address.createAddressForm(errorHarness.form, errorHarness.options);
        errorController.selectAddress('pickup', { address: 'Pickup', lat: 55, lng: 37 });
        errorController.selectAddress('destination', { address: 'Destination', lat: 55.1, lng: 37.1 });

        const invalid = await errorController.submit(null);
        expect(invalid.ok).toBe(false);
        expect(errorHarness.globalError.textContent).toBe('Invalid pickup.');
        errorController.destroy();

        const conflictHarness = createHarness({
            controllerOptions: {
                fetch: vi.fn().mockResolvedValue({
                    ok: false,
                    status: 409,
                    json: async () => ({ message: 'Client [1] already has an active order.' }),
                }),
            },
        });
        const conflictController = address.createAddressForm(conflictHarness.form, conflictHarness.options);
        conflictController.selectAddress('pickup', { address: 'Pickup', lat: 55, lng: 37 });
        conflictController.selectAddress('destination', { address: 'Destination', lat: 55.1, lng: 37.1 });

        const conflict = await conflictController.submit(null);
        expect(conflict.ok).toBe(false);
        expect(conflictHarness.globalError.textContent).toBe('Client [1] already has an active order.');
        expect(conflictHarness.form.getAttribute('data-address-conflict')).toBe('true');
        expect(conflictHarness.submit.disabled).toBe(true);
        conflictController.destroy();

        const fallbackConflictHarness = createHarness({
            controllerOptions: {
                fetch: vi.fn().mockResolvedValue({
                    ok: false,
                    status: 409,
                    json: async () => ({}),
                }),
            },
        });
        const fallbackConflict = address.createAddressForm(
            fallbackConflictHarness.form,
            fallbackConflictHarness.options,
        );
        fallbackConflict.selectAddress('pickup', { address: 'Pickup', lat: 55, lng: 37 });
        fallbackConflict.selectAddress('destination', { address: 'Destination', lat: 55.1, lng: 37.1 });
        await fallbackConflict.submit(null);
        expect(fallbackConflictHarness.globalError.textContent).toBe(address.ORDER_CONFLICT_MESSAGE);
        fallbackConflict.destroy();

        geo.stopGeolocationWatch();
    });

    it('resolves and disables a submit button associated with the form by id', async () => {
        const { address, geo } = await load();
        const harness = createHarness({
            controllerOptions: {
                fetch: vi.fn().mockResolvedValue({
                    ok: false,
                    status: 409,
                    json: async () => ({ message: 'Already active.' }),
                }),
            },
        });
        harness.form.setAttribute('id', 'client-order-form');
        harness.form.selectors.delete('[data-address-submit]');
        harness.form.selectors.delete('button[type="submit"]');
        const externalSubmit = new FakeElement('button', {
            'data-address-submit': '',
            form: 'client-order-form',
            type: 'submit',
        });
        harness.doc.querySelectorAll = (selector) => (selector === '[data-address-submit], button[type="submit"]'
            ? [externalSubmit]
            : []);

        const controller = address.createAddressForm(harness.form, harness.options);
        controller.selectAddress('pickup', { address: 'Pickup', lat: 55, lng: 37 });
        controller.selectAddress('destination', { address: 'Destination', lat: 55.1, lng: 37.1 });

        const conflict = await controller.submit(null);
        expect(conflict.ok).toBe(false);
        expect(externalSubmit.disabled).toBe(true);

        controller.destroy();
        geo.stopGeolocationWatch();
    });

    it('redirects to the client active order page after successful order creation', async () => {
        const { address, geo } = await load();
        const location = { assign: vi.fn() };
        const harness = createHarness({
            controllerOptions: {
                fetch: vi.fn().mockResolvedValue({
                    ok: true,
                    status: 201,
                    json: async () => ({ id: 9 }),
                }),
                location,
            },
        });
        harness.form.setAttribute('data-address-redirect-url', '/client/orders/active');
        const controller = address.createAddressForm(harness.form, harness.options);
        controller.selectAddress('pickup', { address: 'Pickup', lat: 55, lng: 37 });
        controller.selectAddress('destination', { address: 'Destination', lat: 55.1, lng: 37.1 });

        const result = await controller.submit(null);
        expect(result.ok).toBe(true);
        expect(location.assign).toHaveBeenCalledWith('/client/orders/active');
        controller.destroy();

        const hrefLocation = {};
        const hrefHarness = createHarness({
            controllerOptions: {
                fetch: vi.fn().mockResolvedValue({
                    ok: true,
                    status: 201,
                    json: async () => ({ id: 10 }),
                }),
                location: hrefLocation,
                redirectUrl: '/client/orders/active',
            },
        });
        const hrefController = address.createAddressForm(hrefHarness.form, hrefHarness.options);
        hrefController.selectAddress('pickup', { address: 'Pickup', lat: 55, lng: 37 });
        hrefController.selectAddress('destination', { address: 'Destination', lat: 55.1, lng: 37.1 });
        await hrefController.submit(null, { location: hrefLocation });
        expect(hrefLocation.href).toBe('/client/orders/active');
        hrefController.destroy();

        const brokenLocation = {
            assign() {
                throw new Error('blocked');
            },
        };
        const brokenHarness = createHarness({
            controllerOptions: {
                fetch: vi.fn().mockResolvedValue({
                    ok: true,
                    status: 201,
                    json: async () => ({ id: 11 }),
                }),
                location: brokenLocation,
                redirectUrl: '/client/orders/active',
            },
        });
        const brokenController = address.createAddressForm(brokenHarness.form, brokenHarness.options);
        brokenController.selectAddress('pickup', { address: 'Pickup', lat: 55, lng: 37 });
        brokenController.selectAddress('destination', { address: 'Destination', lat: 55.1, lng: 37.1 });
        const broken = await brokenController.submit(null);
        expect(broken.ok).toBe(true);
        brokenController.destroy();

        geo.stopGeolocationWatch();
    });

    it('attaches to map elements and responds to map initialization events', async () => {
        const { address, geo } = await load();
        const ymaps = createYmaps(async (request) => geocodeCollection([
            geoObject('Initialized Map Pickup', request[0], request[1]),
        ]));
        const mapController = createMapController();
        const mapElement = new FakeElement('div', { 'data-address-map': '' });
        mapElement.__taxiMapController = mapController;
        const harness = createHarness({
            ymaps,
            mapElement: { address: mapElement, order: mapElement, taxi: mapElement },
            controllerOptions: { geolocation: null, mapController: undefined },
        });

        const controller = address.createAddressForm(harness.form, harness.options);
        expect(mapController.clickHandler).toBeTypeOf('function');

        mapController.click(55.4, 37.4);
        await flushPromises();
        expect(controller.getResult().pickup_address).toBe('Initialized Map Pickup');

        controller.destroy();

        const pendingElement = new FakeElement('div', { 'data-address-map': '' });
        const pendingHarness = createHarness({
            ymaps,
            mapElement: { address: pendingElement, order: pendingElement, taxi: pendingElement },
            controllerOptions: { geolocation: null },
        });
        const pendingController = address.createAddressForm(pendingHarness.form, pendingHarness.options);
        const secondController = createMapController();
        pendingHarness.win.trigger('taxi:map:initialized', {
            detail: { controller: secondController, container: pendingElement },
        });
        expect(secondController.clickHandler).toBeTypeOf('function');
        pendingController.destroy();

        geo.stopGeolocationWatch();
    });

    it('handles map initialization events without an explicit map element', async () => {
        const { address, geo } = await load();
        const mapController = createMapController();
        const container = new FakeElement('div');
        const harness = createHarness({
            controllerOptions: { geolocation: null, ymaps: { geocode: vi.fn() } },
        });

        const controller = address.createAddressForm(harness.form, harness.options);
        harness.win.trigger('taxi:map:initialized', {
            detail: { controller: mapController, container },
        });

        expect(mapController.clickHandler).toBeTypeOf('function');
        controller.destroy();
        geo.stopGeolocationWatch();
    });

    it('ignores invalid map clicks and manual input for unknown fields', async () => {
        const { address, geo } = await load();
        const mapController = createMapController();
        const harness = createHarness({
            controllerOptions: { geolocation: null, mapController },
        });
        const controller = address.createAddressForm(harness.form, harness.options);

        expect(await controller.handleMapPoint('pickup', [999, 999])).toMatchObject({ ok: false });
        expect(await controller.handleMapPoint('unknown', [55, 37])).toMatchObject({ ok: false });
        expect(controller.setManualInput('unknown', 'x')).toBe(false);
        expect(await controller.searchAddress('unknown', 'x')).toMatchObject({ ok: false });
        expect(await controller.searchAddress('pickup', '   ')).toMatchObject({ ok: false });
        expect(controller.selectAddress('unknown', { address: 'x', lat: 1, lng: 2 })).toBe(false);
        expect(controller.selectAddress('pickup', { address: '', lat: 1, lng: 2 })).toBe(false);

        const handler = mapController.clickHandler;
        handler({ get: () => null });
        handler({ get: () => { throw new Error('bad'); } });
        handler(null);

        controller.destroy();
        geo.stopGeolocationWatch();
    });

    it('supports async map loader and submitted false option', async () => {
        const { address, geo } = await load();
        const ymaps = createYmaps(async () => geocodeCollection([geoObject('Loaded Address', 55, 37)]));
        const loadMaps = vi.fn().mockResolvedValue(ymaps);
        const harness = createHarness({
            controllerOptions: {
                geolocation: null,
                loadMaps,
                submit: false,
            },
        });
        const controller = address.createAddressForm(harness.form, harness.options);
        controller.setManualInput('pickup', 'Loaded');
        controller.selectAddress('destination', { address: 'Destination', lat: 55.1, lng: 37.1 });

        const result = await controller.submit(null);
        expect(result.ok).toBe(true);
        expect(result.submitted).toBe(false);
        expect(harness.elements.fields.pickup.lat.value).toBe('55');
        expect(loadMaps).toHaveBeenCalledWith(expect.objectContaining({
            key: 'test-key',
            lang: 'ru_RU',
        }));

        const brokenLoaderHarness = createHarness({
            controllerOptions: {
                geolocation: null,
                loadMaps: vi.fn().mockRejectedValue(new Error('load failed')),
            },
        });
        const broken = address.createAddressForm(brokenLoaderHarness.form, brokenLoaderHarness.options);
        broken.setManualInput('pickup', 'No maps');
        const failed = await broken.submit(null);
        expect(failed.ok).toBe(false);

        broken.destroy();
        controller.destroy();
        geo.stopGeolocationWatch();
    });
});

describe('address defensive branches', () => {
    it('normalizes extra coordinate and geocoder response shapes', async () => {
        const { address } = await load();

        expect(address.normalizeAddressCoordinates('   ')).toBeNull();
        expect(address.normalizeAddressCoordinates([])).toBeNull();
        expect(address.normalizeAddressCoordinates({ latitude: '55.5', longitude: '37.5' })).toEqual({
            lat: 55.5,
            lng: 37.5,
        });
        expect(address.normalizeAddressCoordinates({ lat: ' ', lng: 37 })).toBeNull();
        expect(address.isValidAddressCoordinates('bad', 37)).toBe(false);
        expect(address.isValidAddressCoordinates(null, 37)).toBe(false);

        expect(address.extractGeocodeResults({
            geoObjects: {
                getLength: () => 2,
                get: (index) => (index === 0 ? null : geoObject('Second', 5, 6)),
            },
        })).toEqual([{ address: 'Second', lat: 5, lng: 6 }]);

        expect(address.extractGeocodeResults({
            geoObjects: { get: () => null },
        })).toEqual([]);
        expect(address.extractGeocodeResults({
            geoObjects: { get: () => { throw new Error('bad collection'); } },
        })).toEqual([]);
        expect(address.extractGeocodeResults({
            geoObjects: { address: 'Direct collection', coords: [7, 8] },
        })).toEqual([{ address: 'Direct collection', lat: 7, lng: 8 }]);

        expect(address.extractGeocodeResults([
            null,
            { name: 'No coordinates' },
            {
                getAddressLine: () => '',
                properties: {
                    get: () => { throw new Error('bad getter'); },
                    text: 'Plain property text',
                },
                geometry: { getCoordinates: () => { throw new Error('bad geometry'); }, coordinates: [9, 10] },
            },
            {
                properties: { get: () => null, name: 'Plain name' },
                geometry: { coords: [11, 12] },
            },
            {
                address: 'Coordinates fallback',
                coordinates: [13, 14],
            },
            {
                name: 'Direct lat/lng',
                lat: 15,
                lng: 16,
            },
        ])).toEqual([
            { address: 'Plain property text', lat: 9, lng: 10 },
            { address: 'Plain name', lat: 11, lng: 12 },
            { address: 'Coordinates fallback', lat: 13, lng: 14 },
            { address: 'Direct lat/lng', lat: 15, lng: 16 },
        ]);

        const ymaps = createYmaps(async () => geocodeCollection([geoObject('Option Address', 1, 2)]));
        const result = await address.geocodeAddress(ymaps, 42, { results: 3 });
        expect(result.error).toBe(address.EMPTY_ADDRESS_MESSAGE);
        const geocoded = await address.geocodeAddress(ymaps, 'Options', {
            results: 3,
            geocodeOptions: { bounded: true },
        });
        expect(geocoded.address).toBe('Option Address');
        expect(ymaps.geocode).toHaveBeenCalledWith('Options', { results: 3, bounded: true });
        expect((await address.reverseGeocode(null, [1, 2])).ok).toBe(false);
    });

    it('handles submit concurrency, missing transport and sparse responses', async () => {
        const { address, geo } = await load();

        vi.stubGlobal('fetch', undefined);
        const noFetchHarness = createHarness({ controllerOptions: { geolocation: null, fetch: null } });
        const noFetch = address.createAddressForm(noFetchHarness.form, noFetchHarness.options);
        noFetch.selectAddress('pickup', { address: 'Pickup', lat: 55, lng: 37 });
        noFetch.selectAddress('destination', { address: 'Destination', lat: 55.1, lng: 37.1 });
        const noFetchResult = await noFetch.submit(null);
        expect(noFetchResult).toMatchObject({ ok: true, submitted: false });
        noFetch.destroy();

        const noActionHarness = createHarness({
            controllerOptions: { geolocation: null, fetch: vi.fn() },
        });
        noActionHarness.form.attributes.delete('data-address-endpoint');
        noActionHarness.form.setAttribute('action', '');
        const noAction = address.createAddressForm(noActionHarness.form, noActionHarness.options);
        noAction.selectAddress('pickup', { address: 'Pickup', lat: 55, lng: 37 });
        noAction.selectAddress('destination', { address: 'Destination', lat: 55.1, lng: 37.1 });
        const noActionResult = await noAction.submit(null);
        expect(noActionResult.ok).toBe(false);
        expect(noActionHarness.globalError.textContent).toBe(address.ORDER_SUBMIT_ERROR_MESSAGE);
        noAction.destroy();

        const validationError = vi.fn();
        const resultCallback = vi.fn();
        const sparseHarness = createHarness({
            controllerOptions: {
                geolocation: null,
                fetch: vi.fn().mockResolvedValue({}),
                onValidationError: validationError,
                onResult: resultCallback,
            },
        });
        const sparse = address.createAddressForm(sparseHarness.form, sparseHarness.options);
        await sparse.submit(null);
        expect(validationError).toHaveBeenCalledTimes(1);
        sparse.selectAddress('pickup', { address: 'Pickup', lat: 55, lng: 37 });
        sparse.selectAddress('destination', { address: 'Destination', lat: 55.1, lng: 37.1 });
        const sparseResult = await sparse.submit(null);
        expect(resultCallback).toHaveBeenCalledTimes(1);
        expect(sparseResult.ok).toBe(false);
        expect(sparseHarness.globalError.textContent).toBe(address.ORDER_SUBMIT_ERROR_MESSAGE);
        sparse.destroy();

        const stringErrorsHarness = createHarness({
            controllerOptions: {
                geolocation: null,
                fetch: vi.fn().mockResolvedValue({
                    ok: false,
                    status: 422,
                    json: async () => ({ errors: { pickup_address: 'String pickup error' } }),
                }),
            },
        });
        const stringErrors = address.createAddressForm(stringErrorsHarness.form, stringErrorsHarness.options);
        stringErrors.selectAddress('pickup', { address: 'Pickup', lat: 55, lng: 37 });
        stringErrors.selectAddress('destination', { address: 'Destination', lat: 55.1, lng: 37.1 });
        const stringResult = await stringErrors.submit(null);
        expect(stringResult.ok).toBe(false);
        expect(stringErrorsHarness.globalError.textContent).toBe('String pickup error');
        stringErrors.destroy();

        let releaseFetch;
        const pendingFetch = vi.fn(() => new Promise((resolve) => {
            releaseFetch = () => resolve({ status: 201, ok: true, json: async () => ({ id: 1 }) });
        }));
        const concurrentHarness = createHarness({
            controllerOptions: { geolocation: null, fetch: pendingFetch },
        });
        const concurrent = address.createAddressForm(concurrentHarness.form, concurrentHarness.options);
        concurrent.selectAddress('pickup', { address: 'Pickup', lat: 55, lng: 37 });
        concurrent.selectAddress('destination', { address: 'Destination', lat: 55.1, lng: 37.1 });
        const firstSubmit = concurrent.submit(null);
        const secondSubmit = await concurrent.submit(null);
        expect(secondSubmit).toMatchObject({ ok: false, errors: [] });
        releaseFetch();
        expect((await firstSubmit).ok).toBe(true);
        expect(pendingFetch).toHaveBeenCalledTimes(1);
        concurrent.destroy();
        expect(concurrent.handleGeolocationError()).toBe(false);

        geo.stopGeolocationWatch();
    });
});
