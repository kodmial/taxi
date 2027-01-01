import { afterEach, describe, expect, it, vi } from 'vitest';

class MemoryStorage {
    constructor() {
        this.store = new Map();
    }

    getItem(key) {
        return this.store.has(key) ? this.store.get(key) : null;
    }

    setItem(key, value) {
        this.store.set(String(key), String(value));
    }
}

class FakeWindow {
    constructor() {
        this.listeners = new Map();
        this.events = [];
    }

    addEventListener(type, listener) {
        const list = this.listeners.get(type) || [];
        list.push(listener);
        this.listeners.set(type, list);
    }

    removeEventListener(type, listener) {
        const list = this.listeners.get(type) || [];
        this.listeners.set(
            type,
            list.filter((entry) => entry !== listener),
        );
    }

    dispatchEvent(event) {
        this.events.push(event);
        const list = [...(this.listeners.get(event.type) || [])];
        list.forEach((listener) => listener(event));

        return true;
    }
}

function createElement(tagName = 'div') {
    return {
        tagName,
        textContent: '',
        hidden: false,
        attributes: new Map(),
        children: [],
        setAttribute(name, value) {
            this.attributes.set(name, String(value));
        },
        getAttribute(name) {
            return this.attributes.has(name) ? this.attributes.get(name) : null;
        },
        appendChild(child) {
            this.children.push(child);
            return child;
        },
    };
}

function createDocument(options = {}) {
    const token = Object.prototype.hasOwnProperty.call(options, 'token') ? options.token : 'token';
    const errorElement = options.errorElement ?? true;
    const maps = options.maps ?? [];
    const error = errorElement
        ? {
              ...createElement('p'),
              hidden: true,
              setAttribute(name, value) {
                  this.attributes.set(name, String(value));
              },
          }
        : null;
    const mapElements = maps.map((controller) => ({ __taxiMapController: controller }));
    const track = createElement('div');
    const doc = {
        error,
        track,
        mapElements,
        createElement,
        querySelector(selector) {
            if (selector === 'meta[name="csrf-token"]') {
                return token === null || token === undefined ? null : { getAttribute: () => token };
            }

            if (selector === '[data-location-error]') {
                return error;
            }

            return null;
        },
        querySelectorAll(selector) {
            if (selector === '[data-location-track]') {
                return token === null || token === undefined ? [] : [track];
            }

            if (selector === '[data-taxi-map]') {
                return mapElements;
            }

            return [];
        },
    };

    return { doc, error, track, mapElements };
}

function createMapController() {
    const markers = new Map();
    const added = [];
    const updated = [];

    return {
        markers,
        added,
        updated,
        centerMap: vi.fn(() => true),
        hasMarker: (id) => markers.has(id),
        getMarker: (id) => markers.get(id) || null,
        addMarker: vi.fn((id, descriptor) => {
            if (markers.has(id)) {
                return null;
            }

            const marker = {
                id,
                coords: [...descriptor.coords],
                properties: { ...(descriptor.properties || {}) },
                options: descriptor.options,
            };
            markers.set(id, marker);
            added.push(marker);

            return id;
        }),
        updateMarker: vi.fn((id, changes) => {
            const marker = markers.get(id);

            if (!marker) {
                return false;
            }

            if (changes.coords) {
                marker.coords = [...changes.coords];
            }

            if (changes.properties) {
                marker.properties = { ...marker.properties, ...changes.properties };
            }

            updated.push({ id, coords: marker.coords });

            return true;
        }),
        resetTracking() {
            markers.clear();
            added.length = 0;
            updated.length = 0;
            this.centerMap.mockClear();
            this.addMarker.mockClear();
            this.updateMarker.mockClear();
        },
    };
}

function createGeolocation() {
    let nextWatchId = 7;
    let latestWatchId = null;
    let optionsPassed = null;
    const watches = new Map();
    const geolocation = {
        watchPosition: vi.fn((success, error, options) => {
            const id = nextWatchId;
            nextWatchId += 1;
            watches.set(id, { success, error, options });
            latestWatchId = id;
            optionsPassed = options;

            return id;
        }),
        clearWatch: vi.fn(),
    };

    function emitPosition(latitude, longitude, accuracy = 10, watchId = latestWatchId) {
        const watch = watches.get(watchId);
        watch?.success?.({ coords: { latitude, longitude, accuracy } });
    }

    function emitError(error, watchId = latestWatchId) {
        const watch = watches.get(watchId);
        watch?.error?.(error);
    }

    return {
        geolocation,
        emitPosition,
        emitError,
        get options() {
            return optionsPassed;
        },
        get latestWatchId() {
            return latestWatchId;
        },
    };
}

function response(status, body = {}) {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: vi.fn().mockResolvedValue(body),
    };
}

async function loadLocation() {
    vi.resetModules();

    return import('./location.js');
}

async function flushPromises() {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('location fetch helpers', () => {
    it('reads the csrf token from the layout meta tag and builds JSON headers', async () => {
        const { getLocationCsrfToken, locationRequestHeaders } = await loadLocation();

        expect(getLocationCsrfToken(createDocument({ token: 'token-123' }).doc)).toBe('token-123');
        expect(getLocationCsrfToken(createDocument({ token: null }).doc)).toBe('');
        expect(getLocationCsrfToken(null)).toBe('');

        expect(locationRequestHeaders('token-123')).toEqual({
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'X-CSRF-TOKEN': 'token-123',
        });

        expect(locationRequestHeaders('')).toEqual({
            Accept: 'application/json',
            'Content-Type': 'application/json',
        });
    });

    it('validates coordinate ranges and numeric types', async () => {
        const { isValidLocation } = await loadLocation();

        expect(isValidLocation(-90, -180)).toBe(true);
        expect(isValidLocation(90, 180)).toBe(true);
        expect(isValidLocation(55.7558, 37.6173)).toBe(true);
        expect(isValidLocation(-90.1, 0)).toBe(false);
        expect(isValidLocation(90.1, 0)).toBe(false);
        expect(isValidLocation(0, -180.1)).toBe(false);
        expect(isValidLocation(0, 180.1)).toBe(false);
        expect(isValidLocation('55', 37)).toBe(false);
        expect(isValidLocation(Number.NaN, 37)).toBe(false);
    });

    it('sends a PUT request with JSON body, csrf token and credentials', async () => {
        const { LOCATION_ENDPOINT, updateLocation } = await loadLocation();
        const fetch = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({ latitude: 55.7558, longitude: 37.6173 }),
        });

        const result = await updateLocation(55.7558, 37.6173, {
            fetch,
            document: createDocument({ token: 'csrf-value' }).doc,
        });

        expect(fetch).toHaveBeenCalledWith(LOCATION_ENDPOINT, {
            method: 'PUT',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
                'X-CSRF-TOKEN': 'csrf-value',
            },
            body: JSON.stringify({ latitude: 55.7558, longitude: 37.6173 }),
            credentials: 'same-origin',
        });
        expect(result).toEqual({
            ok: true,
            status: 200,
            data: { latitude: 55.7558, longitude: 37.6173 },
        });
    });

    it('supports explicit csrf token, custom endpoint and non-json responses', async () => {
        const { updateLocation } = await loadLocation();
        const fetch = vi.fn().mockResolvedValue({
            ok: false,
            status: 422,
            json: async () => {
                throw new Error('invalid json');
            },
        });

        const result = await updateLocation(1, 2, {
            fetch,
            csrfToken: 'explicit-token',
            endpoint: '/custom-location',
        });

        expect(fetch).toHaveBeenCalledWith('/custom-location', expect.objectContaining({
            method: 'PUT',
            headers: expect.objectContaining({
                Accept: 'application/json',
                'X-CSRF-TOKEN': 'explicit-token',
            }),
        }));
        expect(result).toEqual({ ok: false, status: 422, data: null });
    });

    it('rejects invalid coordinates and unavailable or failing fetch implementations', async () => {
        const { updateLocation } = await loadLocation();
        const fetch = vi.fn();

        await expect(updateLocation(91, 0, { fetch })).resolves.toEqual({
            ok: false,
            status: 422,
            data: null,
        });
        expect(fetch).not.toHaveBeenCalled();

        await expect(updateLocation(1, 2, { fetch: null })).resolves.toEqual({
            ok: false,
            status: 0,
            data: null,
        });

        const failingFetch = vi.fn().mockRejectedValue(new Error('network'));
        await expect(updateLocation(1, 2, { fetch: failingFetch })).resolves.toEqual({
            ok: false,
            status: 0,
            data: null,
        });
    });
});

