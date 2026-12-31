import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    MAP_CONFIGURATION_ERROR_MESSAGE,
    MAP_INITIALIZATION_ERROR_MESSAGE,
    MAP_LOAD_ERROR_MESSAGE,
    YANDEX_MAPS_SCRIPT_ID,
    addMarker,
    buildYandexMapsScriptUrl,
    centerMap,
    createMapController,
    createYandexMap,
    escapeHtmlValue,
    initMapElements,
    loadYandexMaps,
    normalizeCenter,
    removeMarker,
    resolveYandexMapsKey,
    sanitizeMarkerProperties,
    showMapConfigurationError,
    updateMarker,
    initLocationButton,
    requestCurrentLocation,
    GEO_STORAGE_KEY,
    LOCATION_MARKER_ID,
} from './yandex-maps.js';
import { subscribePosition } from './geo.js';

function matchesCompoundSelector(element, selector) {
    if (!element || typeof element.getAttribute !== 'function') {
        return false;
    }

    const pattern = /([a-zA-Z][a-zA-Z0-9-]*)|#([a-zA-Z0-9_-]+)|\.([a-zA-Z0-9_-]+)|\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g;
    let cursor = 0;
    let matched = false;
    let match;

    while ((match = pattern.exec(selector)) !== null) {
        if (match.index !== cursor) {
            return false;
        }

        cursor = pattern.lastIndex;
        matched = true;

        const [, tag, id, className, attribute, value] = match;

        if (tag && element.tagName.toLowerCase() !== tag.toLowerCase()) {
            return false;
        }

        if (id && element.getAttribute('id') !== id) {
            return false;
        }

        if (
            className &&
            !(element.getAttribute('class') || '')
                .split(/\s+/)
                .filter(Boolean)
                .includes(className)
        ) {
            return false;
        }

        if (attribute) {
            if (!element.hasAttribute(attribute)) {
                return false;
            }

            if (value !== undefined && element.getAttribute(attribute) !== value) {
                return false;
            }
        }
    }

    return matched && cursor === selector.length;
}

function matchesSelector(element, selector) {
    const segments = selector.trim().split(/\s+/);

    if (segments.length === 0 || segments[0] === '') {
        return false;
    }

    if (!matchesCompoundSelector(element, segments[segments.length - 1])) {
        return false;
    }

    let ancestor = element.parent;

    for (let index = segments.length - 2; index >= 0; index -= 1) {
        while (ancestor && !matchesCompoundSelector(ancestor, segments[index])) {
            ancestor = ancestor.parent;
        }

        if (!ancestor) {
            return false;
        }

        ancestor = ancestor.parent;
    }

    return true;
}

class FakeElement {
    constructor(document, tagName) {
        this.ownerDocument = document;
        this.tagName = tagName.toUpperCase();
        this.attributes = new Map();
        this.children = [];
        this.parent = null;
        this.listeners = new Map();
        this.textContent = '';
        this.dataset = {};
        this.focused = false;
    }

    get parentElement() {
        return this.parent;
    }

    get id() {
        return this.getAttribute('id') || '';
    }

    set id(value) {
        this.setAttribute('id', value);
    }

    get src() {
        return this.getAttribute('src') || '';
    }

    set src(value) {
        this.setAttribute('src', value);
    }

    get className() {
        return this.getAttribute('class') || '';
    }

    set className(value) {
        this.setAttribute('class', value);
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
    }

    removeAttribute(name) {
        this.attributes.delete(name);
    }

    getAttribute(name) {
        return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    hasAttribute(name) {
        return this.attributes.has(name);
    }

    closest(selector) {
        let current = this;

        while (current) {
            if (matchesSelector(current, selector)) {
                return current;
            }

            current = current.parent;
        }

        return null;
    }

    appendChild(child) {
        child.parent = this;
        child.ownerDocument = this.ownerDocument;
        this.children.push(child);

        return child;
    }

    removeChild(child) {
        this.children = this.children.filter((item) => item !== child);
        child.parent = null;

        return child;
    }

    replaceChildren(...nodes) {
        this.children.forEach((child) => {
            child.parent = null;
        });
        this.children = [];
        nodes.forEach((node) => this.appendChild(node));
    }

    querySelectorAll(selector) {
        const results = [];

        for (const child of this.children) {
            if (matchesSelector(child, selector)) {
                results.push(child);
            }

            results.push(...child.querySelectorAll(selector));
        }

        return results;
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }

    addEventListener(type, listener) {
        const listeners = this.listeners.get(type) || [];
        listeners.push(listener);
        this.listeners.set(type, listeners);
    }

    removeEventListener(type, listener) {
        const listeners = this.listeners.get(type) || [];
        this.listeners.set(
            type,
            listeners.filter((item) => item !== listener),
        );
    }

    dispatch(type, event = {}) {
        event.type = type;
        event.target = this;
        const listeners = [...(this.listeners.get(type) || [])];
        listeners.forEach((listener) => listener(event));
    }

    focus() {
        this.focused = true;
    }
}

class FakeDocument {
    constructor() {
        this.documentElement = new FakeElement(this, 'html');
        this.head = new FakeElement(this, 'head');
        this.body = new FakeElement(this, 'body');
        this.documentElement.appendChild(this.head);
        this.documentElement.appendChild(this.body);
    }

    createElement(tagName) {
        return new FakeElement(this, tagName);
    }

    querySelectorAll(selector) {
        return this.documentElement.querySelectorAll(selector);
    }

    querySelector(selector) {
        if (matchesSelector(this.documentElement, selector)) {
            return this.documentElement;
        }

        return this.documentElement.querySelector(selector);
    }

