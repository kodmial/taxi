import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    NAVIGATION_ERROR_MESSAGE,
    NAVIGATION_FALLBACK_TIMEOUT_MS,
    NAVIGATION_POSITION_MAX_AGE_MS,
    buildNavigationAttempts,
    buildNavigationUrls,
    buildYandexMapsAppUrl,
    buildYandexMapsWebUrl,
    buildYandexNavigatorUrl,
    detectNavigationPlatform,
    isNavigationPositionFresh,
    isRouteNavigationAvailable,
    normalizeNavigationPoint,
    resolveRouteTarget,
    startNavigationFallback,
} from './navigation.js';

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

function matchesSelector(element, selector) {
    return selector.split(',').some((rawPart) => {
        const part = rawPart.trim();

        if (part === '') {
            return false;
        }

        if (part.includes(' ')) {
            return false;
        }

        const attributeMatch = part.match(/^\[([^\]]+)\]$/);

        if (!attributeMatch) {
            return false;
        }

        return element.hasAttribute(attributeMatch[1]);
    });
}

class FakeElement {
    constructor(tagName = 'div', options = {}) {
        this.tagName = tagName.toUpperCase();
        this.attributes = new Map(Object.entries(options.attributes || {}));
        this.ownerDocument = options.ownerDocument || null;
        this.children = [];
        this.parent = null;
        this.listeners = new Map();
        this.hidden = Boolean(options.hidden);
        this.disabled = Boolean(options.disabled);
        this.textContent = options.textContent || '';
        this.id = options.id || '';
    }

    getAttribute(name) {
        return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
    }

    removeAttribute(name) {
        this.attributes.delete(name);
    }

    hasAttribute(name) {
        return this.attributes.has(name);
    }

    appendChild(child) {
        child.parent = this;
        child.ownerDocument = this.ownerDocument ?? this;
        this.children.push(child);
        return child;
    }

    querySelectorAll(selector) {
        const found = [];

        const visit = (node) => {
            node.children.forEach((child) => {
                if (matchesSelector(child, selector)) {
                    found.push(child);
                }

                visit(child);
            });
        };

        visit(this);
        return found;
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] ?? null;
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
        const payload = event && typeof event === 'object' ? event : { type: '' };
        payload.target = payload.target || this;
        const list = [...(this.listeners.get(payload.type) || [])];
        list.forEach((listener) => listener(payload));
        return true;
    }

    click() {
        this.dispatchEvent({ type: 'click', preventDefault() {} });
    }

    listenerCount(type) {
        return (this.listeners.get(type) || []).length;
    }
}

class FakeDocument extends FakeElement {
    constructor() {
        super('#document');
        this.ownerDocument = this;
        this.body = new FakeElement('body', { ownerDocument: this });
        this.appendChild(this.body);
        this.hidden = false;
        this.visibilityState = 'visible';
    }

    createElement(tagName) {
        return new FakeElement(tagName, { ownerDocument: this });
    }
}