describe('location tracking integration', () => {
    function setup({ maps = [createMapController()], errorElement = true } = {}) {
        const storage = new MemoryStorage();
        const win = new FakeWindow();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', win);
        const page = createDocument({ token: 'csrf-token', errorElement, maps });
        const geo = createGeolocation();
        const fetch = vi.fn().mockResolvedValue(response(200, {}));

        return { page, geo, fetch, win, storage };
    }

    it('watches geolocation only when a tracking marker is present', async () => {
        const { initLocationTracking } = await loadLocation();
        const { doc } = createDocument({ token: null });
        const geolocation = {
            watchPosition: vi.fn(),
            clearWatch: vi.fn(),
        };

        expect(initLocationTracking(doc, { geolocation })).toBeNull();
        expect(initLocationTracking(null, { geolocation })).toBeNull();
        expect(geolocation.watchPosition).not.toHaveBeenCalled();
    });

    it('updates the map marker and sends the first location immediately with PUT headers', async () => {
        const { LOCATION_ENDPOINT, LOCATION_MARKER_ID, initLocationTracking } = await loadLocation();
        const controller = createMapController();
        const { page, geo, fetch } = setup({ maps: [controller] });

        const watchId = initLocationTracking(page.doc, {
            geolocation: geo.geolocation,
            fetch,
        });

        expect(watchId).toBe(7);
        expect(geo.geolocation.watchPosition).toHaveBeenCalledTimes(1);
        expect(geo.geolocation.watchPosition).toHaveBeenCalledWith(
            expect.any(Function),
            expect.any(Function),
            {
                enableHighAccuracy: true,
                maximumAge: 30000,
                timeout: 30000,
            },
        );
        expect(geo.options).toEqual({
            enableHighAccuracy: true,
            maximumAge: 30000,
            timeout: 30000,
        });

        geo.emitPosition(55.7, 37.6);

        expect(fetch).toHaveBeenCalledWith(LOCATION_ENDPOINT, {
            method: 'PUT',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
                'X-CSRF-TOKEN': 'csrf-token',
            },
            body: JSON.stringify({ latitude: 55.7, longitude: 37.6 }),
            credentials: 'same-origin',
        });
        expect(controller.addMarker).toHaveBeenCalledWith(
            LOCATION_MARKER_ID,
            expect.objectContaining({ coords: [55.7, 37.6] }),
        );
        expect(controller.getMarker(LOCATION_MARKER_ID).coords).toEqual([55.7, 37.6]);
        expect(controller.centerMap).toHaveBeenCalledTimes(1);
        expect(controller.centerMap).toHaveBeenCalledWith([55.7, 37.6]);
        expect(page.error.hidden).toBe(true);

        await flushPromises();
    });

    it('throttles updates to one request per five seconds while still updating the marker', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-05-01T10:00:00.000Z'));
        const { LOCATION_MARKER_ID, initLocationTracking } = await loadLocation();
        const controller = createMapController();
        const { page, geo, fetch } = setup({ maps: [controller] });
        const fetchMock = vi.fn().mockResolvedValue(response(200, {}));
        fetch.mockImplementation(fetchMock);

        initLocationTracking(page.doc, {
            geolocation: geo.geolocation,
            fetch,
        });

        geo.emitPosition(10, 20);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(controller.getMarker(LOCATION_MARKER_ID).coords).toEqual([10, 20]);

        await vi.advanceTimersByTimeAsync(4000);
        geo.emitPosition(11, 21);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(controller.getMarker(LOCATION_MARKER_ID).coords).toEqual([11, 21]);

        await vi.advanceTimersByTimeAsync(1000);

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(fetchMock.mock.calls[1][1].body).toBe(
            JSON.stringify({ latitude: 11, longitude: 21 }),
        );

        geo.emitPosition(12, 22);
        expect(fetchMock).toHaveBeenCalledTimes(2);

        await vi.advanceTimersByTimeAsync(5000);
        expect(fetchMock).toHaveBeenCalledTimes(3);
        expect(controller.getMarker(LOCATION_MARKER_ID).coords).toEqual([12, 22]);
    });

    it('keeps the marker and retries on the next position after failed PUT responses and network errors', async () => {
        const { LOCATION_MARKER_ID, initLocationTracking } = await loadLocation();
        const controller = createMapController();
        const { page, geo, win } = setup({ maps: [controller] });
        const fetch = vi.fn()
            .mockResolvedValueOnce(response(401, { message: 'Unauthenticated.' }))
            .mockResolvedValueOnce(response(419, { message: 'CSRF token mismatch.' }))
            .mockResolvedValueOnce(response(422, { message: 'Invalid data.' }))
            .mockResolvedValueOnce(response(500, { message: 'Server error.' }))
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValue(response(200, {}));

        initLocationTracking(page.doc, {
            geolocation: geo.geolocation,
            fetch,
        });

        const failures = [
            [55.1, 37.1],
            [55.2, 37.2],
            [55.3, 37.3],
            [55.4, 37.4],
            [55.5, 37.5],
        ];

        let expectedCalls = 0;

        for (const [latitude, longitude] of failures) {
            geo.emitPosition(latitude, longitude);
            expectedCalls += 1;
            await flushPromises();

            expect(fetch).toHaveBeenCalledTimes(expectedCalls);
            expect(controller.getMarker(LOCATION_MARKER_ID).coords).toEqual([latitude, longitude]);
        }

        geo.emitPosition(55.6, 37.6);
        await flushPromises();

        expect(fetch).toHaveBeenCalledTimes(6);
        expect(controller.getMarker(LOCATION_MARKER_ID).coords).toEqual([55.6, 37.6]);

        geo.emitPosition(55.7, 37.7);
        await flushPromises();
        expect(controller.getMarker(LOCATION_MARKER_ID).coords).toEqual([55.7, 37.7]);

        win.dispatchEvent({ type: 'pagehide' });
    });

    it('shows a geolocation error, keeps the map usable and hides the error after a position arrives', async () => {
        const {
            GEOLOCATION_DENIED_MESSAGE,
            LOCATION_MARKER_ID,
            initLocationTracking,
        } = await loadLocation();
        const controller = createMapController();
        const { page, geo, fetch } = setup({ maps: [controller] });

        initLocationTracking(page.doc, {
            geolocation: geo.geolocation,
            fetch,
        });

        geo.emitError({ code: 1, message: 'Permission denied' });

        expect(page.error.hidden).toBe(false);
        expect(page.error.textContent).toBe(GEOLOCATION_DENIED_MESSAGE);
        expect(page.error.getAttribute('role')).toBe('alert');
        expect(page.mapElements[0].__taxiMapController).toBe(controller);

        geo.emitPosition(55, 37);
        expect(page.error.hidden).toBe(true);
        expect(page.error.textContent).toBe('');
        expect(controller.getMarker(LOCATION_MARKER_ID).coords).toEqual([55, 37]);

        await flushPromises();
    });

    it('shows an unavailable message when geolocation is missing and keeps the map working', async () => {
        const { GEOLOCATION_UNAVAILABLE_MESSAGE, initLocationTracking } = await loadLocation();
        const controller = createMapController();
        const { page, fetch, win } = setup({ maps: [controller] });

        expect(initLocationTracking(page.doc, { geolocation: null, fetch })).toBeNull();
        expect(initLocationTracking(page.doc, {
            geolocation: { watchPosition: 'not-a-function' },
            fetch,
        })).toBeNull();

        expect(page.error.hidden).toBe(false);
        expect(page.error.textContent).toBe(GEOLOCATION_UNAVAILABLE_MESSAGE);
        expect(page.mapElements[0].__taxiMapController).toBe(controller);
        expect(fetch).not.toHaveBeenCalled();
        expect(win.listeners.get('pagehide') || []).toHaveLength(0);
    });

    it('stops watchPosition on page leave and ignores stale callbacks', async () => {
        const { initLocationTracking } = await loadLocation();
        const controller = createMapController();
        const { page, geo, fetch, win } = setup({ maps: [controller] });

        initLocationTracking(page.doc, {
            geolocation: geo.geolocation,
            fetch,
        });

        win.dispatchEvent({ type: 'pagehide' });

        expect(geo.geolocation.clearWatch).toHaveBeenCalledWith(7);
        expect(win.listeners.get('pagehide')).toHaveLength(0);
        expect(win.listeners.get('beforeunload')).toHaveLength(0);

        geo.emitPosition(55, 37);
        expect(fetch).not.toHaveBeenCalled();
        expect(controller.addMarker).not.toHaveBeenCalled();
    });

    it('paints a restored position and applies it when the map initializes later', async () => {
        const storage = new MemoryStorage();
        storage.setItem('taxi.geo.last', JSON.stringify({
            latitude: 59.93,
            longitude: 30.33,
            accuracy: null,
            updatedAt: '2026-05-01T10:11:12.000Z',
        }));
        const win = new FakeWindow();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', win);
        const controller = createMapController();
        const page = createDocument({ token: 'csrf-token', maps: [] });
        const geo = createGeolocation();
        const fetch = vi.fn().mockResolvedValue(response(200, {}));
        const { LOCATION_MARKER_ID, initLocationTracking } = await loadLocation();

        initLocationTracking(page.doc, {
            geolocation: geo.geolocation,
            fetch,
        });

        page.mapElements.push({ __taxiMapController: controller });
        win.dispatchEvent({ type: 'taxi:map:initialized' });

        expect(controller.getMarker(LOCATION_MARKER_ID).coords).toEqual([59.93, 30.33]);
    });

    it('continues watchPosition and throttled PUT after moving from driver home to the active order page', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-05-01T10:00:00.000Z'));
        const { LOCATION_MARKER_ID, initLocationTracking } = await loadLocation();
        const homeController = createMapController();
        const home = setup({ maps: [homeController] });
        const fetchMock = vi.fn().mockResolvedValue(response(200, {}));

        initLocationTracking(home.page.doc, {
            geolocation: home.geo.geolocation,
            fetch: fetchMock,
        });

        home.geo.emitPosition(55.7, 37.6);
        await vi.advanceTimersByTimeAsync(0);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0][1].body).toBe(
            JSON.stringify({ latitude: 55.7, longitude: 37.6 }),
        );
        expect(homeController.getMarker(LOCATION_MARKER_ID).coords).toEqual([55.7, 37.6]);

        home.win.dispatchEvent({ type: 'pagehide' });
        expect(home.geo.geolocation.clearWatch).toHaveBeenCalledWith(7);

        const activeController = createMapController();
        const active = setup({ maps: [activeController] });

        initLocationTracking(active.page.doc, {
            geolocation: active.geo.geolocation,
            fetch: fetchMock,
        });

        expect(active.geo.geolocation.watchPosition).toHaveBeenCalledTimes(1);

        active.geo.emitPosition(55.71, 37.61);
        await vi.advanceTimersByTimeAsync(0);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(fetchMock.mock.calls[1][1].body).toBe(
            JSON.stringify({ latitude: 55.71, longitude: 37.61 }),
        );
        expect(activeController.getMarker(LOCATION_MARKER_ID).coords).toEqual([55.71, 37.61]);

        active.geo.emitPosition(55.72, 37.62);
        await vi.advanceTimersByTimeAsync(4000);
        expect(fetchMock).toHaveBeenCalledTimes(2);

        active.geo.emitPosition(55.73, 37.63);
        await vi.advanceTimersByTimeAsync(1000);

        expect(fetchMock).toHaveBeenCalledTimes(3);
        expect(fetchMock.mock.calls[2][1].body).toBe(
            JSON.stringify({ latitude: 55.73, longitude: 37.63 }),
        );
        expect(activeController.getMarker(LOCATION_MARKER_ID).coords).toEqual([55.73, 37.63]);

        active.win.dispatchEvent({ type: 'pagehide' });
    });

    it('keeps throttled PUT updates and watchPosition running after moving from /client to /client/orders/active and restores the marker from sessionStorage', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-05-01T10:00:00.000Z'));
        const storage = new MemoryStorage();
        const homeWindow = new FakeWindow();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', homeWindow);

        const { LOCATION_MARKER_ID, initLocationTracking } = await loadLocation();
        const homeController = createMapController();
        const homePage = createDocument({ token: 'csrf-token', maps: [homeController] });
        const homeGeo = createGeolocation();
        const homeFetch = vi.fn().mockResolvedValue(response(200, {}));

        initLocationTracking(homePage.doc, {
            geolocation: homeGeo.geolocation,
            fetch: homeFetch,
        });

        homeGeo.emitPosition(55.7, 37.6);
        await vi.advanceTimersByTimeAsync(0);
        expect(homeFetch).toHaveBeenCalledTimes(1);
        expect(homeController.getMarker(LOCATION_MARKER_ID).coords).toEqual([55.7, 37.6]);
        expect(JSON.parse(storage.getItem('taxi.geo.last'))).toMatchObject({
            latitude: 55.7,
            longitude: 37.6,
        });

        homeWindow.dispatchEvent({ type: 'pagehide' });
        expect(homeGeo.geolocation.clearWatch).toHaveBeenCalledWith(7);

        vi.resetModules();
        const activeModule = await import('./location.js');
        const activeWindow = new FakeWindow();
        vi.stubGlobal('window', activeWindow);
        const activeController = createMapController();
        const activePage = createDocument({ token: 'csrf-token', maps: [activeController] });
        const activeGeo = createGeolocation();
        const activeFetch = vi.fn().mockResolvedValue(response(200, {}));

        expect(activeModule.initLocationTracking(activePage.doc, {
            geolocation: activeGeo.geolocation,
            fetch: activeFetch,
        })).toBe(7);
        expect(activeGeo.geolocation.watchPosition).toHaveBeenCalledTimes(1);
        expect(activeController.getMarker(LOCATION_MARKER_ID).coords).toEqual([55.7, 37.6]);

        activeGeo.emitPosition(55.71, 37.61);
        await vi.advanceTimersByTimeAsync(0);
        expect(activeFetch).toHaveBeenCalledTimes(1);
        expect(activeFetch.mock.calls[0][1].body).toBe(
            JSON.stringify({ latitude: 55.71, longitude: 37.61 }),
        );
        expect(activeController.getMarker(LOCATION_MARKER_ID).coords).toEqual([55.71, 37.61]);

        activeGeo.emitPosition(55.72, 37.62);
        await vi.advanceTimersByTimeAsync(4000);
        expect(activeFetch).toHaveBeenCalledTimes(1);

        activeGeo.emitPosition(55.73, 37.63);
        await vi.advanceTimersByTimeAsync(1000);
        expect(activeFetch).toHaveBeenCalledTimes(2);
        expect(activeFetch.mock.calls[1][1].body).toBe(
            JSON.stringify({ latitude: 55.73, longitude: 37.63 }),
        );
        expect(activeController.getMarker(LOCATION_MARKER_ID).coords).toEqual([55.73, 37.63]);

        activeWindow.dispatchEvent({ type: 'pagehide' });
    });

    it('creates an error element when the page does not provide one', async () => {
        const { GEOLOCATION_DENIED_MESSAGE, initLocationTracking } = await loadLocation();
        const controller = createMapController();
        const { page, geo, fetch } = setup({ maps: [controller], errorElement: false });

        initLocationTracking(page.doc, {
            geolocation: geo.geolocation,
            fetch,
        });

        geo.emitError({ code: 1 });
        const created = page.track.children.find((child) => child.getAttribute('data-location-error') !== null);

        expect(created).toBeDefined();
        expect(created.textContent).toBe(GEOLOCATION_DENIED_MESSAGE);
        expect(created.hidden).toBe(false);
    });

    describe('location tracking error states', () => {
        function setupErrorStates({ maps = [createMapController()], errorElement = true } = {}) {
            const storage = new MemoryStorage();
            const win = new FakeWindow();
            vi.stubGlobal('sessionStorage', storage);
            vi.stubGlobal('window', win);
            const page = createDocument({ token: 'csrf-token', errorElement, maps });
            const geo = createGeolocation();
            const fetch = vi.fn().mockResolvedValue(response(200, {}));
            return { page, geo, fetch, win, storage };
        }

        it('shows denied message (Russian), keeps map usable, and applies fallback position from sessionStorage', async () => {
            const { initLocationTracking, GEOLOCATION_DENIED_MESSAGE, LOCATION_MARKER_ID } = await loadLocation();
            const controller = createMapController();
            const { page, geo, fetch, win, storage } = setupErrorStates({ maps: [controller] });

            // Set up cached position first, then init tracking
            storage.setItem('taxi.geo.last', JSON.stringify({ latitude: 55.7558, longitude: 37.6173, accuracy: 100, updatedAt: new Date().toISOString() }));
            initLocationTracking(page.doc, {
                geolocation: geo.geolocation,
                fetch,
            });

            // Simulate permission denied
            geo.emitError({ code: 1, message: 'Permission denied' });

            expect(page.error.hidden).toBe(false);
            expect(page.error.textContent).toBe(GEOLOCATION_DENIED_MESSAGE);
            expect(page.error.getAttribute('role')).toBe('alert');
            expect(page.mapElements[0].__taxiMapController).toBe(controller);

            // Fallback should apply last valid position from sessionStorage
            expect(controller.getMarker(LOCATION_MARKER_ID).coords).toEqual([55.7558, 37.6173]);
            expect(controller.centerMap).toHaveBeenCalledWith([55.7558, 37.6173]);

            // After a valid position arrives, error should hide
            geo.emitPosition(55, 37);
            expect(page.error.hidden).toBe(true);
            expect(page.error.textContent).toBe('');
            expect(controller.getMarker(LOCATION_MARKER_ID).coords).toEqual([55, 37]);

            await flushPromises();
        });

        it('shows unavailable message (Russian) when geolocation is missing and keeps the map working', async () => {
            const { initLocationTracking, GEOLOCATION_UNAVAILABLE_MESSAGE } = await loadLocation();
            const controller = createMapController();
            const { page, fetch, win } = setupErrorStates({ maps: [controller] });

            expect(initLocationTracking(page.doc, { geolocation: null, fetch })).toBeNull();
            expect(initLocationTracking(page.doc, {
                geolocation: { watchPosition: 'not-a-function' },
                fetch,
            })).toBeNull();

            expect(page.error.hidden).toBe(false);
            expect(page.error.textContent).toBe(GEOLOCATION_UNAVAILABLE_MESSAGE);
            expect(page.mapElements[0].__taxiMapController).toBe(controller);
            expect(fetch).not.toHaveBeenCalled();
            expect(win.listeners.get('pagehide') || []).toHaveLength(0);
        });

        it('shows timeout message (Russian) and re-applies the stored fallback position', async () => {
            const {
                GEOLOCATION_ERROR_MESSAGE,
                GEOLOCATION_YOUR_LOCATION_MESSAGE,
                LOCATION_MARKER_ID,
                initLocationTracking,
            } = await loadLocation();
            const controller = createMapController();
            const { page, geo, fetch, storage } = setupErrorStates({ maps: [controller] });

            storage.setItem('taxi.geo.last', JSON.stringify({
                latitude: 56.1234,
                longitude: 37.5678,
                accuracy: 50,
                updatedAt: new Date().toISOString(),
            }));

            initLocationTracking(page.doc, {
                geolocation: geo.geolocation,
                fetch,
            });

            // init applies the restored marker; reset mocks so only the error fallback can pass.
            expect(controller.getMarker(LOCATION_MARKER_ID).coords).toEqual([56.1234, 37.5678]);
            controller.resetTracking();

            geo.emitError({ code: 3, message: 'Timeout' });

            expect(page.error.hidden).toBe(false);
            expect(page.error.textContent).toBe(GEOLOCATION_ERROR_MESSAGE);
            expect(page.error.getAttribute('role')).toBe('alert');
            expect(controller.addMarker).toHaveBeenCalledTimes(1);
            expect(controller.addMarker).toHaveBeenCalledWith(LOCATION_MARKER_ID, {
                coords: [56.1234, 37.5678],
                properties: { hintContent: GEOLOCATION_YOUR_LOCATION_MESSAGE },
                options: { preset: 'islands#blueCircleDotIcon' },
            });
            expect(controller.getMarker(LOCATION_MARKER_ID).properties.hintContent).toBe('Вы здесь');
            expect(controller.centerMap).toHaveBeenCalledTimes(1);
            expect(controller.centerMap).toHaveBeenCalledWith([56.1234, 37.5678]);
        });

        it('applies fresh position after cached fallback when permission is granted', async () => {
            const {
                GEOLOCATION_YOUR_LOCATION_MESSAGE,
                LOCATION_MARKER_ID,
                initLocationTracking,
            } = await loadLocation();
            const controller = createMapController();
            const { page, geo, fetch, storage } = setupErrorStates({ maps: [controller] });

            storage.setItem('taxi.geo.last', JSON.stringify({
                latitude: 59.93,
                longitude: 30.33,
                accuracy: null,
                updatedAt: '2026-05-01T10:11:12.000Z',
            }));

            initLocationTracking(page.doc, {
                geolocation: geo.geolocation,
                fetch,
            });

            expect(controller.getMarker(LOCATION_MARKER_ID).coords).toEqual([59.93, 30.33]);
            expect(controller.getMarker(LOCATION_MARKER_ID).properties.hintContent)
                .toBe(GEOLOCATION_YOUR_LOCATION_MESSAGE);
            expect(controller.centerMap).toHaveBeenLastCalledWith([59.93, 30.33]);

            // Then grant permission with a fresh position.
            geo.emitPosition(55.5, 37.5);

            expect(controller.getMarker(LOCATION_MARKER_ID).coords).toEqual([55.5, 37.5]);
            expect(controller.addMarker).toHaveBeenCalledTimes(1);
            expect(controller.updateMarker).toHaveBeenCalledWith(LOCATION_MARKER_ID, {
                coords: [55.5, 37.5],
            });
            expect(controller.centerMap).toHaveBeenLastCalledWith([55.5, 37.5]);
            expect(page.error.hidden).toBe(true);

            await flushPromises();
        });

        it('re-centers map on every position update (not just once)', async () => {
            vi.useFakeTimers();
            vi.setSystemTime(new Date('2026-05-01T10:00:00.000Z'));
            const { LOCATION_MARKER_ID, initLocationTracking } = await loadLocation();
            const controller = createMapController();
            const { page, geo, fetch } = setupErrorStates({ maps: [controller] });

            initLocationTracking(page.doc, {
                geolocation: geo.geolocation,
                fetch,
            });

            // First position
            geo.emitPosition(55.7, 37.6);
            expect(controller.centerMap).toHaveBeenCalledWith([55.7, 37.6]);

            // Second position - should re-center
            geo.emitPosition(55.8, 37.7);
            expect(controller.centerMap).toHaveBeenCalledWith([55.8, 37.7]);

            // Third position
            geo.emitPosition(55.9, 37.8);
            expect(controller.centerMap).toHaveBeenCalledWith([55.9, 37.8]);

            vi.useRealTimers();
        });

        it('handles prompt state - initial geolocation request without prior decision', async () => {
            const { initLocationTracking } = await loadLocation();
            const controller = createMapController();
            const { page, geo, fetch, win } = setupErrorStates({ maps: [controller] });

            initLocationTracking(page.doc, {
                geolocation: geo.geolocation,
                fetch,
            });

            // In the prompt state, no error should be shown yet and no position should be set
            expect(page.error.hidden).toBe(true);
            // watchPosition should have been called but no position emitted yet
            expect(geo.geolocation.watchPosition).toHaveBeenCalled();

            // Emit an error as if user denied (simulating the browser prompt never being resolved)
            geo.emitError({ code: 1 });
            expect(page.error.hidden).toBe(false);
            expect(page.error.textContent).toBe('Доступ к геолокации запрещен. Включите доступ к определению местоположения, чтобы показать вашу позицию.');

            await flushPromises();
        });

        it('re-requests geolocation after permission change (simulated reload)', async () => {
            const { initLocationTracking } = await loadLocation();
            const controller = createMapController();
            const { page, geo, fetch, win, storage } = setupErrorStates({ maps: [controller] });

            initLocationTracking(page.doc, {
                geolocation: geo.geolocation,
                fetch,
            });

            // Simulate denied first
            storage.setItem('taxi.geo.last', null); // clear cache
            geo.emitError({ code: 1 });
            expect(page.error.hidden).toBe(false);

            // After "permission change" (simulated by re-init), should be able to get new position
            // Re-setup the fetch mock and re-initialize tracking with the same geolocation mock
            const fetch2 = vi.fn().mockResolvedValue(response(200, {}));
            initLocationTracking(page.doc, {
                geolocation: geo.geolocation,
                fetch: fetch2,
            });

            // Emit new position after re-init
            geo.emitPosition(56.0, 38.0);
            expect(fetch2).toHaveBeenCalledWith(
                '/api/location',
                expect.objectContaining({
                    method: 'PUT',
                    headers: expect.objectContaining({
                        'Content-Type': 'application/json',
                        'X-CSRF-TOKEN': 'csrf-token',
                    }),
                    body: JSON.stringify({ latitude: 56.0, longitude: 38.0 }),
                    credentials: 'same-origin',
                }),
            );
            expect(controller.getMarker('user-location').coords).toEqual([56.0, 38.0]);

            await flushPromises();
        });
    });
});