    getElementById(id) {
        return this.querySelector(`#${id}`);
    }
}

function createFakeYmaps(options = {}) {
    const maps = [];

    class FakeGeometry {
        constructor(coords) {
            this.coords = coords;
        }

        setCoordinates(coords) {
            this.coords = coords;
        }

        getCoordinates() {
            return this.coords;
        }
    }

    class FakeProperties {
        constructor(properties) {
            this.data = { ...properties };
        }

        set(name, value) {
            this.data[name] = value;
        }

        setAll(properties) {
            this.data = { ...properties };
        }
    }

    class FakeOptions {
        constructor(markerOptions) {
            this.data = { ...markerOptions };
        }

        set(name, value) {
            this.data[name] = value;
        }
    }

    class FakeGeoObjects {
        constructor() {
            this.items = [];
        }

        add(item) {
            this.items.push(item);
        }

        remove(item) {
            this.items = this.items.filter((entry) => entry !== item);
        }
    }

    class FakeMap {
        constructor(container, mapOptions) {
            this.container = container;
            this.options = mapOptions;
            this.geoObjects = new FakeGeoObjects();
            this.centerCalls = [];
            this.destroyed = false;
            maps.push(this);
        }

        setCenter(coords, zoom) {
            this.centerCalls.push(zoom === undefined ? [coords] : [coords, zoom]);
            this.center = coords;
            if (zoom !== undefined) {
                this.zoom = zoom;
            }
        }

        destroy() {
            this.destroyed = true;
        }
    }

    class FakePlacemark {
        constructor(coords, properties, markerOptions) {
            this.coords = coords;
            this.geometry = new FakeGeometry(coords);
            this.properties = new FakeProperties(properties);
            this.options = new FakeOptions(markerOptions);
        }
    }

    const ymaps = {
        Map: FakeMap,
        Placemark: FakePlacemark,
        ready: (callback) => {
            callback();

            return Promise.resolve();
        },
        ...options,
    };

    return { ymaps, maps, FakeMap, FakePlacemark };
}

function installBrowser() {
    const doc = new FakeDocument();
    const win = {};
    globalThis.document = doc;
    globalThis.window = win;

    return { doc, win };
}

describe('Yandex Maps loader', () => {
    let doc;
    let win;

    beforeEach(() => {
        vi.stubEnv('VITE_YANDEX_MAPS_API_KEY', '');
        ({ doc, win } = installBrowser());
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        delete globalThis.document;
        delete globalThis.window;
    });

    it('resolves keys from explicit options, environment, meta tags and globals', () => {
        expect(resolveYandexMapsKey('  explicit-key  ')).toBe('explicit-key');
        expect(resolveYandexMapsKey({ key: ' key ' })).toBe('key');
        expect(resolveYandexMapsKey({ apiKey: 'api-key' })).toBe('api-key');
        expect(resolveYandexMapsKey({ yandexMapsKey: 'maps-key' })).toBe('maps-key');

        vi.stubEnv('VITE_YANDEX_MAPS_API_KEY', ' env-key ');
        expect(resolveYandexMapsKey({})).toBe('env-key');

        vi.stubEnv('VITE_YANDEX_MAPS_API_KEY', '');
        const meta = doc.createElement('meta');
        meta.setAttribute('name', 'yandex-maps-api-key');
        meta.setAttribute('content', 'meta-key');
        doc.head.appendChild(meta);

        expect(resolveYandexMapsKey({})).toBe('meta-key');

        meta.setAttribute('content', '');
        win.__YANDEX_MAPS_API_KEY__ = 'window-key';
        expect(resolveYandexMapsKey({})).toBe('window-key');

        delete win.__YANDEX_MAPS_API_KEY__;
        win.YANDEX_MAPS_API_KEY = 'legacy-window-key';
        expect(resolveYandexMapsKey({})).toBe('legacy-window-key');

        delete win.YANDEX_MAPS_API_KEY;
        expect(resolveYandexMapsKey({})).toBe('');
    });

    it('normalizes valid centers and falls back for invalid input', () => {
        expect(normalizeCenter([10, 20])).toEqual([10, 20]);
        expect(normalizeCenter('[30, 40]')).toEqual([30, 40]);
        expect(normalizeCenter({ lat: '50', lng: '60' })).toEqual([50, 60]);
        expect(normalizeCenter({ latitude: 1, longitude: 2 })).toEqual([1, 2]);
        expect(normalizeCenter('not json')).toEqual([55.751244, 37.618423]);
        expect(normalizeCenter([], [1, 2])).toEqual([1, 2]);
        expect(normalizeCenter('')).toEqual([55.751244, 37.618423]);
    });

    it('builds an encoded Yandex Maps API url without hardcoding a key', () => {
        expect(buildYandexMapsScriptUrl('key /+=', 'en_US')).toBe(
            'https://api-maps.yandex.ru/2.1/?apikey=key%20%2F%2B%3D&lang=en_US',
        );
        expect(buildYandexMapsScriptUrl('abc')).toContain('lang=ru_RU');
    });

    it('shows a configuration error without throwing when the key is missing', async () => {
        const container = doc.createElement('div');
        doc.body.appendChild(container);

        const result = await loadYandexMaps({
            key: '',
            container,
            document: doc,
            window: win,
        });

        expect(result).toBeNull();
        expect(doc.querySelectorAll('script')).toHaveLength(0);

        const error = container.querySelector('[data-map-error="configuration"]');
        expect(error).not.toBeNull();
        expect(error.getAttribute('role')).toBe('alert');
        expect(error.textContent).toBe(MAP_CONFIGURATION_ERROR_MESSAGE);

        await loadYandexMaps({
            key: '',
            container,
            document: doc,
            window: win,
            errorMessage: 'Custom configuration message.',
        });

        expect(container.querySelectorAll('[data-map-error="configuration"]')).toHaveLength(1);
        expect(container.querySelector('[data-map-error="configuration"]').textContent).toBe(
            'Custom configuration message.',
        );
        expect(() => showMapConfigurationError(null)).not.toThrow();
    });

    it('shows a configuration error when no key is configured for a selector container', async () => {
        const container = doc.createElement('div');
        container.id = 'map-target';
        doc.body.appendChild(container);

        const result = await loadYandexMaps({
            key: '',
            container: '#map-target',
            document: doc,
            window: win,
        });

        expect(result).toBeNull();
        expect(container.querySelector('[data-map-error="configuration"]')).not.toBeNull();
    });

    it('injects the script once and shares the pending load between repeated calls', async () => {
        const container = doc.createElement('div');
        doc.body.appendChild(container);
        const fake = createFakeYmaps();

        const first = loadYandexMaps({
            key: 'client key/+=',
            container,
            document: doc,
            window: win,
        });

        const scriptsAfterFirst = doc.querySelectorAll('script');
        expect(scriptsAfterFirst).toHaveLength(1);

        const script = scriptsAfterFirst[0];
        expect(script.id).toBe(YANDEX_MAPS_SCRIPT_ID);
        expect(script.getAttribute('data-yandex-maps-api')).toBe('true');
        expect(script.getAttribute('data-yandex-maps-status')).toBe('loading');
        expect(script.src).toBe(
            'https://api-maps.yandex.ru/2.1/?apikey=client%20key%2F%2B%3D&lang=ru_RU',
        );
        expect(script.async).toBe(true);

        const second = loadYandexMaps({
            key: 'client key/+=',
            container,
            document: doc,
            window: win,
            lang: 'en_US',
        });

        expect(doc.querySelectorAll('script')).toHaveLength(1);

        win.ymaps = fake.ymaps;
        script.dispatch('load');

        await expect(first).resolves.toBe(fake.ymaps);
        await expect(second).resolves.toBe(fake.ymaps);
        expect(script.getAttribute('data-yandex-maps-status')).toBe('loaded');

        await expect(
            loadYandexMaps({
                key: 'client key/+=',
                container,
                document: doc,
                window: win,
            }),
        ).resolves.toBe(fake.ymaps);
        expect(doc.querySelectorAll('script')).toHaveLength(1);
    });

    it('reuses an existing script element and reports load failures without throwing', async () => {
        const container = doc.createElement('div');
        doc.body.appendChild(container);
        const script = doc.createElement('script');
        script.setAttribute('data-yandex-maps-api', 'true');
        doc.head.appendChild(script);

        const pending = loadYandexMaps({
            key: 'key',
            container,
            document: doc,
            window: win,
        });

        expect(doc.querySelectorAll('script')).toHaveLength(1);
        script.dispatch('error');

        await expect(pending).resolves.toBeNull();
        expect(script.getAttribute('data-yandex-maps-status')).toBe('error');
        const error = container.querySelector('[data-map-error="load"]');
        expect(error).not.toBeNull();
        expect(error.textContent).toBe(MAP_LOAD_ERROR_MESSAGE);

        await expect(
            loadYandexMaps({ key: 'key', container, document: doc, window: win }),
        ).resolves.toBeNull();
        expect(doc.querySelectorAll('script')).toHaveLength(1);

        script.setAttribute('data-yandex-maps-status', 'loaded');
        await expect(
            loadYandexMaps({ key: 'key', container, document: doc, window: win }),
        ).resolves.toBeNull();
        expect(container.querySelector('[data-map-error="load"]')).not.toBeNull();

        script.setAttribute('data-yandex-maps-status', 'loading');
        const missingGlobal = loadYandexMaps({
            key: 'key',
            container,
            document: doc,
            window: win,
        });
        delete win.ymaps;
        script.dispatch('load');
        await expect(missingGlobal).resolves.toBeNull();
    });

    it('handles missing documents, parents and script event support gracefully', async () => {
        await expect(
            loadYandexMaps({ key: 'key', document: null, window: null }),
        ).resolves.toBeNull();

        const fake = createFakeYmaps();
        delete win.ymaps;

        const detachedDoc = {
            createElement: () => ({ setAttribute() {} }),
            querySelector: () => null,
            getElementById: () => null,
        };

        await expect(
            loadYandexMaps({ key: 'key', document: detachedDoc, window: win }),
        ).resolves.toBeNull();

        const noCreateDoc = {
            querySelector: () => null,
            getElementById: () => null,
        };
        await expect(
            loadYandexMaps({ key: 'key', document: noCreateDoc, window: win }),
        ).resolves.toBeNull();

        delete win.ymaps;
        const scriptWithoutEvents = {
            getAttribute: () => 'loading',
            setAttribute() {},
        };
        const simpleDoc = {
            getElementById: () => scriptWithoutEvents,
            querySelector: () => null,
        };
        win.ymaps = fake.ymaps;

        await expect(
            loadYandexMaps({ key: 'key', document: simpleDoc, window: win }),
        ).resolves.toBe(fake.ymaps);
    });
});

describe('Yandex Maps controller', () => {
    let doc;
    let win;

    beforeEach(() => {
        vi.stubEnv('VITE_YANDEX_MAPS_API_KEY', '');
        ({ doc, win } = installBrowser());
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        delete globalThis.document;
        delete globalThis.window;
    });

    async function createConfiguredMap(extra = {}) {
        const container = doc.createElement('div');
        doc.body.appendChild(container);
        const fake = createFakeYmaps(extra.ymaps);
        const controller = await createYandexMap({
            container,
            key: 'map-key',
            ymaps: fake.ymaps,
            document: doc,
            window: win,
            ...extra.options,
        });

        return { container, fake, controller };
    }

    it('creates a map with defaults and exposes marker and center APIs', async () => {
        const { container, fake, controller } = await createConfiguredMap({
            options: {
                center: [59.9343, 30.3351],
                zoom: 11,
                controls: ['zoomControl'],
                markers: [
                    {
                        id: 'driver',
                        coords: [59.9343, 30.3351],
                        properties: { hintContent: 'Driver' },
                        preset: 'islands#blueIcon',
                    },
                    ['pickup', { coords: { lat: 59.94, lng: 30.34 }, balloonContent: 'Pickup' }],
                    { coords: [59.95, 30.35], iconContent: 'Auto' },
                    ['ignored-array'],
                ],
            },
        });

        expect(controller).not.toBeNull();
        expect(fake.maps).toHaveLength(1);
        const map = fake.maps[0];
        expect(map.container).toBe(container);
        expect(map.options).toEqual({
            center: [59.9343, 30.3351],
            zoom: 11,
            controls: ['zoomControl'],
        });
        expect(controller.getMap()).toBe(map);
        expect(controller.hasMarker('driver')).toBe(true);
        expect(controller.hasMarker('pickup')).toBe(true);
        expect(controller.getMarkers()).toHaveLength(3);
        expect(controller.getMarker('driver').placemark.properties.data).toEqual({
            hintContent: 'Driver',
        });
        expect(controller.getMarker('driver').placemark.options.data).toEqual({
            preset: 'islands#blueIcon',
        });
        expect(controller.getMarker('pickup').placemark.properties.data).toEqual({
            balloonContent: 'Pickup',
        });
        expect(map.geoObjects.items).toHaveLength(3);

        const addedId = controller.addMarker({
            coords: [10, 20],
            hintContent: 'New marker',
            options: { preset: 'islands#redIcon' },
        });
        expect(addedId).toMatch(/^marker-\d+$/);
        expect(controller.hasMarker(addedId)).toBe(true);
        expect(controller.getMarker(addedId).placemark.properties.data.hintContent).toBe('New marker');

        expect(
            controller.addMarker('custom', {
                coords: [30, 40],
                properties: { hintContent: 'Custom' },
            }),
        ).toBe('custom');
        expect(map.geoObjects.items).toHaveLength(5);

        expect(controller.addMarker('custom', { coords: [31, 41] })).toBe('custom');
        expect(controller.getMarker('custom').coords).toEqual([31, 41]);
        expect(map.geoObjects.items).toHaveLength(5);

        expect(controller.updateMarker('custom', {
            coords: [32, 42],
            properties: { hintContent: 'Updated' },
            options: { preset: 'islands#greenIcon' },
        })).toBe(true);
        expect(controller.getMarker('custom').placemark.geometry.coords).toEqual([32, 42]);
        expect(controller.getMarker('custom').placemark.properties.data.hintContent).toBe('Updated');
        expect(controller.getMarker('custom').placemark.options.data.preset).toBe(
            'islands#greenIcon',
        );

        expect(controller.updateMarker('missing', { coords: [1, 2] })).toBe(false);
        expect(controller.updateMarker('custom', null)).toBe(false);
        expect(controller.updateMarker('custom', { coords: null })).toBe(false);
        expect(controller.updateMarker('custom', { lat: 1, lng: 2 })).toBe(true);
        expect(controller.getMarker('custom').coords).toEqual([1, 2]);

        expect(controller.removeMarker('custom')).toBe(true);
        expect(controller.hasMarker('custom')).toBe(false);
        expect(controller.removeMarker('custom')).toBe(false);
        expect(map.geoObjects.items).toHaveLength(4);

        expect(controller.centerMap([40, 50], 15)).toBe(true);
        expect(map.centerCalls.at(-1)).toEqual([[40, 50], 15]);
        expect(controller.setCenter({ lat: 41, lng: 51 })).toBe(true);
        expect(map.centerCalls.at(-1)).toEqual([[41, 51]]);
        expect(controller.centerMap('bad')).toBe(false);
        expect(controller.centerMap([1, 2], 'bad')).toBe(true);
        expect(map.centerCalls.at(-1)).toEqual([[1, 2]]);

        expect(controller.destroy()).toBe(true);
        expect(map.destroyed).toBe(true);
        expect(controller.getMarkers()).toHaveLength(0);
    });

    it('validates marker input and handles missing or failing Yandex primitives', async () => {
        const { controller, fake } = await createConfiguredMap();

        expect(controller.addMarker({ id: 'no-coords', coords: null })).toBeNull();
        expect(controller.addMarker('no coords')).toBeNull();

        const originalPlacemark = fake.ymaps.Placemark;
        fake.ymaps.Placemark = undefined;
        expect(controller.addMarker('unavailable', { coords: [1, 2] })).toBeNull();

        fake.ymaps.Placemark = class ThrowingPlacemark {
            constructor() {
                throw new Error('boom');
            }
        };
        expect(controller.addMarker('throwing', { coords: [1, 2] })).toBeNull();

        fake.ymaps.Placemark = originalPlacemark;
        expect(controller.addMarker('valid', { coords: [1, 2], properties: {} })).toBe('valid');

        const marker = controller.getMarker('valid');
        marker.placemark.geometry = null;
        fake.ymaps.Placemark = undefined;
        expect(controller.updateMarker('valid', { coords: [3, 4] })).toBe(false);

        fake.ymaps.Placemark = class Replacement {
            constructor(coords, properties, markerOptions) {
                this.coords = coords;
                this.properties = { ...properties };
                this.options = { ...markerOptions };
            }
        };
        expect(controller.updateMarker('valid', { coords: [3, 4], properties: { hintContent: 'R' } })).toBe(true);
        const replacement = controller.getMarker('valid').placemark;
        expect(replacement.coords).toEqual([3, 4]);
        expect(replacement.properties.hintContent).toBe('R');

        fake.ymaps.Placemark = class ThrowingReplacement {
            constructor() {
                throw new Error('replacement failed');
            }
        };
        controller.getMarker('valid').placemark.geometry = null;
        expect(controller.updateMarker('valid', { coords: [5, 6] })).toBe(false);

        const setAll = vi.fn();
        controller.getMarker('valid').placemark.properties = { setAll };
        expect(controller.updateMarker('valid', { properties: { iconContent: 'I' } })).toBe(true);
        expect(setAll).toHaveBeenCalled();

        controller.getMarker('valid').placemark.properties = {};
        controller.getMarker('valid').placemark.options = {};
        expect(
            controller.updateMarker('valid', {
                properties: { hintContent: 'Plain' },
                options: { preset: 'plain' },
            }),
        ).toBe(true);

        const fakeMap = {
            geoObjects: {
                add() {
                    throw new Error('add failed');
                },
            },
        };
        fake.ymaps.Placemark = originalPlacemark;
        const failingAdd = createMapController(fakeMap, fake.ymaps);
        expect(failingAdd.addMarker('x', { coords: [1, 2] })).toBeNull();

        const failingRemove = createMapController(
            {
                geoObjects: {
                    add() {},
                    remove() {
                        throw new Error('remove failed');
                    },
                },
            },
            fake.ymaps,
        );
        failingRemove.addMarker('x', { coords: [1, 2] });
        expect(failingRemove.removeMarker('x')).toBe(false);

        const noPlacemarkController = createMapController({}, {});
        expect(noPlacemarkController.addMarker({ coords: [1, 2] })).toBeNull();
        expect(noPlacemarkController.centerMap([1, 2])).toBe(false);
        expect(noPlacemarkController.destroy()).toBe(false);
    });

    it('centers maps through panTo and handles thrown center calls', () => {
        const panCalls = [];
        const panMap = {
            panTo(coords, options) {
                panCalls.push([coords, options]);
            },
        };
        const panController = createMapController(panMap, {});
        expect(panController.centerMap([10, 20], 8)).toBe(true);
        expect(panCalls.at(-1)).toEqual([[10, 20], { zoom: 8 }]);
        expect(panController.centerMap([11, 21])).toBe(true);
        expect(panCalls.at(-1)).toEqual([[11, 21], undefined]);

        const throwingMap = {
            setCenter() {
                throw new Error('center failed');
            },
        };
        const throwingController = createMapController(throwingMap, {});
        expect(throwingController.centerMap([1, 2])).toBe(false);
    });

    it('creates maps through the loader and waits for ymaps.ready', async () => {
        const container = doc.createElement('div');
        doc.body.appendChild(container);
        const fake = createFakeYmaps();

        const pending = createYandexMap({
            container,
            key: 'loader-key',
            document: doc,
            window: win,
        });

        const script = doc.querySelector('script');
        expect(script).not.toBeNull();

        win.ymaps = fake.ymaps;
        script.dispatch('load');

        const controller = await pending;
        expect(controller).not.toBeNull();
        expect(fake.maps).toHaveLength(1);
        expect(fake.maps[0].options).toEqual({
            center: [55.751244, 37.618423],
            zoom: 14,
        });
    });

    it('dispatches a taxi:map:initialized event with the created controller', async () => {
        const events = [];
        class FakeCustomEvent {
            constructor(type, init = {}) {
                this.type = type;
                this.detail = init.detail;
            }
        }
        const eventWindow = {
            CustomEvent: FakeCustomEvent,
            dispatchEvent(event) {
                events.push(event);

                return true;
            },
        };
        const container = doc.createElement('div');
        doc.body.appendChild(container);
        const fake = createFakeYmaps();

        const controller = await createYandexMap({
            container,
            key: 'map-key',
            ymaps: fake.ymaps,
            document: doc,
            window: eventWindow,
        });

        expect(controller).not.toBeNull();
        const event = events.find((entry) => entry.type === 'taxi:map:initialized');
        expect(event).toBeInstanceOf(FakeCustomEvent);
        expect(event.detail).toEqual({ container, controller });
    });

    it('supports promise-only ready implementations and reports ready/constructor failures', async () => {
        const { controller: promiseController, fake } = await createConfiguredMap({
            ymaps: {
                ready: () => Promise.resolve(),
            },
        });
        expect(promiseController).not.toBeNull();
        expect(fake.maps).toHaveLength(1);

        const rejected = await createConfiguredMap({
            ymaps: {
                ready: () => Promise.reject(new Error('not ready')),
            },
        });
        expect(rejected.controller).toBeNull();
        expect(rejected.container.querySelector('[data-map-error="initialization"]').textContent).toBe(
            MAP_INITIALIZATION_ERROR_MESSAGE,
        );

        const throwingReady = await createConfiguredMap({
            ymaps: {
                ready: () => {
                    throw new Error('ready failed');
                },
            },
        });
        expect(throwingReady.controller).toBeNull();
        expect(throwingReady.container.querySelector('[data-map-error="initialization"]')).not.toBeNull();

        const throwingMap = await createConfiguredMap({
            ymaps: {
                Map: class ThrowingMap {
                    constructor() {
                        throw new Error('constructor failed');
                    }
                },
            },
            options: { initializationErrorMessage: 'Custom initialization error.' },
        });
        expect(throwingMap.controller).toBeNull();
        expect(
            throwingMap.container.querySelector('[data-map-error="initialization"]').textContent,
        ).toBe('Custom initialization error.');
    });

    it('shows a configuration error and skips loading when createYandexMap has no key or container', async () => {
        const container = doc.createElement('div');
        doc.body.appendChild(container);

        const missingKey = await createYandexMap({
            container,
            key: '',
            document: doc,
            window: win,
        });

        expect(missingKey).toBeNull();
        expect(container.querySelector('[data-map-error="configuration"]')).not.toBeNull();
        expect(doc.querySelectorAll('script')).toHaveLength(0);
        await expect(createYandexMap({ document: doc, window: win })).resolves.toBeNull();

        const fake = createFakeYmaps();
        const loadFailure = createYandexMap({
            container,
            key: 'load-fails',
            document: doc,
            window: win,
        });
        doc.querySelector('script').dispatch('error');
        await expect(loadFailure).resolves.toBeNull();
        expect(container.querySelector('[data-map-error="load"]')).not.toBeNull();
        expect(fake.maps).toHaveLength(0);
    });

    it('exports standalone controller helpers that delegate safely', async () => {
        const { controller, fake } = await createConfiguredMap();

        expect(addMarker(null, 'x', { coords: [1, 2] })).toBeNull();
        expect(updateMarker(null, 'x', {})).toBe(false);
        expect(removeMarker(null, 'x')).toBe(false);
        expect(centerMap(null, [1, 2])).toBe(false);

        expect(addMarker(controller, 'standalone', { coords: [1, 2] })).toBe('standalone');
        expect(updateMarker(controller, 'standalone', { coords: [3, 4] })).toBe(true);
        expect(centerMap(controller, [5, 6], 9)).toBe(true);
        expect(removeMarker(controller, 'standalone')).toBe(true);
        expect(fake.maps[0].centerCalls.at(-1)).toEqual([[5, 6], 9]);
    });

    it('initializes declared map elements once from their data attributes', async () => {
        const fake = createFakeYmaps();
        const mapElement = doc.createElement('div');
        mapElement.setAttribute('data-taxi-map', '');
        mapElement.setAttribute('data-map-key', 'declared-key');
        mapElement.setAttribute('data-map-center', '[10, 20]');
        mapElement.setAttribute('data-map-zoom', '9');
        mapElement.setAttribute('data-map-markers', '[{"id":"one","coords":[1,2]}]');
        doc.body.appendChild(mapElement);

        const invalidElement = doc.createElement('div');
        invalidElement.setAttribute('data-taxi-map', '');
        invalidElement.setAttribute('data-map-key', 'declared-key');
        invalidElement.setAttribute('data-map-center', 'not-json');
        invalidElement.setAttribute('data-map-zoom', 'not-a-number');
        invalidElement.setAttribute('data-map-markers', '{"not":"an array"}');
        doc.body.appendChild(invalidElement);

        const alreadyInitialized = doc.createElement('div');
        alreadyInitialized.setAttribute('data-taxi-map', '');
        alreadyInitialized.setAttribute('data-taxi-map-initialized', 'true');
        alreadyInitialized.__taxiMapController = 'existing-controller';
        doc.body.appendChild(alreadyInitialized);

        const alreadyInitializedWithoutController = doc.createElement('div');
        alreadyInitializedWithoutController.setAttribute('data-taxi-map', '');
        alreadyInitializedWithoutController.setAttribute('data-taxi-map-initialized', 'true');
        doc.body.appendChild(alreadyInitializedWithoutController);

        const controllers = await initMapElements(doc, {
            document: doc,
            window: win,
            ymaps: fake.ymaps,
        });

        expect(controllers).toHaveLength(4);
        expect(controllers[0]).not.toBeNull();
        expect(controllers[1]).not.toBeNull();
        expect(controllers[2]).toBe('existing-controller');
        expect(controllers[3]).toBeNull();
        expect(fake.maps).toHaveLength(2);
        expect(fake.maps[0].options).toEqual({ center: [10, 20], zoom: 9 });
        expect(fake.maps[1].options).toEqual({
            center: [55.751244, 37.618423],
            zoom: 14,
        });
        expect(controllers[0].hasMarker('one')).toBe(true);
        expect(mapElement.getAttribute('data-taxi-map-initialized')).toBe('true');
        expect(mapElement.__taxiMapController).toBe(controllers[0]);

        const secondRun = await initMapElements(doc, {
            document: doc,
            window: win,
            ymaps: fake.ymaps,
        });
        expect(secondRun[0]).toBe(controllers[0]);
        expect(fake.maps).toHaveLength(2);
        await expect(initMapElements({ querySelectorAll: () => [] }, {})).resolves.toEqual([]);
    });

    it('uses init options for missing element attributes and forwards the element language', async () => {
        const fake = createFakeYmaps();
        const element = doc.createElement('div');
        element.setAttribute('data-taxi-map', '');
        element.setAttribute('data-map-lang', 'en_US');
        doc.body.appendChild(element);

        const pending = initMapElements(doc, {
            document: doc,
            window: win,
            key: 'options-key',
            center: [7, 8],
            zoom: 6,
            markers: [{ id: 'from-options', coords: [1, 2] }],
        });

        const script = doc.querySelector('script');
        expect(script).not.toBeNull();
        expect(script.src).toContain('apikey=options-key');
        expect(script.src).toContain('lang=en_US');

        win.ymaps = fake.ymaps;
        script.dispatch('load');

        const controllers = await pending;
        expect(controllers[0]).not.toBeNull();
        expect(fake.maps).toHaveLength(1);
        expect(fake.maps[0].options).toEqual({ center: [7, 8], zoom: 6 });
        expect(controllers[0].hasMarker('from-options')).toBe(true);
        expect(element.querySelector('[data-map-error]')).toBeNull();
    });
});

describe('escapeHtmlValue and sanitizeMarkerProperties', () => {
    it('escapeHtmlValue escapes HTML special characters', () => {
        expect(escapeHtmlValue('<script>alert(1)</script>')).toBe(
            '&lt;script&gt;alert(1)&lt;/script&gt;',
        );
        expect(escapeHtmlValue('&')).toBe('&amp;');
        expect(escapeHtmlValue('>')).toBe('&gt;');
        expect(escapeHtmlValue('<')).toBe('&lt;');
        expect(escapeHtmlValue('"')).toBe('&quot;');
        expect(escapeHtmlValue("'")).toBe('&#039;');
        expect(escapeHtmlValue('plain text')).toBe('plain text');
        expect(escapeHtmlValue(123)).toBe(123);
        expect(escapeHtmlValue(null)).toBeNull();
        expect(escapeHtmlValue(undefined)).toBeUndefined();
    });

    it('sanitizeMarkerProperties escapes all PROPERTY_KEYS string values', () => {
        const props = sanitizeMarkerProperties({
            balloonContent: '<b>Bold</b>',
            hintContent: 'Normal',
            balloonContentHeader: 'Header',
            balloonContentBody: 'Body',
            balloonContentFooter: 'Footer',
            iconContent: 'Icon',
        });

        expect(props.balloonContent).toBe('&lt;b&gt;Bold&lt;/b&gt;');
        expect(props.hintContent).toBe('Normal');
        expect(props.balloonContentHeader).toBe('Header');
        expect(props.balloonContentBody).toBe('Body');
        expect(props.balloonContentFooter).toBe('Footer');
        expect(props.iconContent).toBe('Icon');
    });

    it('sanitizeMarkerProperties is idempotent for already-escaped values', () => {
        const props = sanitizeMarkerProperties({
            balloonContent: '&lt;b&gt;Bold&lt;/b&gt;',
        });

        // Should not double-escape
        expect(props.balloonContent).toBe('&lt;b&gt;Bold&lt;/b&gt;');
    });

    it('sanitizeMarkerProperties handles non-object and missing keys', () => {
        expect(sanitizeMarkerProperties(null)).toBeNull();
        expect(sanitizeMarkerProperties(undefined)).toBeUndefined();
        expect(sanitizeMarkerProperties({})).toEqual({});
        expect(sanitizeMarkerProperties({ foo: 'bar' })).toEqual({ foo: 'bar' });
    });

    it('sanitizeMarkerProperties escapes XSS payloads', () => {
        const payload = '<img src=x onerror="window.__xss=1">';
        const props = sanitizeMarkerProperties({
            balloonContent: payload,
            hintContent: payload,
        });

        // HTML tags are escaped so payload doesn't execute as HTML
        expect(props.balloonContent).not.toMatch(/<img/);
        expect(props.balloonContent).not.toMatch(/<script/);
        // Escaped form contains &lt; and &gt; instead of raw tags
        expect(props.balloonContent).toContain('&lt;');
        expect(props.balloonContent).toContain('&gt;');
        // The payload text is preserved as escaped text (contains 'xss' as text content)
        expect(props.balloonContent).toContain('__xss');
    });
});

describe('marker XSS prevention', () => {
    let doc;
    let win;

    beforeEach(() => {
        vi.stubEnv('VITE_YANDEX_MAPS_API_KEY', '');
        ({ doc, win } = installBrowser());
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        delete globalThis.document;
        delete globalThis.window;
    });

    async function createControllerWithMarkers(extraMarkers = []) {
        const container = doc.createElement('div');
        doc.body.appendChild(container);
        const fake = createFakeYmaps();
        const controller = await createYandexMap({
            container,
            key: 'map-key',
            ymaps: fake.ymaps,
            document: doc,
            window: win,
            markers: extraMarkers,
        });
        return { container, fake, controller };
    }

    it('escapes XSS payloads in addMarker', async () => {
        const { container, fake, controller } = await createControllerWithMarkers();

        // Add a driver marker with XSS payload in the name
        const result = controller.addMarker('driver', {
            coords: [55.751244, 37.618423],
            properties: {
                hintContent: 'Driver <img src=x onerror="window.__xss=1">',
                balloonContent: 'Driver <img src=x onerror="window.__xss=1">',
            },
            options: { preset: 'islands#blueIcon' },
        });

        expect(result).toBe('driver');
        const marker = controller.getMarker('driver');
        // The XSS payload should be escaped, not executed
        expect(marker.placemark.properties.data.hintContent).not.toMatch(/<img/);
        expect(marker.placemark.properties.data.balloonContent).not.toMatch(/<img/);
        // The payload text is preserved as escaped text
        expect(marker.placemark.properties.data.hintContent).toContain('__xss');
        expect(marker.placemark.properties.data.balloonContent).toContain('__xss');
        // Escaped form
        expect(marker.placemark.properties.data.hintContent).toContain('&lt;');
        expect(marker.placemark.properties.data.balloonContent).toContain('&gt;');
    });

    it('escapes XSS payloads in updateMarker', async () => {
        const { container, fake, controller } = await createControllerWithMarkers();

        // Add a marker initially with safe content
        controller.addMarker('test', {
            coords: [55.751244, 37.618423],
            properties: {
                hintContent: 'Safe',
                balloonContent: 'Safe',
            },
            options: { preset: 'islands#blueIcon' },
        });

        // Update with XSS payload
        const updated = controller.updateMarker('test', {
            properties: {
                hintContent: '<script>alert(1)</script>',
                balloonContent: '<script>alert(1)</script>',
            },
        });

        expect(updated).toBe(true);
        const marker = controller.getMarker('test');
        // XSS should be escaped
        expect(marker.placemark.properties.data.hintContent).not.toMatch(/<script/);
        expect(marker.placemark.properties.data.balloonContent).not.toMatch(/<script/);
        // Escaped form
        expect(marker.placemark.properties.data.hintContent).toContain('&lt;');
        expect(marker.placemark.properties.data.balloonContent).toContain('&gt;');
    });

    it('preserves safe content without XSS', async () => {
        const { container, fake, controller } = await createControllerWithMarkers();

        controller.addMarker('safe', {
            coords: [55.751244, 37.618423],
            properties: {
                hintContent: 'Driver Ivan',
                balloonContent: 'Driver Ivan · Lada Vesta',
            },
            options: { preset: 'islands#blueIcon' },
        });

        const marker = controller.getMarker('safe');
        // Safe content should be preserved without escaping (no special chars)
        expect(marker.placemark.properties.data.hintContent).toBe('Driver Ivan');
        expect(marker.placemark.properties.data.balloonContent).toBe('Driver Ivan · Lada Vesta');
    });
});

function createLocationTestContext(options = {}) {
    const doc = new FakeDocument();
    globalThis.document = doc;
    globalThis.window = {};

    const screen = doc.createElement('div');
    screen.setAttribute('class', 'map-screen');
    const canvas = doc.createElement('section');
    canvas.setAttribute('class', 'map-screen__canvas');
    screen.appendChild(canvas);

    const mapElement = doc.createElement('div');
    mapElement.setAttribute('data-taxi-map', '');
    mapElement.setAttribute('data-map-zoom', String(options.zoom ?? 15));
    canvas.appendChild(mapElement);

    let currentZoom = options.zoom ?? 15;
    const map = {
        geoObjects: {
            items: [],
            add(item) {
                this.items.push(item);
            },
            remove(item) {
                this.items = this.items.filter((entry) => entry !== item);
            },
        },
        setCenter: vi.fn(),
        getZoom: vi.fn(() => currentZoom),
    };

    class FakePlacemark {
        constructor(coords, properties, markerOptions) {
            const placemark = this;
            this.coords = coords;
            this.geometry = {
                setCoordinates: vi.fn((next) => {
                    placemark.coords = next;
                }),
            };
            this.properties = {
                data: { ...properties },
                set: vi.fn((name, value) => {
                    this.data[name] = value;
                }),
            };
            this.options = {
                data: { ...markerOptions },
                set: vi.fn((name, value) => {
                    this.data[name] = value;
                }),
            };
        }
    }

    const controller = createMapController(map, { Placemark: FakePlacemark }, mapElement);

    if (options.initialized !== false) {
        mapElement.setAttribute('data-taxi-map-initialized', 'true');
        mapElement.__taxiMapController = controller;
    }

    if (options.mapError) {
        const mapError = doc.createElement('div');
        mapError.setAttribute('data-map-error', options.mapError.code);
        mapError.textContent = options.mapError.message || '';
        mapElement.appendChild(mapError);
    }

    const controls = doc.createElement('div');
    controls.setAttribute('class', 'map-overlay-controls');
    controls.setAttribute('data-map-controls', '');
    canvas.appendChild(controls);

    const button = doc.createElement('button');
    button.setAttribute('class', 'map-location-button');
    button.setAttribute('aria-label', 'Моё местоположение');
    button.setAttribute('data-map-location-button', '');
    button.disabled = false;
    controls.appendChild(button);

    let errorParagraph = null;
    if (options.withLocationError !== false) {
        errorParagraph = doc.createElement('p');
        errorParagraph.setAttribute('data-location-error', '');
        errorParagraph.setAttribute('role', 'alert');
        errorParagraph.hidden = true;
        screen.appendChild(errorParagraph);
    }

    doc.body.appendChild(screen);

    return {
        doc,
        screen,
        canvas,
        mapElement,
        controls,
        button,
        controller,
        map,
        errorParagraph,
        setZoom(value) {
            currentZoom = value;
            map.zoom = value;
        },
    };
}

function stubGeolocationSuccess(sequence = []) {
    const positions =
        sequence.length > 0
            ? sequence
            : [{ latitude: 55.751244, longitude: 37.618423, accuracy: 10 }];
    let index = 0;
    const calls = [];
    const geolocation = {
        getCurrentPosition: vi.fn((success, error, requestOptions) => {
            calls.push({ success, error, options: requestOptions });
            const next = positions[Math.min(index, positions.length - 1)];
            index += 1;
            success({ coords: next });
        }),
    };
    vi.stubGlobal('navigator', { geolocation });

    return { geolocation, calls };
}

function installGeoStorage() {
    const store = new Map();
    const storage = {
        getItem: vi.fn((key) => (store.has(key) ? store.get(key) : null)),
        setItem: vi.fn((key, value) => {
            store.set(key, String(value));
        }),
        removeItem: vi.fn((key) => {
            store.delete(key);
        }),
    };
    vi.stubGlobal('sessionStorage', storage);

    return { storage, store };
}

describe('location button coverage', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        delete globalThis.document;
        delete globalThis.window;
    });

    it('exports shared geo cache and location marker constants', () => {
        expect(GEO_STORAGE_KEY).toBe('taxi.geo.last');
        expect(LOCATION_MARKER_ID).toBe('user-location');
    });

    it('returns quietly when called without a button', async () => {
        await expect(requestCurrentLocation(null)).resolves.toBeUndefined();
    });

    it('requests a fresh position with maximumAge 0 and recenters using current zoom', async () => {
        const ctx = createLocationTestContext({ zoom: 16 });
        ctx.errorParagraph.hidden = false;
        ctx.errorParagraph.textContent = 'Предыдущая ошибка';
        installGeoStorage();
        const { calls } = stubGeolocationSuccess();

        await requestCurrentLocation(ctx.button);

        expect(calls).toHaveLength(1);
        expect(calls[0].options).toEqual({
            enableHighAccuracy: true,
            maximumAge: 0,
            timeout: 20000,
        });
        expect(ctx.map.setCenter).toHaveBeenCalledWith([55.751244, 37.618423], 16);
        expect(ctx.errorParagraph.hidden).toBe(true);
        expect(ctx.errorParagraph.textContent).toBe('');
        expect(ctx.button.getAttribute('aria-disabled')).toBeNull();
        expect(ctx.button.getAttribute('aria-busy')).toBeNull();
    });

    it('updates the shared user-location marker and caches the fresh position', async () => {
        const ctx = createLocationTestContext({ zoom: 15 });
        const { storage, store } = installGeoStorage();
        stubGeolocationSuccess([
            { latitude: 55.751244, longitude: 37.618423, accuracy: 12 },
            { latitude: 55.76, longitude: 37.63, accuracy: 8 },
        ]);
        const received = [];
        const unsubscribe = subscribePosition((position) => received.push(position));

        expect(ctx.controller.hasMarker(LOCATION_MARKER_ID)).toBe(false);

        await requestCurrentLocation(ctx.button);
        unsubscribe();

        const marker = ctx.controller.getMarker(LOCATION_MARKER_ID);
        expect(marker).not.toBeNull();
        expect(marker.coords).toEqual([55.751244, 37.618423]);
        expect(marker.placemark.properties.data.hintContent).toBe('Вы здесь');
        expect(marker.placemark.options.data.preset).toBe('islands#blueCircleDotIcon');
        expect(ctx.map.geoObjects.items).toHaveLength(1);
        expect(storage.setItem).toHaveBeenCalledWith(GEO_STORAGE_KEY, expect.any(String));

        const cached = JSON.parse(store.get(GEO_STORAGE_KEY));
        expect(cached.latitude).toBe(55.751244);
        expect(cached.longitude).toBe(37.618423);
        expect(cached.accuracy).toBe(12);
        expect(cached.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
        expect(received).toHaveLength(1);
        expect(received[0]).toEqual(cached);

        ctx.setZoom(18);
        await requestCurrentLocation(ctx.button);

        expect(ctx.controller.hasMarker(LOCATION_MARKER_ID)).toBe(true);
        expect(ctx.map.geoObjects.items).toHaveLength(1);
        expect(ctx.controller.getMarker(LOCATION_MARKER_ID).coords).toEqual([55.76, 37.63]);
        expect(ctx.map.setCenter).toHaveBeenNthCalledWith(1, [55.751244, 37.618423], 15);
        expect(ctx.map.setCenter).toHaveBeenNthCalledWith(2, [55.76, 37.63], 18);
    });

    it('stores null accuracy when geolocation does not provide one', async () => {
        const ctx = createLocationTestContext();
        const { store } = installGeoStorage();
        stubGeolocationSuccess([{ latitude: 10, longitude: 20 }]);

        await requestCurrentLocation(ctx.button);

        expect(JSON.parse(store.get(GEO_STORAGE_KEY)).accuracy).toBeNull();
    });

    it('shows loading state, ignores duplicate clicks and re-enables button after success', async () => {
        const ctx = createLocationTestContext();
        installGeoStorage();
        let pendingSuccess = null;
        const geolocation = {
            getCurrentPosition: vi.fn((success) => {
                pendingSuccess = success;
            }),
        };
        vi.stubGlobal('navigator', { geolocation });

        const request = requestCurrentLocation(ctx.button);

        expect(ctx.button.getAttribute('aria-disabled')).toBe('true');
        expect(ctx.button.getAttribute('aria-busy')).toBe('true');

        await requestCurrentLocation(ctx.button);
        expect(geolocation.getCurrentPosition).toHaveBeenCalledTimes(1);

        pendingSuccess({ coords: { latitude: 10, longitude: 20, accuracy: 5 } });
        await request;

        expect(ctx.map.setCenter).toHaveBeenCalledWith([10, 20], 15);
        expect(ctx.button.getAttribute('aria-disabled')).toBeNull();
        expect(ctx.button.getAttribute('aria-busy')).toBeNull();
    });

    it('wires click handler idempotently through initLocationButton', async () => {
        const ctx = createLocationTestContext();
        installGeoStorage();
        const { geolocation } = stubGeolocationSuccess();

        initLocationButton();
        initLocationButton();

        const event = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
        ctx.button.dispatch('click', event);

        await vi.waitFor(() => expect(ctx.map.setCenter).toHaveBeenCalledTimes(1));

        expect(event.preventDefault).toHaveBeenCalled();
        expect(event.stopPropagation).toHaveBeenCalled();
        expect(geolocation.getCurrentPosition).toHaveBeenCalledTimes(1);
        expect(ctx.map.setCenter).toHaveBeenCalledWith([55.751244, 37.618423], 15);
    });

    it('keeps native button keyboard behavior by relying only on the click handler', async () => {
        const ctx = createLocationTestContext();
        installGeoStorage();
        const { geolocation } = stubGeolocationSuccess();

        initLocationButton();

        const keydown = { key: 'Enter', preventDefault: vi.fn(), stopPropagation: vi.fn() };
        ctx.button.dispatch('keydown', keydown);
        expect(geolocation.getCurrentPosition).not.toHaveBeenCalled();
        expect(keydown.preventDefault).not.toHaveBeenCalled();

        ctx.button.dispatch('click', { preventDefault: vi.fn(), stopPropagation: vi.fn() });
        await vi.waitFor(() => expect(ctx.map.setCenter).toHaveBeenCalledTimes(1));
        expect(geolocation.getCurrentPosition).toHaveBeenCalledTimes(1);
    });

    it.each([
        [
            1,
            'Доступ к геолокации запрещен. Включите доступ к определению местоположения, чтобы показать вашу позицию.',
        ],
        [
            2,
            'Не удалось определить местоположение. Проверьте подключение к интернету и попробуйте снова.',
        ],
        [3, 'Время ожидания геолокации истекло. Попробуйте снова.'],
        [99, 'Не удалось определить ваше текущее местоположение.'],
    ])('shows Russian error for geolocation code %i and re-enables the button', async (code, message) => {
        const ctx = createLocationTestContext();
        vi.stubGlobal('navigator', {
            geolocation: {
                getCurrentPosition: vi.fn((_success, error) => error({ code })),
            },
        });

        await requestCurrentLocation(ctx.button);

        expect(ctx.errorParagraph.hidden).toBe(false);
        expect(ctx.errorParagraph.textContent).toBe(message);
        expect(ctx.button.getAttribute('aria-disabled')).toBeNull();
        expect(ctx.button.getAttribute('aria-busy')).toBeNull();
    });

    it('creates [data-location-error] inside the canvas when missing and map-screen has no body', async () => {
        const ctx = createLocationTestContext({ withLocationError: false });
        expect(ctx.screen.body).toBeUndefined();
        vi.stubGlobal('navigator', {
            geolocation: {
                getCurrentPosition: vi.fn((_success, error) => error({ code: 2 })),
            },
        });

        await requestCurrentLocation(ctx.button);

        const created = ctx.screen.querySelector('[data-location-error]');
        expect(created).not.toBeNull();
        expect(created.tagName).toBe('P');
        expect(created.getAttribute('role')).toBe('alert');
        expect(created.textContent).toBe(
            'Не удалось определить местоположение. Проверьте подключение к интернету и попробуйте снова.',
        );
        expect(ctx.screen.children).toContain(created);
        expect(created.getAttribute('class')).toContain('map-feedback');
    });

    it('shows default Russian error when geolocation is unavailable', async () => {
        const ctx = createLocationTestContext();
        vi.stubGlobal('navigator', {});

        await requestCurrentLocation(ctx.button);

        expect(ctx.errorParagraph.hidden).toBe(false);
        expect(ctx.errorParagraph.textContent).toBe(
            'Не удалось определить ваше текущее местоположение.',
        );
    });

    it('rejects invalid coordinates without recentering the map', async () => {
        const ctx = createLocationTestContext();
        installGeoStorage();
        vi.stubGlobal('navigator', {
            geolocation: {
                getCurrentPosition: vi.fn((success) =>
                    success({ coords: { latitude: Number.NaN, longitude: 37 } }),
                ),
            },
        });

        await requestCurrentLocation(ctx.button);

        expect(ctx.map.setCenter).not.toHaveBeenCalled();
        expect(ctx.errorParagraph.textContent).toBe(
            'Не удалось определить ваше текущее местоположение.',
        );
        expect(ctx.button.getAttribute('aria-disabled')).toBeNull();
    });

    it('still recenters when sessionStorage throws', async () => {
        const ctx = createLocationTestContext();
        vi.stubGlobal('sessionStorage', {
            setItem: vi.fn(() => {
                throw new Error('QuotaExceededError');
            }),
        });
        stubGeolocationSuccess();

        await requestCurrentLocation(ctx.button);

        expect(ctx.map.setCenter).toHaveBeenCalledWith([55.751244, 37.618423], 15);
    });

    it('recenters without zoom when controller does not expose map zoom', async () => {
        const ctx = createLocationTestContext();
        const centerMapSpy = vi.fn();
        ctx.mapElement.__taxiMapController = {
            hasMarker: () => false,
            addMarker: vi.fn(),
            centerMap: centerMapSpy,
        };
        stubGeolocationSuccess();

        await requestCurrentLocation(ctx.button);

        expect(centerMapSpy).toHaveBeenCalledWith([55.751244, 37.618423], undefined);
    });

    it('clears stale map errors after a successful manual recenter', async () => {
        const ctx = createLocationTestContext();
        installGeoStorage();
        const staleError = ctx.doc.createElement('div');
        staleError.setAttribute('role', 'alert');
        staleError.setAttribute('data-map-error', 'configuration');
        staleError.setAttribute('data-location-map-error', 'configuration');
        staleError.textContent = 'Старая ошибка карты';
        staleError.hidden = false;
        ctx.screen.appendChild(staleError);
        stubGeolocationSuccess();

        await requestCurrentLocation(ctx.button);

        expect(ctx.map.setCenter).toHaveBeenCalledWith([55.751244, 37.618423], 15);
        expect(staleError.hidden).toBe(true);
        expect(staleError.textContent).toBe('');
    });

    it.each([
        ['load', MAP_LOAD_ERROR_MESSAGE],
        ['initialization', MAP_INITIALIZATION_ERROR_MESSAGE],
        ['configuration', MAP_CONFIGURATION_ERROR_MESSAGE],
    ])('classifies uninitialized map error %s without requesting geolocation', async (code, message) => {
        const ctx = createLocationTestContext({
            initialized: false,
            mapError: { code, message },
        });
        const geolocation = { getCurrentPosition: vi.fn() };
        vi.stubGlobal('navigator', { geolocation });

        await requestCurrentLocation(ctx.button);

        const shown = ctx.screen.querySelector(`[data-location-map-error="${code}"]`);
        expect(shown).not.toBeNull();
        expect(shown.getAttribute('data-map-error')).toBe(code);
        expect(shown.getAttribute('class')).toContain('map-feedback');
        expect(shown.parentElement).toBe(ctx.screen);
        expect(shown.textContent).toBe(message);
        expect(geolocation.getCurrentPosition).not.toHaveBeenCalled();
        expect(ctx.button.getAttribute('aria-disabled')).toBeNull();
    });

    it('classifies an uninitialized map without visible error as initialization error', async () => {
        const ctx = createLocationTestContext({ initialized: false });
        const geolocation = { getCurrentPosition: vi.fn() };
        vi.stubGlobal('navigator', { geolocation });

        await requestCurrentLocation(ctx.button);
        await requestCurrentLocation(ctx.button);

        const shown = ctx.screen.querySelectorAll('[data-location-map-error="initialization"]');
        expect(shown).toHaveLength(1);
        expect(shown[0].textContent).toBe(MAP_INITIALIZATION_ERROR_MESSAGE);
        expect(geolocation.getCurrentPosition).not.toHaveBeenCalled();
    });

    it('shows configuration error when there is no map element at all', async () => {
        const ctx = createLocationTestContext();
        ctx.canvas.removeChild(ctx.mapElement);
        const geolocation = { getCurrentPosition: vi.fn() };
        vi.stubGlobal('navigator', { geolocation });

        await requestCurrentLocation(ctx.button);

        const shown = ctx.screen.querySelector('[data-location-map-error="configuration"]');
        expect(shown).not.toBeNull();
        expect(shown.textContent).toBe(
            'Карта не настроена. Проверьте настройки Yandex Maps API ключа.',
        );
        expect(geolocation.getCurrentPosition).not.toHaveBeenCalled();
    });

    it('shows visible configuration error text from the map container', async () => {
        const ctx = createLocationTestContext();
        const mapError = ctx.doc.createElement('div');
        mapError.setAttribute('data-map-error', 'configuration');
        mapError.textContent = 'Нет ключа Yandex Maps';
        ctx.mapElement.appendChild(mapError);
        const geolocation = { getCurrentPosition: vi.fn() };
        vi.stubGlobal('navigator', { geolocation });

        await requestCurrentLocation(ctx.button);

        const shown = ctx.screen.querySelector('[data-location-map-error="configuration"]');
        expect(shown).not.toBeNull();
        expect(shown.textContent).toBe('Нет ключа Yandex Maps');
        expect(geolocation.getCurrentPosition).not.toHaveBeenCalled();
    });

    it('shows initialization error when initialized map has no usable controller', async () => {
        const ctx = createLocationTestContext();
        ctx.mapElement.__taxiMapController = null;
        const geolocation = { getCurrentPosition: vi.fn() };
        vi.stubGlobal('navigator', { geolocation });

        await requestCurrentLocation(ctx.button);

        const shown = ctx.screen.querySelector('[data-location-map-error="initialization"]');
        expect(shown).not.toBeNull();
        expect(shown.textContent).toBe(MAP_INITIALIZATION_ERROR_MESSAGE);
        expect(geolocation.getCurrentPosition).not.toHaveBeenCalled();
    });
});