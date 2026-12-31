import { afterEach, describe, expect, it, vi } from 'vitest';

class MemoryStorage {
    constructor(initial = {}) {
        this.store = new Map(Object.entries(initial));
    }

    getItem(key) {
        return this.store.has(key) ? this.store.get(key) : null;
    }

    setItem(key, value) {
        this.store.set(String(key), String(value));
    }

    removeItem(key) {
        this.store.delete(key);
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

function createGeolocation() {
    let successCallback = null;
    let errorCallback = null;
    let optionsPassed = null;
    const geolocation = {
        watchPosition: vi.fn((success, error, options) => {
            successCallback = success;
            errorCallback = error;
            optionsPassed = options;

            return 42;
        }),
        clearWatch: vi.fn(),
    };

    return {
        geolocation,
        emitPosition(position) {
            successCallback?.(position);
        },
        emitError(error) {
            errorCallback?.(error);
        },
        get options() {
            return optionsPassed;
        },
    };
}

async function loadGeo() {
    vi.resetModules();

    return import('./geo.js');
}

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('shared geolocation contract', () => {
    it('returns null before a valid position and ignores invalid coordinates and errors', async () => {
        const storage = new MemoryStorage();
        const win = new FakeWindow();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', win);
        const { geolocation, emitPosition, emitError } = createGeolocation();
        const geo = await loadGeo();
        const listener = vi.fn();
        geo.subscribePosition(listener);

        expect(geo.getLastPosition()).toBeNull();

        expect(geo.startGeolocationWatch({ geolocation })).toBe(42);

        for (const coords of [
            { latitude: Number.NaN, longitude: 37 },
            { latitude: '55', longitude: 37 },
            { latitude: 91, longitude: 37 },
            { latitude: 55, longitude: -181 },
            { latitude: null, longitude: 37 },
        ]) {
            emitPosition({ coords });
        }

        emitError({ code: 1, message: 'denied' });

        expect(geo.getLastPosition()).toBeNull();
        expect(listener).not.toHaveBeenCalled();
        expect(win.events.filter((event) => event.type === 'taxi:geo:position')).toHaveLength(0);
        expect(storage.getItem('taxi.geo.last')).toBeNull();
    });

    it('updates getter, storage, subscribers and the window event for a valid position', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-05-01T10:11:12.000Z'));
        const storage = new MemoryStorage();
        const win = new FakeWindow();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', win);
        const helper = createGeolocation();
        const { geolocation, emitPosition } = helper;
        const geo = await loadGeo();
        const received = [];
        const unsubscribe = geo.subscribePosition((position) => received.push(position));

        const watchId = geo.startGeolocationWatch({ geolocation });

        expect(watchId).toBe(42);
        expect(helper.options).toEqual({
            enableHighAccuracy: true,
            maximumAge: 30000,
            timeout: 30000,
        });

        emitPosition({ coords: { latitude: 55.7558, longitude: 37.6173, accuracy: 12.5 } });

        const expected = {
            latitude: 55.7558,
            longitude: 37.6173,
            accuracy: 12.5,
            updatedAt: '2026-05-01T10:11:12.000Z',
        };

        expect(geo.getLastPosition()).toEqual(expected);
        expect(received).toEqual([expected]);
        expect(JSON.parse(storage.getItem('taxi.geo.last'))).toEqual(expected);

        const event = win.events.find((entry) => entry.type === 'taxi:geo:position');
        expect(event).toBeDefined();
        expect(event.detail).toEqual(expected);

        unsubscribe();
        emitPosition({ coords: { latitude: 56, longitude: 38 } });
        expect(received).toHaveLength(1);
        expect(geo.getLastPosition()).toMatchObject({
            latitude: 56,
            longitude: 38,
            accuracy: null,
        });
    });

    it('processes manual positions through the shared pipeline and rejects stale watch positions', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-05-01T10:12:00.000Z'));
        const storage = new MemoryStorage();
        const win = new FakeWindow();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', win);
        const { geolocation, emitPosition } = createGeolocation();
        const geo = await loadGeo();
        const received = [];
        geo.subscribePosition((position) => received.push(position));

        geo.startGeolocationWatch({ geolocation });

        const fresh = geo.processGeolocationPosition({
            coords: { latitude: 55.75, longitude: 37.61, accuracy: 8 },
            timestamp: Date.parse('2026-05-01T10:11:30.000Z'),
        });

        expect(fresh).toMatchObject({
            latitude: 55.75,
            longitude: 37.61,
            accuracy: 8,
        });
        expect(received).toHaveLength(1);
        expect(JSON.parse(storage.getItem('taxi.geo.last'))).toEqual(fresh);

        emitPosition({
            coords: { latitude: 55.1, longitude: 37.1, accuracy: 50 },
            timestamp: Date.parse('2026-05-01T10:11:00.000Z'),
        });

        expect(received).toHaveLength(1);
        expect(geo.getLastPosition()).toEqual(fresh);
        expect(JSON.parse(storage.getItem('taxi.geo.last'))).toEqual(fresh);

        emitPosition({
            coords: { latitude: 55.8, longitude: 37.7, accuracy: 4 },
            timestamp: Date.parse('2026-05-01T10:11:45.000Z'),
        });

        expect(received).toHaveLength(2);
        expect(geo.getLastPosition()).toMatchObject({
            latitude: 55.8,
            longitude: 37.7,
            accuracy: 4,
        });
    });

    it('keeps the last valid position when invalid coordinates or geolocation errors follow', async () => {
        const storage = new MemoryStorage();
        const win = new FakeWindow();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', win);
        const { geolocation, emitPosition, emitError } = createGeolocation();
        const geo = await loadGeo();
        const listener = vi.fn();
        geo.subscribePosition(listener);

        geo.startGeolocationWatch({ geolocation });
        emitPosition({ coords: { latitude: 55.7558, longitude: 37.6173, accuracy: 5 } });

        const saved = geo.getLastPosition();

        emitPosition({ coords: { latitude: 120, longitude: 37.6173 } });
        emitError({ code: 2, message: 'unavailable' });

        expect(geo.getLastPosition()).toEqual(saved);
        expect(listener).toHaveBeenCalledTimes(1);
        expect(JSON.parse(storage.getItem('taxi.geo.last'))).toEqual(saved);
        expect(win.events.filter((event) => event.type === 'taxi:geo:position')).toHaveLength(1);
    });

    it('starts only one watcher on repeated calls and stops it on pagehide and beforeunload', async () => {
        const storage = new MemoryStorage();
        const win = new FakeWindow();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', win);
        const { geolocation } = createGeolocation();
        const geo = await loadGeo();

        expect(geo.startGeolocationWatch({ geolocation })).toBe(42);
        expect(geo.startGeolocationWatch({ geolocation })).toBe(42);
        expect(geolocation.watchPosition).toHaveBeenCalledTimes(1);

        const pageHideListeners = win.listeners.get('pagehide') || [];
        const beforeUnloadListeners = win.listeners.get('beforeunload') || [];
        expect(pageHideListeners).toHaveLength(1);
        expect(beforeUnloadListeners).toHaveLength(1);

        win.dispatchEvent({ type: 'pagehide' });

        expect(geolocation.clearWatch).toHaveBeenCalledWith(42);
        expect(win.listeners.get('pagehide')).toHaveLength(0);
        expect(win.listeners.get('beforeunload')).toHaveLength(0);

        expect(geo.startGeolocationWatch({ geolocation })).toBe(42);
        expect(geolocation.watchPosition).toHaveBeenCalledTimes(2);

        win.dispatchEvent({ type: 'beforeunload' });
        expect(geolocation.clearWatch).toHaveBeenCalledTimes(2);
    });

    it('restores the last position from sessionStorage after a module reload', async () => {
        const stored = {
            latitude: 59.9343,
            longitude: 30.3351,
            accuracy: null,
            updatedAt: '2026-05-01T10:11:12.000Z',
        };
        const storage = new MemoryStorage({ 'taxi.geo.last': JSON.stringify(stored) });
        const win = new FakeWindow();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', win);

        const first = await loadGeo();
        expect(first.getLastPosition()).toEqual(stored);

        const fresh = createGeolocation();
        first.startGeolocationWatch({ geolocation: fresh.geolocation });
        fresh.emitPosition({ coords: { latitude: 10, longitude: 20, accuracy: 5 } });
        first.stopGeolocationWatch();

        const reloaded = await loadGeo();
        expect(reloaded.getLastPosition()).toEqual({
            latitude: 10,
            longitude: 20,
            accuracy: 5,
            updatedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
        });
    });

    it('continues in memory when sessionStorage is unavailable or throws', async () => {
        const win = new FakeWindow();
        vi.stubGlobal('window', win);
        vi.stubGlobal('sessionStorage', {
            getItem: () => {
                throw new Error('blocked');
            },
            setItem: () => {
                throw new Error('blocked');
            },
        });
        const { geolocation, emitPosition } = createGeolocation();
        const geo = await loadGeo();

        expect(geo.getLastPosition()).toBeNull();
        geo.startGeolocationWatch({ geolocation });
        emitPosition({ coords: { latitude: 1, longitude: 2, accuracy: null } });

        expect(geo.getLastPosition()).toMatchObject({
            latitude: 1,
            longitude: 2,
            accuracy: null,
        });

        delete globalThis.sessionStorage;
        const noStorageGeo = await loadGeo();
        expect(noStorageGeo.getLastPosition()).toBeNull();
    });
});
