import { vi } from 'vitest';

export class MemoryStorage {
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

export class FakeWindow {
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

export function createGeolocation() {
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

export async function loadGeo() {
    vi.resetModules();

    return import('./geo.js');
}