class FakeWindow extends FakeElement {
    constructor(location = { assign: vi.fn() }) {
        super('#window');
        this.location = location;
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
            return 77;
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

function createNavigationDom(overrides = {}) {
    const document = new FakeDocument();
    const element = document.createElement('section');
    const attributes = {
        'data-route-navigation': '',
        'data-status': 'accepted',
        'data-target-lat': '55.75',
        'data-target-lng': '37.61',
        'data-target-address': 'Pickup Street, 1',
        'data-pickup-lat': '55.75',
        'data-pickup-lng': '37.61',
        'data-pickup-address': 'Pickup Street, 1',
        'data-destination-lat': '55.8',
        'data-destination-lng': '37.7',
        'data-destination-address': 'Destination Avenue, 2',
        ...overrides,
    };

    Object.entries(attributes).forEach(([name, value]) => {
        if (value !== undefined && value !== null) {
            element.setAttribute(name, value);
        }
    });

    const target = document.createElement('p');
    target.setAttribute('data-route-navigation-target', '');
    const button = document.createElement('button');
    button.setAttribute('data-route-navigation-button', '');
    const error = document.createElement('p');
    error.setAttribute('data-route-navigation-error', '');
    error.hidden = true;
    error.textContent = NAVIGATION_ERROR_MESSAGE;

    element.appendChild(target);
    element.appendChild(button);
    element.appendChild(error);
    document.body.appendChild(element);

    return { document, element, target, button, error };
}

async function loadModules() {
    vi.resetModules();
    const geo = await import('./geo.js');
    const navigation = await import('./navigation.js');
    return { geo, navigation };
}

const driverPosition = {
    latitude: 55.7558123,
    longitude: 37.6173123,
    accuracy: 8,
    updatedAt: '2026-05-01T09:59:30.000Z',
};

const freshStoredPosition = JSON.stringify(driverPosition);

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('route navigation URL templates and platform matrix', () => {
    const driver = { latitude: 55.7558123, longitude: 37.6173123 };
    const target = { latitude: 55.7312345, longitude: 37.6012345 };

    it('builds exact deep links without rounding coordinates', () => {
        expect(buildYandexNavigatorUrl(driver, target)).toBe(
            'yandexnavi://build_route_on_map?lat_to=55.7312345&lon_to=37.6012345&lat_from=55.7558123&lon_from=37.6173123',
        );
        expect(buildYandexMapsAppUrl(driver, target)).toBe(
            'yandexmaps://maps.yandex.ru/?rtext=55.7558123,37.6173123~55.7312345,37.6012345&rtt=auto',
        );
        expect(buildYandexMapsWebUrl(driver, target)).toBe(
            'https://yandex.ru/maps/?rtext=55.7558123,37.6173123~55.7312345,37.6012345&rtt=auto',
        );

        expect(
            buildYandexNavigatorUrl(
                { lat: '55.755812300000001', lng: '37.617312300000001' },
                { lat: '55.731234500000001', lng: '37.601234500000001' },
            ),
        ).toBe(
            'yandexnavi://build_route_on_map?lat_to=55.731234500000001&lon_to=37.601234500000001&lat_from=55.755812300000001&lon_from=37.617312300000001',
        );

        expect(buildYandexNavigatorUrl({ latitude: 91, longitude: 37 }, target)).toBeNull();
        expect(buildYandexMapsAppUrl(driver, { latitude: 'north', longitude: 37 })).toBeNull();
    });

    it('orders platform attempts for Android, iOS and generic browsers', () => {
        expect(detectNavigationPlatform({ userAgent: 'Mozilla/5.0 (Linux; Android 14)' })).toBe('android');
        expect(detectNavigationPlatform({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)' })).toBe('ios');
        expect(detectNavigationPlatform({ platform: 'iPad', maxTouchPoints: 5 })).toBe('ios');
        expect(detectNavigationPlatform({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' })).toBe('web');

        const expectedTypes = ['yandexnavi', 'yandexmaps', 'web'];

        for (const platform of ['android', 'ios']) {
            const attempts = buildNavigationAttempts(driver, target, platform);
            expect(attempts.map((attempt) => attempt.type)).toEqual(expectedTypes);
            expect(attempts.map((attempt) => attempt.url)).toEqual([
                'yandexnavi://build_route_on_map?lat_to=55.7312345&lon_to=37.6012345&lat_from=55.7558123&lon_from=37.6173123',
                'yandexmaps://maps.yandex.ru/?rtext=55.7558123,37.6173123~55.7312345,37.6012345&rtt=auto',
                'https://yandex.ru/maps/?rtext=55.7558123,37.6173123~55.7312345,37.6012345&rtt=auto',
            ]);
            expect(buildNavigationUrls(driver, target, platform)).toEqual(attempts.map((attempt) => attempt.url));
        }

        expect(buildNavigationAttempts(driver, target, 'web')).toEqual([
            {
                type: 'web',
                url: 'https://yandex.ru/maps/?rtext=55.7558123,37.6173123~55.7312345,37.6012345&rtt=auto',
            },
        ]);
        expect(buildNavigationAttempts({ latitude: 91, longitude: 37 }, target, 'android')).toEqual([]);
    });

    it('moves through every fallback after the timeout and stops on the web URL', () => {
        vi.useFakeTimers();
        const location = { assign: vi.fn() };
        const document = new FakeDocument();
        const window = new FakeWindow(location);

        for (const platform of ['android', 'ios']) {
            location.assign.mockClear();
            const attempts = buildNavigationAttempts(driver, target, platform);
            const chain = startNavigationFallback(attempts, {
                location,
                document,
                window,
                fallbackTimeoutMs: NAVIGATION_FALLBACK_TIMEOUT_MS,
                setTimeout,
                clearTimeout,
            });

            expect(location.assign).toHaveBeenCalledTimes(1);
            expect(location.assign).toHaveBeenLastCalledWith(attempts[0].url);

            vi.advanceTimersByTime(NAVIGATION_FALLBACK_TIMEOUT_MS - 1);
            expect(location.assign).toHaveBeenCalledTimes(1);

            vi.advanceTimersByTime(1);
            expect(location.assign).toHaveBeenCalledTimes(2);
            expect(location.assign).toHaveBeenLastCalledWith(attempts[1].url);

            vi.advanceTimersByTime(NAVIGATION_FALLBACK_TIMEOUT_MS);
            expect(location.assign).toHaveBeenCalledTimes(3);
            expect(location.assign).toHaveBeenLastCalledWith(attempts[2].url);

            vi.advanceTimersByTime(10000);
            expect(location.assign).toHaveBeenCalledTimes(3);
            expect(chain.isFinished()).toBe(true);
        }
    });

    it('cancels pending custom-scheme fallback when the page is hidden or unloaded', () => {
        vi.useFakeTimers();
        const location = { assign: vi.fn() };
        const document = new FakeDocument();
        const window = new FakeWindow(location);
        const attempts = buildNavigationAttempts(driver, target, 'android');

        const hiddenChain = startNavigationFallback(attempts, {
            location,
            document,
            window,
            setTimeout,
            clearTimeout,
        });
        document.visibilityState = 'hidden';
        document.dispatchEvent({ type: 'visibilitychange' });
        vi.advanceTimersByTime(NAVIGATION_FALLBACK_TIMEOUT_MS * 3);
        expect(location.assign).toHaveBeenCalledTimes(1);
        expect(hiddenChain.isCancelled()).toBe(true);

        location.assign.mockClear();
        document.visibilityState = 'visible';
        const pagehideChain = startNavigationFallback(attempts, {
            location,
            document,
            window,
            setTimeout,
            clearTimeout,
        });
        window.dispatchEvent({ type: 'pagehide' });
        vi.advanceTimersByTime(NAVIGATION_FALLBACK_TIMEOUT_MS * 3);
        expect(location.assign).toHaveBeenCalledTimes(1);
        expect(pagehideChain.isCancelled()).toBe(true);

        location.assign.mockClear();
        const manualChain = startNavigationFallback(attempts, {
            location,
            document,
            window,
            setTimeout,
            clearTimeout,
        });
        manualChain.cancel('manual');
        vi.advanceTimersByTime(NAVIGATION_FALLBACK_TIMEOUT_MS * 3);
        expect(location.assign).toHaveBeenCalledTimes(1);
    });
});

describe('route targets by order status', () => {
    const source = {
        pickup_lat: 55.75,
        pickup_lng: 37.61,
        pickup_address: 'Pickup Street, 1',
        destination_lat: 55.8,
        destination_lng: 37.7,
        destination_address: 'Destination Avenue, 2',
    };

    it('selects pickup for accepted and arrived, destination for in_progress, and none otherwise', () => {
        expect(resolveRouteTarget('accepted', source)).toMatchObject({
            status: 'accepted',
            target: 'pickup',
            latitude: 55.75,
            longitude: 37.61,
            lat: '55.75',
            lng: '37.61',
            address: 'Pickup Street, 1',
        });
        expect(resolveRouteTarget('arrived', source)).toMatchObject({
            status: 'arrived',
            target: 'pickup',
            latitude: 55.75,
            longitude: 37.61,
            address: 'Pickup Street, 1',
        });
        expect(resolveRouteTarget('in_progress', source)).toMatchObject({
            status: 'in_progress',
            target: 'destination',
            latitude: 55.8,
            longitude: 37.7,
            lat: '55.8',
            lng: '37.7',
            address: 'Destination Avenue, 2',
        });

        for (const status of ['new', 'completed', 'cancelled', '']) {
            expect(isRouteNavigationAvailable(status)).toBe(false);
            expect(resolveRouteTarget(status, source)).toBeNull();
        }

        expect(isRouteNavigationAvailable('accepted')).toBe(true);
        expect(isRouteNavigationAvailable('arrived')).toBe(true);
        expect(isRouteNavigationAvailable('in_progress')).toBe(true);
    });

    it('uses explicit template target fields instead of source fields when present', () => {
        expect(
            resolveRouteTarget('accepted', {
                ...source,
                target_lat: '55.7500001',
                target_lng: '37.6100001',
                target_address: 'Target address',
            }),
        ).toMatchObject({
            target: 'pickup',
            lat: '55.7500001',
            lng: '37.6100001',
            address: 'Target address',
        });

        expect(
            resolveRouteTarget('accepted', {
                target_lat: '55.7500001',
                target_lng: '37.6100001',
                target_address: 'Target address',
            }),
        ).toMatchObject({
            target: 'pickup',
            lat: '55.7500001',
            lng: '37.6100001',
            address: 'Target address',
        });
    });

    it('rejects missing or invalid target coordinates and addresses', () => {
        expect(resolveRouteTarget('accepted', { ...source, pickup_lat: null })).toBeNull();
        expect(resolveRouteTarget('accepted', { ...source, pickup_lng: 181 })).toBeNull();
        expect(resolveRouteTarget('in_progress', { ...source, destination_lat: 'north' })).toBeNull();
        expect(resolveRouteTarget('in_progress', { ...source, destination_address: '   ' })).toBeNull();
        expect(resolveRouteTarget('accepted', { ...source, pickup_address: undefined })).toBeNull();

        expect(
            resolveRouteTarget('accepted', {
                ...source,
                target_lat: '91',
                target_lng: 37.61,
                target_address: 'Target address',
            }),
        ).toBeNull();
        expect(
            resolveRouteTarget('in_progress', {
                ...source,
                target_lat: 55.8,
                target_lng: 37.7,
                target_address: '   ',
            }),
        ).toBeNull();
    });

    it('validates points and freshness without rounding', () => {
        expect(normalizeNavigationPoint('55.123456789', '37.987654321')).toEqual({
            latitude: 55.123456789,
            longitude: 37.987654321,
            lat: '55.123456789',
            lng: '37.987654321',
        });
        expect(normalizeNavigationPoint(-90, 180)).not.toBeNull();
        expect(normalizeNavigationPoint(-90.1, 180)).toBeNull();
        expect(normalizeNavigationPoint(NaN, 37)).toBeNull();
        expect(normalizeNavigationPoint('', 37)).toBeNull();

        const now = Date.parse('2026-05-01T10:00:00.000Z');
        expect(
            isNavigationPositionFresh(
                { updatedAt: '2026-05-01T09:59:00.000Z' },
                now,
                NAVIGATION_POSITION_MAX_AGE_MS,
            ),
        ).toBe(true);
        expect(
            isNavigationPositionFresh(
                { updatedAt: '2026-05-01T09:58:59.000Z' },
                now,
                NAVIGATION_POSITION_MAX_AGE_MS,
            ),
        ).toBe(false);
        expect(isNavigationPositionFresh({ updatedAt: 'not-a-date' }, now)).toBe(false);
        expect(isNavigationPositionFresh(null, now)).toBe(false);
    });
});

describe('route navigation controller with shared geolocation', () => {
    it('restores the driver position from sessionStorage, resolves target address and client-side driver coordinates, and navigates', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-05-01T10:00:00.000Z'));
        const storage = new MemoryStorage({ 'taxi.geo.last': freshStoredPosition });
        const location = { assign: vi.fn() };
        const window = new FakeWindow(location);
        const { document, element, target, button, error } = createNavigationDom();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', window);

        const { navigation } = await loadModules();

        expect(navigation.NAVIGATION_ERROR_MESSAGE).toBe(
            'Недостаточно координат для построения маршрута',
        );

        const controller = navigation.initRouteNavigation(document, {
            window,
            document,
            location,
            navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
            setTimeout,
            clearTimeout,
        });

        expect(controller).not.toBeNull();
        expect(controller.getStatus()).toBe('accepted');
        expect(controller.getTarget()).toMatchObject({
            target: 'pickup',
            latitude: 55.75,
            longitude: 37.61,
            address: 'Pickup Street, 1',
        });
        expect(target.textContent).toBe('Pickup Street, 1');
        expect(element.getAttribute('data-driver-lat')).toBe('55.7558123');
        expect(element.getAttribute('data-driver-lng')).toBe('37.6173123');
        expect(button.disabled).toBe(false);
        expect(error.hidden).toBe(true);

        button.click();

        expect(location.assign).toHaveBeenCalledTimes(1);
        expect(location.assign).toHaveBeenLastCalledWith(
            'yandexnavi://build_route_on_map?lat_to=55.75&lon_to=37.61&lat_from=55.7558123&lon_from=37.6173123',
        );

        vi.advanceTimersByTime(NAVIGATION_FALLBACK_TIMEOUT_MS);
        expect(location.assign).toHaveBeenLastCalledWith(
            'yandexmaps://maps.yandex.ru/?rtext=55.7558123,37.6173123~55.75,37.61&rtt=auto',
        );

        vi.advanceTimersByTime(NAVIGATION_FALLBACK_TIMEOUT_MS);
        expect(location.assign).toHaveBeenLastCalledWith(
            'https://yandex.ru/maps/?rtext=55.7558123,37.6173123~55.75,37.61&rtt=auto',
        );
        expect(location.assign).toHaveBeenCalledTimes(3);

        controller.destroy();
        expect(controller.isDestroyed()).toBe(true);
    });

    it('updates target and hides the control when order status changes through polling', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-05-01T10:00:00.000Z'));
        const storage = new MemoryStorage({ 'taxi.geo.last': freshStoredPosition });
        const location = { assign: vi.fn() };
        const window = new FakeWindow(location);
        const { document, element, target, button } = createNavigationDom();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', window);

        const { navigation } = await loadModules();
        const controller = navigation.initRouteNavigation(document, {
            window,
            document,
            location,
            navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)' },
            setTimeout,
            clearTimeout,
        });

        controller.updateOrder({
            id: 7,
            status: 'in_progress',
            pickup_lat: 55.75,
            pickup_lng: 37.61,
            pickup_address: 'Pickup Street, 1',
            destination_lat: 55.8,
            destination_lng: 37.7,
            destination_address: 'Destination Avenue, 2',
        });

        expect(element.getAttribute('data-status')).toBe('in_progress');
        expect(element.getAttribute('data-target-lat')).toBe('55.8');
        expect(element.getAttribute('data-target-lng')).toBe('37.7');
        expect(element.getAttribute('data-target-address')).toBe('Destination Avenue, 2');
        expect(target.textContent).toBe('Destination Avenue, 2');
        expect(button.disabled).toBe(false);
        expect(controller.getTarget()).toMatchObject({
            target: 'destination',
            address: 'Destination Avenue, 2',
        });

        button.click();
        expect(location.assign).toHaveBeenLastCalledWith(
            'yandexnavi://build_route_on_map?lat_to=55.8&lon_to=37.7&lat_from=55.7558123&lon_from=37.6173123',
        );
        location.assign.mockClear();

        controller.updateOrder({
            id: 7,
            status: 'new',
            pickup_lat: 55.75,
            pickup_lng: 37.61,
            pickup_address: 'Pickup Street, 1',
            destination_lat: 55.8,
            destination_lng: 37.7,
            destination_address: 'Destination Avenue, 2',
        });

        expect(element.hidden).toBe(true);
        expect(button.disabled).toBe(true);

        location.assign.mockClear();
        button.click();
        expect(location.assign).not.toHaveBeenCalled();

        controller.updateOrder({
            id: 7,
            status: 'completed',
            pickup_lat: 55.75,
            pickup_lng: 37.61,
            pickup_address: 'Pickup Street, 1',
            destination_lat: 55.8,
            destination_lng: 37.7,
            destination_address: 'Destination Avenue, 2',
        });
        expect(element.hidden).toBe(true);
        expect(button.disabled).toBe(true);

        controller.destroy();
    });

    it('positions the destination target for in_progress and pickup target for arrived', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-05-01T10:00:00.000Z'));
        const storage = new MemoryStorage({ 'taxi.geo.last': freshStoredPosition });
        vi.stubGlobal('sessionStorage', storage);

        for (const [status, expectedAddress, expectedLat, expectedLng, expectedTarget] of [
            ['accepted', 'Pickup Street, 1', '55.75', '37.61', 'pickup'],
            ['arrived', 'Pickup Street, 1', '55.75', '37.61', 'pickup'],
            ['in_progress', 'Destination Avenue, 2', '55.8', '37.7', 'destination'],
        ]) {
            const location = { assign: vi.fn() };
            const window = new FakeWindow(location);
            vi.stubGlobal('window', window);
            const { document, target, button } = createNavigationDom({
                'data-status': status,
                'data-target-lat': expectedLat,
                'data-target-lng': expectedLng,
                'data-target-address': expectedAddress,
            });
            const { navigation } = await loadModules();
            const controller = navigation.initRouteNavigation(document, {
                window,
                document,
                location,
                navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
                setTimeout,
                clearTimeout,
            });

            expect(controller.getTarget()).toMatchObject({
                target: expectedTarget,
                address: expectedAddress,
                lat: expectedLat,
                lng: expectedLng,
            });
            expect(target.textContent).toBe(expectedAddress);
            expect(button.disabled).toBe(false);

            button.click();
            expect(location.assign).toHaveBeenCalledWith(
                `yandexnavi://build_route_on_map?lat_to=${expectedLat}&lon_to=${expectedLng}&lat_from=55.7558123&lon_from=37.6173123`,
            );

            controller.destroy();
        }
    });

    it('accepts a position from the taxi:geo:position window event and subscribePosition updates', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-05-01T10:00:00.000Z'));
        const storage = new MemoryStorage();
        const location = { assign: vi.fn() };
        const window = new FakeWindow(location);
        const { document, element, button, error } = createNavigationDom();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', window);

        const { geo, navigation } = await loadModules();
        const controller = navigation.initRouteNavigation(document, {
            window,
            document,
            location,
            geolocation: null,
            navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
            setTimeout,
            clearTimeout,
        });

        expect(button.disabled).toBe(true);
        expect(error.hidden).toBe(false);
        expect(error.textContent).toBe(NAVIGATION_ERROR_MESSAGE);

        window.dispatchEvent({
            type: 'taxi:geo:position',
            detail: {
                latitude: 55.7558123,
                longitude: 37.6173123,
                accuracy: 5,
                updatedAt: '2026-05-01T09:59:50.000Z',
            },
        });

        expect(button.disabled).toBe(false);
        expect(error.hidden).toBe(true);
        expect(element.getAttribute('data-driver-lat')).toBe('55.7558123');
        expect(element.getAttribute('data-driver-lng')).toBe('37.6173123');

        const geolocation = {
            watchPosition: vi.fn(() => 5),
            clearWatch: vi.fn(),
        };
        geo.stopGeolocationWatch();
        geo.startGeolocationWatch({ geolocation });
        geolocation.watchPosition.mock.calls[0][0]({
            coords: { latitude: 55.76, longitude: 37.62, accuracy: 3 },
        });

        expect(element.getAttribute('data-driver-lat')).toBe('55.76');
        expect(element.getAttribute('data-driver-lng')).toBe('37.62');

        window.dispatchEvent({
            type: 'taxi:geo:position',
            detail: { latitude: 200, longitude: 37 },
        });
        expect(element.getAttribute('data-driver-lat')).toBe('55.76');

        controller.destroy();
    });

    it('falls back to a fresh watchPosition when shared position is missing or stale', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-05-01T10:00:00.000Z'));

        for (const [label, stored] of [
            ['missing', {}],
            [
                'stale',
                {
                    'taxi.geo.last': JSON.stringify({
                        ...driverPosition,
                        updatedAt: '2026-05-01T09:58:00.000Z',
                    }),
                },
            ],
        ]) {
            const storage = new MemoryStorage(stored);
            const location = { assign: vi.fn() };
            const window = new FakeWindow(location);
            const { document, element, button, error } = createNavigationDom();
            const helper = createGeolocation();
            vi.stubGlobal('sessionStorage', storage);
            vi.stubGlobal('window', window);

            const { navigation } = await loadModules();
            const controller = navigation.initRouteNavigation(document, {
                window,
                document,
                location,
                geolocation: helper.geolocation,
                navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
                setTimeout,
                clearTimeout,
            });

            expect(label).toBeTruthy();
            expect(helper.geolocation.watchPosition).toHaveBeenCalledTimes(1);
            expect(helper.options).toMatchObject({
                enableHighAccuracy: true,
                maximumAge: 0,
            });
            expect(button.disabled).toBe(true);
            expect(error.hidden).toBe(true);
            expect(element.getAttribute('data-driver-lat')).toBeNull();

            helper.emitPosition({
                coords: { latitude: 55.7558123, longitude: 37.6173123, accuracy: 9 },
            });

            expect(button.disabled).toBe(false);
            expect(error.hidden).toBe(true);
            expect(element.getAttribute('data-driver-lat')).toBe('55.7558123');
            expect(element.getAttribute('data-driver-lng')).toBe('37.6173123');
            expect(JSON.parse(storage.getItem('taxi.geo.last'))).toMatchObject({
                latitude: 55.7558123,
                longitude: 37.6173123,
            });

            button.click();
            expect(location.assign).toHaveBeenCalledWith(
                'yandexnavi://build_route_on_map?lat_to=55.75&lon_to=37.61&lat_from=55.7558123&lon_from=37.6173123',
            );

            controller.destroy();
        }
    });

    it('shows the error and performs no route request when geolocation is unavailable or denied', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-05-01T10:00:00.000Z'));
        const storage = new MemoryStorage();
        const location = { assign: vi.fn() };
        const window = new FakeWindow(location);
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', window);

        const unavailableDom = createNavigationDom();
        const { navigation: navUnavailable } = await loadModules();
        const unavailable = navUnavailable.initRouteNavigation(unavailableDom.document, {
            window,
            document: unavailableDom.document,
            location,
            geolocation: null,
            navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
            setTimeout,
            clearTimeout,
        });

        expect(unavailableDom.button.disabled).toBe(true);
        expect(unavailableDom.error.hidden).toBe(false);
        expect(unavailableDom.error.textContent).toBe(NAVIGATION_ERROR_MESSAGE);
        unavailableDom.button.click();
        expect(location.assign).not.toHaveBeenCalled();
        unavailable.destroy();

        const helper = createGeolocation();
        const deniedDom = createNavigationDom();
        const { navigation: navDenied } = await loadModules();
        const denied = navDenied.initRouteNavigation(deniedDom.document, {
            window,
            document: deniedDom.document,
            location,
            geolocation: helper.geolocation,
            navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
            setTimeout,
            clearTimeout,
        });

        expect(deniedDom.button.disabled).toBe(true);
        helper.emitError({ code: 1, message: 'denied' });

        expect(deniedDom.button.disabled).toBe(true);
        expect(deniedDom.error.hidden).toBe(false);
        expect(deniedDom.error.textContent).toBe(NAVIGATION_ERROR_MESSAGE);
        deniedDom.button.click();
        expect(location.assign).not.toHaveBeenCalled();
        denied.destroy();
    });

    it('disables the button and shows the error when the target is missing or invalid', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-05-01T10:00:00.000Z'));
        const storage = new MemoryStorage({ 'taxi.geo.last': freshStoredPosition });
        const location = { assign: vi.fn() };
        const window = new FakeWindow(location);
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', window);

        const invalidCases = [
            { 'data-status': 'accepted', 'data-pickup-lat': '91', 'data-target-lat': '91' },
            { 'data-status': 'accepted', 'data-pickup-lng': 'not-a-number', 'data-target-lng': 'not-a-number' },
            { 'data-status': 'accepted', 'data-pickup-address': '', 'data-target-address': '' },
            { 'data-status': 'in_progress', 'data-destination-lat': '', 'data-target-lat': '' },
            { 'data-status': 'in_progress', 'data-destination-address': '  ', 'data-target-address': '  ' },
            { 'data-status': 'accepted', 'data-target-lat': '91' },
            { 'data-status': 'in_progress', 'data-target-lng': 'not-a-number' },
            { 'data-status': 'accepted', 'data-target-address': '   ' },
            {
                'data-status': 'accepted',
                'data-target-lat': null,
                'data-target-lng': null,
                'data-target-address': null,
            },
        ];

        for (const overrides of invalidCases) {
            const { document, button, error } = createNavigationDom(overrides);
            const { navigation } = await loadModules();
            const controller = navigation.initRouteNavigation(document, {
                window,
                document,
                location,
                geolocation: null,
                navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
                setTimeout,
                clearTimeout,
            });

            expect(button.disabled).toBe(true);
            expect(error.hidden).toBe(false);
            expect(error.textContent).toBe(NAVIGATION_ERROR_MESSAGE);

            location.assign.mockClear();
            button.click();
            expect(location.assign).not.toHaveBeenCalled();

            controller.destroy();
        }
    });