describe('location tracking fallback scenarios', () => {
    function setupFallback({ maps = [createMapController()], errorElement = true } = {}) {
        const storage = new MemoryStorage();
        const win = new FakeWindow();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', win);
        const page = createDocument({ token: 'csrf-token', errorElement, maps });
        const geo = createGeolocation();
        const fetch = vi.fn().mockResolvedValue(response(200, {}));
        return { page, geo, fetch, win, storage };
    }

    it('shows error with no cached fallback position - marker not added, centerMap not called', async () => {
        const { initLocationTracking, GEOLOCATION_DENIED_MESSAGE, LOCATION_MARKER_ID } = await loadLocation();
        const controller = createMapController();
        const { page, geo, fetch, win, storage } = setupFallback({ maps: [controller] });

        // Do NOT set any cached position - taxi.geo.last is empty
        // Init tracking and then simulate permission denied
        initLocationTracking(page.doc, {
            geolocation: geo.geolocation,
            fetch,
        });

        geo.emitError({ code: 1, message: 'Permission denied' });

        // No fallback should be applied since there's no cached position
        expect(page.error.hidden).toBe(false);
        expect(page.error.textContent).toBe(GEOLOCATION_DENIED_MESSAGE);
        expect(controller.getMarker(LOCATION_MARKER_ID)).toBeNull();
        expect(controller.addMarker).not.toHaveBeenCalled();
        // centerMap should not be called when there's no position to apply
        expect(controller.centerMap).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();

        await flushPromises();
    });

    it('applies fallback from cache written by an emitted position before emitError', async () => {
        const {
            GEOLOCATION_YOUR_LOCATION_MESSAGE,
            LOCATION_MARKER_ID,
            initLocationTracking,
        } = await loadLocation();
        const storage = new MemoryStorage();
        const win = new FakeWindow();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', win);
        const page = createDocument({ token: 'csrf-token' });
        const geo = createGeolocation();
        const fetch = vi.fn().mockResolvedValue(response(200, {}));
        const controller = createMapController();
        page.mapElements.push({ __taxiMapController: controller });

        initLocationTracking(page.doc, {
            geolocation: geo.geolocation,
            fetch,
        });

        // Emit a fresh position first - geo.js caches it via processGeolocationPosition.
        geo.emitPosition(55.7558, 37.6173);
        await flushPromises();

        expect(JSON.parse(storage.getItem('taxi.geo.last'))).toEqual({
            latitude: 55.7558,
            longitude: 37.6173,
            accuracy: 10,
            updatedAt: expect.any(String),
        });
        expect(controller.addMarker).toHaveBeenCalledTimes(1);
        expect(controller.centerMap).toHaveBeenCalledWith([55.7558, 37.6173]);

        // Remove the marker from the map so only the error fallback can restore it.
        controller.resetTracking();

        geo.emitError({ code: 1 });

        // Fallback applied from the real emitPosition cache, including marker hint.
        expect(controller.addMarker).toHaveBeenCalledTimes(1);
        expect(controller.addMarker).toHaveBeenCalledWith(LOCATION_MARKER_ID, {
            coords: [55.7558, 37.6173],
            properties: { hintContent: GEOLOCATION_YOUR_LOCATION_MESSAGE },
            options: { preset: 'islands#blueCircleDotIcon' },
        });
        const marker = controller.getMarker(LOCATION_MARKER_ID);
        expect(marker.coords).toEqual([55.7558, 37.6173]);
        expect(marker.properties.hintContent).toBe('Вы здесь');
        expect(controller.centerMap).toHaveBeenCalledTimes(1);
        expect(controller.centerMap).toHaveBeenCalledWith([55.7558, 37.6173]);
        expect(fetch).toHaveBeenCalledTimes(1);

        await flushPromises();
    });

    it('addMarker and centerMap are called correctly in denied/timeout fallback scenarios without duplicate markers', async () => {
        const {
            GEOLOCATION_DENIED_MESSAGE,
            GEOLOCATION_ERROR_MESSAGE,
            GEOLOCATION_YOUR_LOCATION_MESSAGE,
            LOCATION_MARKER_ID,
            initLocationTracking,
        } = await loadLocation();
        const controller = createMapController();
        const { page, geo, fetch, storage } = setupFallback({ maps: [controller] });

        initLocationTracking(page.doc, {
            geolocation: geo.geolocation,
            fetch,
        });

        geo.emitError({ code: 1 }); // denied

        expect(page.error.hidden).toBe(false);
        expect(page.error.textContent).toBe(GEOLOCATION_DENIED_MESSAGE);
        expect(storage.getItem('taxi.geo.last')).toBeNull();
        expect(controller.getMarker(LOCATION_MARKER_ID)).toBeNull();
        expect(controller.addMarker).not.toHaveBeenCalled();
        expect(controller.centerMap).not.toHaveBeenCalled();

        // Generate the cache through a real position event instead of writing storage manually.
        geo.emitPosition(50.0, 30.0);
        await flushPromises();

        expect(JSON.parse(storage.getItem('taxi.geo.last'))).toMatchObject({
            latitude: 50.0,
            longitude: 30.0,
        });
        expect(controller.addMarker).toHaveBeenCalledTimes(1);
        expect(controller.addMarker).toHaveBeenCalledWith(LOCATION_MARKER_ID, {
            coords: [50.0, 30.0],
            properties: { hintContent: GEOLOCATION_YOUR_LOCATION_MESSAGE },
            options: { preset: 'islands#blueCircleDotIcon' },
        });
        expect(controller.centerMap).toHaveBeenCalledWith([50.0, 30.0]);

        controller.centerMap.mockClear();
        controller.updateMarker.mockClear();

        geo.emitError({ code: 3 }); // timeout

        expect(page.error.hidden).toBe(false);
        expect(page.error.textContent).toBe(GEOLOCATION_ERROR_MESSAGE);
        expect(controller.updateMarker).toHaveBeenCalledWith(LOCATION_MARKER_ID, {
            coords: [50.0, 30.0],
        });
        expect(controller.addMarker).toHaveBeenCalledTimes(1);
        expect(controller.centerMap).toHaveBeenCalledWith([50.0, 30.0]);
        expect(controller.getMarker(LOCATION_MARKER_ID).properties.hintContent)
            .toBe(GEOLOCATION_YOUR_LOCATION_MESSAGE);

        await flushPromises();
    });

    it('re-init stops old watch, cleans listeners and timers, ignores stale callbacks and starts a new watch', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-05-01T10:00:00.000Z'));
        const {
            GEOLOCATION_YOUR_LOCATION_MESSAGE,
            LOCATION_MARKER_ID,
            initLocationTracking,
        } = await loadLocation();
        const controller = createMapController();
        const { page, geo, win } = setupFallback({ maps: [controller] });
        const fetch1 = vi.fn().mockResolvedValue(response(200, {}));
        const fetch2 = vi.fn().mockResolvedValue(response(200, {}));

        const watchId1 = initLocationTracking(page.doc, {
            geolocation: geo.geolocation,
            fetch: fetch1,
        });

        expect(watchId1).toBe(7);
        expect(geo.latestWatchId).toBe(7);

        geo.emitPosition(55.7, 37.6);
        await vi.advanceTimersByTimeAsync(1000);
        expect(fetch1).toHaveBeenCalledTimes(1);
        expect(controller.getMarker(LOCATION_MARKER_ID).coords).toEqual([55.7, 37.6]);

        // Queue a throttled second update with a timer on the first init.
        geo.emitPosition(55.8, 37.8);
        expect(fetch1).toHaveBeenCalledTimes(1);
        expect(controller.getMarker(LOCATION_MARKER_ID).coords).toEqual([55.8, 37.8]);
        const oldPageHide = [...(win.listeners.get('pagehide') || [])];
        const oldBeforeUnload = [...(win.listeners.get('beforeunload') || [])];

        // Re-initialize on the same document and geolocation provider.
        const watchId2 = initLocationTracking(page.doc, {
            geolocation: geo.geolocation,
            fetch: fetch2,
        });

        expect(watchId2).toBe(8);
        expect(geo.geolocation.watchPosition).toHaveBeenCalledTimes(2);
        expect(geo.geolocation.clearWatch).toHaveBeenCalledWith(7);
        const newPageHide = win.listeners.get('pagehide') || [];
        const newBeforeUnload = win.listeners.get('beforeunload') || [];
        expect(newPageHide).toHaveLength(oldPageHide.length);
        expect(newBeforeUnload).toHaveLength(oldBeforeUnload.length);
        expect(new Set(newPageHide).size).toBe(newPageHide.length);
        expect(new Set(newBeforeUnload).size).toBe(newBeforeUnload.length);
        oldPageHide.forEach((listener) => expect(newPageHide).not.toContain(listener));
        oldBeforeUnload.forEach((listener) => expect(newBeforeUnload).not.toContain(listener));

        // The old timer must not send a delayed PUT after re-init.
        await vi.advanceTimersByTimeAsync(10000);
        expect(fetch1).toHaveBeenCalledTimes(1);
        expect(fetch2).not.toHaveBeenCalled();

        // Stale callbacks from the old watch must not update the marker or send PUT/errors.
        geo.emitPosition(10, 20, 10, 7);
        geo.emitError({ code: 1 }, 7);
        expect(fetch1).toHaveBeenCalledTimes(1);
        expect(fetch2).not.toHaveBeenCalled();
        expect(controller.getMarker(LOCATION_MARKER_ID).coords).toEqual([55.8, 37.8]);
        expect(page.error.hidden).toBe(true);

        // The new watch works, updates the single marker, and sends its own PUT.
        geo.emitPosition(56.0, 38.0);
        await vi.advanceTimersByTimeAsync(0);

        expect(fetch2).toHaveBeenCalledTimes(1);
        expect(fetch2).toHaveBeenCalledWith('/api/location', {
            method: 'PUT',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
                'X-CSRF-TOKEN': 'csrf-token',
            },
            body: JSON.stringify({ latitude: 56.0, longitude: 38.0 }),
            credentials: 'same-origin',
        });
        expect(fetch1).toHaveBeenCalledTimes(1);
        expect(controller.addMarker).toHaveBeenCalledTimes(1);
        expect(controller.updateMarker).toHaveBeenCalledWith(LOCATION_MARKER_ID, {
            coords: [56.0, 38.0],
        });
        const marker = controller.getMarker(LOCATION_MARKER_ID);
        expect(marker.coords).toEqual([56.0, 38.0]);
        expect(marker.properties.hintContent).toBe(GEOLOCATION_YOUR_LOCATION_MESSAGE);

        // Lifecycle cleanup still clears the new watch and listeners.
        win.dispatchEvent({ type: 'pagehide' });
        expect(geo.geolocation.clearWatch).toHaveBeenCalledWith(8);
        expect(win.listeners.get('pagehide')).toHaveLength(0);
        expect(win.listeners.get('beforeunload')).toHaveLength(0);

        geo.emitPosition(57.0, 39.0);
        await vi.advanceTimersByTimeAsync(0);
        expect(fetch2).toHaveBeenCalledTimes(1);
        expect(controller.getMarker(LOCATION_MARKER_ID).coords).toEqual([56.0, 38.0]);
    });
});

