import { afterEach, describe, expect, it, vi } from 'vitest';

import { FakeWindow, MemoryStorage, createGeolocation, loadGeo as loadGeoModule } from './geo.test-helpers.js';

let geo = null;

async function loadGeo() {
    geo = await loadGeoModule();

    return geo;
}

afterEach(() => {
    geo?.stopGeolocationWatch();
    geo = null;
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('geolocation interaction tests', () => {
    it('processes a real granted watch position into state, storage, subscribers and event', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-06-01T12:00:00.000Z'));
        const storage = new MemoryStorage();
        const win = new FakeWindow();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', win);
        const module = await loadGeo();
        const positions = [];
        const errors = [];
        module.subscribePosition((position) => positions.push(position));
        module.subscribeGeolocationError((error) => errors.push(error));
        const { geolocation, emitPosition } = createGeolocation();

        expect(module.startGeolocationWatch({ geolocation })).toBe(42);
        emitPosition({
            coords: { latitude: 59.9343, longitude: 30.3351, accuracy: 7 },
            timestamp: Date.now(),
        });

        const expected = {
            latitude: 59.9343,
            longitude: 30.3351,
            accuracy: 7,
            updatedAt: '2026-06-01T12:00:00.000Z',
        };

        expect(module.getLastPosition()).toEqual(expected);
        expect(positions).toEqual([expected]);
        expect(errors).toEqual([]);
        expect(JSON.parse(storage.getItem('taxi.geo.last'))).toEqual(expected);
        const positionEvent = win.events.find((event) => event.type === 'taxi:geo:position');
        expect(positionEvent?.detail).toEqual(expected);
        expect(win.events.some((event) => event.type === 'taxi:geo:error')).toBe(false);
    });

    it('emits distinct denied error events without fabricating a position', async () => {
        const storage = new MemoryStorage();
        const win = new FakeWindow();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', win);
        const module = await loadGeo();
        const positions = [];
        const errors = [];
        module.subscribePosition((position) => positions.push(position));
        module.subscribeGeolocationError((error) => errors.push(error));
        const { geolocation, emitError } = createGeolocation();

        module.startGeolocationWatch({ geolocation });
        emitError({ code: 1, message: 'denied' });

        expect(errors).toEqual([{ code: 1, message: 'denied' }]);
        expect(positions).toEqual([]);
        expect(module.getLastPosition()).toBeNull();
        expect(storage.getItem('taxi.geo.last')).toBeNull();
        const errorEvent = win.events.find((event) => event.type === 'taxi:geo:error');
        expect(errorEvent?.detail).toEqual({ code: 1, message: 'denied' });
    });

    it('emits unavailable error code 2 while preserving the last valid position', async () => {
        const storage = new MemoryStorage();
        const win = new FakeWindow();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', win);
        const module = await loadGeo();
        const errors = [];
        module.subscribeGeolocationError((error) => errors.push(error));
        const { geolocation, emitPosition, emitError } = createGeolocation();

        module.startGeolocationWatch({ geolocation });
        emitPosition({
            coords: { latitude: 55.75, longitude: 37.61, accuracy: 5 },
            timestamp: 1000,
        });
        emitError({ code: 2, message: 'unavailable' });

        expect(errors).toEqual([{ code: 2, message: 'unavailable' }]);
        expect(module.getLastPosition()).toMatchObject({
            latitude: 55.75,
            longitude: 37.61,
            accuracy: 5,
        });
        expect(JSON.parse(storage.getItem('taxi.geo.last'))).toMatchObject({
            latitude: 55.75,
            longitude: 37.61,
        });
        expect(
            win.events.filter((event) => event.type === 'taxi:geo:error').map((event) => event.detail.code),
        ).toEqual([2]);
    });

    it('emits timeout error code 3 distinctly from unavailable', async () => {
        const storage = new MemoryStorage();
        const win = new FakeWindow();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', win);
        const module = await loadGeo();
        const errors = [];
        module.subscribeGeolocationError((error) => errors.push(error));
        const { geolocation, emitError } = createGeolocation();

        module.startGeolocationWatch({ geolocation });
        emitError({ code: 3, message: 'timeout' });

        expect(errors).toEqual([{ code: 3, message: 'timeout' }]);
        expect(module.getLastPosition()).toBeNull();
        const errorEvent = win.events.find((event) => event.type === 'taxi:geo:error');
        expect(errorEvent?.detail).toEqual({ code: 3, message: 'timeout' });
        expect(errorEvent?.detail.code).not.toBe(2);
    });

    it('stopGeolocationWatch clears the active watcher and ignores later callbacks', async () => {
        const storage = new MemoryStorage();
        const win = new FakeWindow();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', win);
        const module = await loadGeo();
        const positions = [];
        const errors = [];
        module.subscribePosition((position) => positions.push(position));
        module.subscribeGeolocationError((error) => errors.push(error));
        const { geolocation, emitPosition, emitError } = createGeolocation();
        const watchId = module.startGeolocationWatch({ geolocation });

        emitPosition({
            coords: { latitude: 55.751244, longitude: 37.618423, accuracy: 10 },
            timestamp: 1000,
        });
        expect(module.stopGeolocationWatch()).toBe(true);
        expect(geolocation.clearWatch).toHaveBeenCalledWith(watchId);

        emitPosition({
            coords: { latitude: 56, longitude: 38, accuracy: 10 },
            timestamp: 2000,
        });
        emitError({ code: 1, message: 'denied after stop' });

        expect(positions).toHaveLength(1);
        expect(errors).toEqual([]);
        expect(module.getLastPosition()).toMatchObject({
            latitude: 55.751244,
            longitude: 37.618423,
        });
        expect(module.stopGeolocationWatch()).toBe(false);
    });
});
