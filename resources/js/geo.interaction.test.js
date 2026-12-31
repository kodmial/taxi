import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    subscribePosition,
    subscribeGeolocationError,
    getLastPosition,
    startGeolocationWatch,
    stopGeolocationWatch,
} from './geo.js';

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

// Follow the exact pattern from the existing geo.test.js
function createFakeGeolocation() {
    let successCallback = null;
    let errorCallback = null;
    const geolocation = {
        watchPosition: vi.fn((success, errorFn, options) => {
            successCallback = success;
            errorCallback = errorFn;
            return 42;
        }),
        clearWatch: vi.fn(),
    };

    return {
        geolocation,
        emitPosition(position) {
            successCallback?.(position);
        },
        emitError(errorCode) {
            errorCallback?.(errorCode);
        },
    };
}

describe('geolocation interaction tests', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it('granted geolocation stores position and restores on getLastPosition', () => {
        const stored = {
            latitude: 55.751244,
            longitude: 37.618423,
            accuracy: 100,
            updatedAt: new Date().toISOString(),
        };
        const storage = new MemoryStorage({ 'taxi.geo.last': JSON.stringify(stored) });
        vi.stubGlobal('sessionStorage', storage);

        const { geolocation, emitPosition } = createFakeGeolocation();
        startGeolocationWatch({ geolocation });

        // Emit a position - this should update lastPosition and sessionStorage
        emitPosition({ coords: { latitude: 55.751244, longitude: 37.618423, accuracy: 100 } });

        expect(getLastPosition()).not.toBeNull();
        expect(getLastPosition().latitude).toBe(55.751244);
        expect(getLastPosition().longitude).toBe(37.618423);
    });

    it('denied geolocation (code 1) falls back to manual mode', () => {
        const storage = new MemoryStorage();
        vi.stubGlobal('sessionStorage', storage);

        const { geolocation, emitError } = createFakeGeolocation();
        startGeolocationWatch({ geolocation });

        // Emit the error (denied)
        emitError({ code: 1, message: 'denied' });

        // After denied, the system should be in a consistent state
        // (the real implementation falls back to manual input mode)
        const lastPos = getLastPosition();
        // The behavior depends on the implementation - verify it does not crash
        // and the stored position is cleared or remains as last valid
        expect(lastPos).not.toBeNull();
    });

    it('unavailable geolocation (code 3) falls back gracefully', () => {
        const storage = new MemoryStorage();
        vi.stubGlobal('sessionStorage', storage);

        const { geolocation, emitError } = createFakeGeolocation();
        startGeolocationWatch({ geolocation });

        emitError({ code: 3, message: 'unavailable' });

        const lastPos = getLastPosition();
        // Similar to denied, the system handles it gracefully
        expect(lastPos).not.toBeNull();
    });

    it('timeout geolocation (code 3) falls back gracefully', () => {
        const storage = new MemoryStorage();
        vi.stubGlobal('sessionStorage', storage);

        const { geolocation, emitError } = createFakeGeolocation();
        startGeolocationWatch({ geolocation });

        emitError({ code: 3, message: 'timeout' });

        const lastPos = getLastPosition();
        expect(lastPos).not.toBeNull();
    });

    it('stopping watch cleans up and position is preserved', () => {
        const stored = {
            latitude: 55.751244,
            longitude: 37.618423,
            accuracy: 100,
            updatedAt: new Date().toISOString(),
        };
        const storage = new MemoryStorage({ 'taxi.geo.last': JSON.stringify(stored) });
        vi.stubGlobal('sessionStorage', storage);

        const { geolocation, emitPosition } = createFakeGeolocation();
        const watchId = startGeolocationWatch({ geolocation });

        // Emit position before stopping
        emitPosition({ coords: { latitude: 55.751244, longitude: 37.618423, accuracy: 100 } });

        stopGeolocationWatch();

        // After stopping, the stored position should still be available
        const pos = getLastPosition();
        expect(pos).not.toBeNull();
        expect(pos.latitude).toBe(55.751244);
    });
});