    it('supports a fresh getCurrentPosition fallback without watchPosition', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-05-01T10:00:00.000Z'));
        const storage = new MemoryStorage();
        const location = { assign: vi.fn() };
        const window = new FakeWindow(location);
        const { document, element, button, error } = createNavigationDom();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', window);

        let successCallback = null;
        const geolocation = {
            getCurrentPosition: vi.fn((success) => {
                successCallback = success;
            }),
        };
        const { navigation } = await loadModules();
        const controller = navigation.initRouteNavigation(document, {
            window,
            document,
            location,
            geolocation,
            navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
            setTimeout,
            clearTimeout,
        });

        expect(geolocation.getCurrentPosition).toHaveBeenCalledTimes(1);
        expect(button.disabled).toBe(true);
        expect(error.hidden).toBe(true);

        successCallback({
            coords: { latitude: 55.7558123, longitude: 37.6173123, accuracy: 5 },
        });

        expect(button.disabled).toBe(false);
        expect(error.hidden).toBe(true);
        expect(element.getAttribute('data-driver-lat')).toBe('55.7558123');

        controller.destroy();
    });

    it('waits for a fresh watch position when clicking without a current position', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-05-01T10:00:00.000Z'));
        const storage = new MemoryStorage();
        const location = { assign: vi.fn() };
        const window = new FakeWindow(location);
        const { document, button, error } = createNavigationDom();
        const helper = createGeolocation();
        vi.stubGlobal('sessionStorage', storage);
        vi.stubGlobal('window', window);

        const { navigation } = await loadModules();
        const controller = navigation.initRouteNavigation(document, {
            window,
            document,
            location,
            geolocation: helper.geolocation,
            navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
            setTimeout,
            clearTimeout,
        });

        button.click();
        expect(location.assign).not.toHaveBeenCalled();
        expect(error.hidden).toBe(true);

        helper.emitPosition({
            coords: { latitude: 55.7558123, longitude: 37.6173123, accuracy: 5 },
        });

        expect(location.assign).toHaveBeenCalledTimes(1);
        expect(location.assign).toHaveBeenCalledWith(
            'yandexnavi://build_route_on_map?lat_to=55.75&lon_to=37.61&lat_from=55.7558123&lon_from=37.6173123',
        );

        controller.destroy();
    });
});