describe('location defensive branches', () => {
    it('handles sparse responses, fetchImpl and global fetch fallbacks', async () => {
        const { getLocationCsrfToken, locationRequestHeaders, updateLocation } = await loadLocation();

        expect(getLocationCsrfToken({
            querySelector: () => ({ getAttribute: () => null }),
        })).toBe('');
        expect(locationRequestHeaders(null)).toEqual({
            Accept: 'application/json',
            'Content-Type': 'application/json',
        });

        const jsonOnly = await updateLocation(1, 2, {
            fetch: vi.fn().mockResolvedValue({ json: async () => ({ saved: true }) }),
        });
        expect(jsonOnly).toEqual({ ok: false, status: 0, data: { saved: true } });

        const statusOnly = await updateLocation(1, 2, {
            fetchImpl: vi.fn().mockResolvedValue({ status: 204, ok: true }),
        });
        expect(statusOnly).toEqual({ ok: true, status: 204, data: null });

        const globalFetch = vi.fn().mockResolvedValue({ status: 200 });
        vi.stubGlobal('fetch', globalFetch);
        await updateLocation(3, 4, { csrfToken: 'global-token' });

        expect(globalFetch).toHaveBeenCalledWith('/api/location', expect.objectContaining({
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
                'X-CSRF-TOKEN': 'global-token',
            },
        }));
    });

    it('finds nested error elements and falls back to ownerDocument creation', async () => {
        const { initLocationTracking, GEOLOCATION_DENIED_MESSAGE } = await loadLocation();
        const nestedError = createElement('p');
        nestedError.hidden = true;
        const track = {
            querySelector: (selector) => (selector === '[data-location-error]' ? nestedError : null),
            appendChild() {},
        };
        const win = new FakeWindow();
        const root = {
            querySelector: () => null,
            querySelectorAll(selector) {
                if (selector === '[data-location-error]') {
                    return [];
                }
                return [track];
            },
            createElement,
        };
        const geo = createGeolocation();

        const watchId = initLocationTracking(root, {
            geolocation: geo.geolocation,
            window: win,
            fetch: vi.fn().mockResolvedValue(response(200, {})),
        });
        expect(watchId).toBe(7);

        geo.emitError({ code: 1 });
        expect(nestedError.textContent).toBe(GEOLOCATION_DENIED_MESSAGE);
        expect(nestedError.hidden).toBe(false);
        win.dispatchEvent({ type: 'pagehide' });

        const created = createElement('p');
        const ownerDocument = {
            createElement: () => created,
        };
        const rootWithoutError = {
            ownerDocument,
            querySelector(selector) {
                if (selector === '[data-location-error]') {
                    throw new Error('blocked selector');
                }
                return null;
            },
            querySelectorAll(selector) {
                if (selector === '[data-location-error]' || selector === '[data-taxi-map]') {
                    throw new Error('blocked query');
                }
                return [{ tagName: 'div' }];
            },
        };
        const geo2 = createGeolocation();
        const watch2 = initLocationTracking(rootWithoutError, {
            geolocation: geo2.geolocation,
            window: new FakeWindow(),
            fetch: vi.fn().mockResolvedValue(response(200, {})),
        });
        expect(watch2).toBe(7);
        geo2.emitError({ code: 2 });
        expect(created.textContent).toBe('Не удалось определить ваше текущее местоположение.');
        expect(created.hidden).toBe(false);
    });

    it('applies cached positions across map controller variants without throwing', async () => {
        const { initLocationTracking, LOCATION_MARKER_ID } = await loadLocation();
        const storage = new MemoryStorage();
        const win = new FakeWindow();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', win);

        const getMarkerController = {
            marker: null,
            centerMap: vi.fn(),
            getMarker(id) {
                return this.marker && id === LOCATION_MARKER_ID ? this.marker : null;
            },
            addMarker: vi.fn(function (id) {
                this.marker = { id };
                return id;
            }),
            updateMarker: vi.fn(),
        };
        const updateOnlyController = {
            updateMarker: vi.fn(),
        };
        const nullAddController = {
            addMarker: vi.fn(() => null),
        };
        const throwingController = {
            addMarker: vi.fn(() => {
                throw new Error('map failure');
            }),
        };
        const rootController = {
            addMarker: vi.fn((id) => id),
            centerMap: vi.fn(),
        };
        const mapElementController = {
            updateMarker: vi.fn(),
        };
        const root = {
            __taxiMapController: rootController,
            querySelector: (selector) => (selector === '[data-location-error]' ? createElement('p') : null),
            querySelectorAll(selector) {
                if (selector === '[data-location-track]') {
                    return [{ tagName: 'div' }];
                }
                if (selector === '[data-taxi-map]') {
                    return [
                        { __taxiMapController: mapElementController },
                        { __taxiMapController: getMarkerController },
                        {},
                    ];
                }
                return [];
            },
            createElement,
        };
        const geo = createGeolocation();
        const fetch = vi.fn().mockResolvedValue(response(200, {}));

        initLocationTracking(root, {
            geolocation: geo.geolocation,
            window: win,
            fetch,
            mapController: getMarkerController,
            controller: updateOnlyController,
            map: null,
            mapControllers: [getMarkerController, null],
            maps: [nullAddController, throwingController],
        });

        geo.emitPosition(44, 33);
        await flushPromises();

        expect(getMarkerController.addMarker).toHaveBeenCalledTimes(1);
        expect(getMarkerController.centerMap).toHaveBeenCalledWith([44, 33]);
        expect(updateOnlyController.updateMarker).toHaveBeenCalledWith(LOCATION_MARKER_ID, { coords: [44, 33] });
        expect(mapElementController.updateMarker).toHaveBeenCalledWith(LOCATION_MARKER_ID, { coords: [44, 33] });
        expect(rootController.addMarker).toHaveBeenCalledWith(
            LOCATION_MARKER_ID,
            expect.objectContaining({ coords: [44, 33] }),
        );
        expect(nullAddController.addMarker).toHaveBeenCalledTimes(1);
        expect(throwingController.addMarker).toHaveBeenCalledTimes(1);

        geo.emitPosition(45, 34);
        await flushPromises();
        expect(getMarkerController.updateMarker).toHaveBeenCalledWith(LOCATION_MARKER_ID, { coords: [45, 34] });
        expect(nullAddController.addMarker).toHaveBeenCalledTimes(2);
        expect(throwingController.addMarker).toHaveBeenCalledTimes(2);

        rootController.addMarker.mockClear();
        win.dispatchEvent({ type: 'taxi:map:initialized' });
        expect(rootController.addMarker).toHaveBeenCalledWith(
            LOCATION_MARKER_ID,
            expect.objectContaining({ coords: [45, 34] }),
        );
        win.dispatchEvent({ type: 'pagehide' });
    });

    it('reports custom or default errors when watchPosition throws', async () => {
        const {
            initLocationTracking,
            GEOLOCATION_ERROR_MESSAGE,
            GEOLOCATION_UNAVAILABLE_MESSAGE,
        } = await loadLocation();
        const storage = new MemoryStorage();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', new FakeWindow());

        const errorElement = createElement('p');
        const track = createElement('div');
        track.querySelector = () => errorElement;
        const root = {
            querySelector: () => null,
            querySelectorAll: (selector) => (selector === '[data-location-track]' ? [track] : []),
            createElement,
        };
        const throwing = {
            watchPosition: vi.fn(() => {
                throw new Error('denied by platform');
            }),
            clearWatch: vi.fn(),
        };

        const custom = initLocationTracking(root, {
            geolocation: throwing,
            geolocationErrorMessage: 'Особое сообщение',
            window: new FakeWindow(),
            fetch: vi.fn(),
        });
        expect(custom).toBeNull();
        expect(errorElement.textContent).toBe('Особое сообщение');

        const fallback = initLocationTracking(root, {
            geolocation: throwing,
            window: new FakeWindow(),
            fetch: vi.fn(),
        });
        expect(fallback).toBeNull();
        expect(errorElement.textContent).toBe(GEOLOCATION_ERROR_MESSAGE);

        const unavailable = initLocationTracking(root, {
            geolocation: null,
            window: new FakeWindow(),
            fetch: vi.fn(),
        });
        expect(unavailable).toBeNull();
        expect(errorElement.textContent).toBe(GEOLOCATION_UNAVAILABLE_MESSAGE);
    });
});
