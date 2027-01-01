import { test, expect, type BrowserContext, type Page, type Response } from '@playwright/test';

const KEY_BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:8000';
const NO_KEY_BASE_URL = process.env.PLAYWRIGHT_NO_KEY_BASE_URL || KEY_BASE_URL;
const DEFAULT_PASSWORD = 'password';

function absoluteUrl(baseUrl: string, path: string): string {
    return new URL(path, baseUrl).toString();
}

const EXPECTED_CSP = "default-src 'self'; base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'none'; script-src 'self' https://api-maps.yandex.ru https://yastatic.net; style-src 'self' 'unsafe-inline' https://yastatic.net; img-src 'self' data: blob: https://*.maps.yandex.net https://yandex.ru https://*.yandex.ru https://yastatic.net; connect-src 'self' https://api-maps.yandex.ru https://*.maps.yandex.net https://*.yandex.ru https://yastatic.net; font-src 'self' https://yastatic.net";

const LOCATION_ERROR_MESSAGES = {
    1: 'Доступ к геолокации запрещен. Включите доступ к определению местоположения, чтобы показать вашу позицию.',
    2: 'Не удалось определить местоположение. Проверьте подключение к интернету и попробуйте снова.',
    3: 'Время ожидания геолокации истекло. Попробуйте снова.',
} as const;

async function guardExternalRequests(context: BrowserContext): Promise<void> {
    await context.route('**/*', (route) => {
        const url = new URL(route.request().url());

        if (!['http:', 'https:'].includes(url.protocol)) {
            return route.continue();
        }

        if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') {
            return route.continue();
        }

        return route.abort();
    });
}

async function installGeolocationStub(context: BrowserContext): Promise<void> {
    await context.addInitScript(() => {
        const noGeolocation = new URLSearchParams(window.location.search).has('no_geolocation');
        let lastTimestamp = 0;
        let watchSuccess: ((position: any) => void) | null = null;
        let watchError: ((error: any) => void) | null = null;
        let currentOutcome: any = { type: 'error', code: 2, message: 'unavailable' };
        let watchPositionCalls = 0;
        let clearWatchCalls = 0;
        let getCurrentPositionCalls = 0;

        const nextTimestamp = () => {
            lastTimestamp = Math.max(Date.now(), lastTimestamp + 1);
            return lastTimestamp;
        };

        const errorFor = (code: number) => ({
            code,
            message: code === 1 ? 'denied' : code === 2 ? 'unavailable' : 'timeout',
            PERMISSION_DENIED: 1,
            POSITION_UNAVAILABLE: 2,
            TIMEOUT: 3,
        });

        const positionFor = (latitude: number, longitude: number) => ({
            coords: { latitude, longitude, accuracy: 5 },
            timestamp: nextTimestamp(),
        });

        const geolocation = {
            watchPosition(success: (position: any) => void, error: (value: any) => void) {
                watchPositionCalls += 1;
                watchSuccess = success;
                watchError = error;
                return watchPositionCalls;
            },
            clearWatch() {
                clearWatchCalls += 1;
                watchSuccess = null;
                watchError = null;
            },
            getCurrentPosition(success: (position: any) => void, error: (value: any) => void) {
                getCurrentPositionCalls += 1;
                const outcome = currentOutcome;

                setTimeout(() => {
                    if (outcome?.type === 'success') {
                        success(positionFor(Number(outcome.latitude), Number(outcome.longitude)));
                    } else {
                        error(errorFor(Number(outcome?.code ?? 2)));
                    }
                }, 0);
            },
        };

        (window as any).__testGeo = {
            emitWatchPosition(latitude: number, longitude: number) {
                if (!watchSuccess) {
                    return false;
                }

                watchSuccess(positionFor(latitude, longitude));
                return true;
            },
            emitWatchError(code: number) {
                if (!watchError) {
                    return false;
                }

                watchError(errorFor(code));
                return true;
            },
            setCurrentOutcome(outcome: any) {
                currentOutcome = outcome;
                return true;
            },
            getState() {
                return {
                    hasGeolocation: !noGeolocation,
                    watchPositionCalls,
                    clearWatchCalls,
                    getCurrentPositionCalls,
                    activeWatch: watchSuccess !== null,
                    currentOutcome,
                };
            },
        };

        if (noGeolocation) {
            Object.defineProperty(navigator, 'geolocation', {
                value: undefined,
                configurable: true,
            });
            return;
        }

        Object.defineProperty(navigator, 'geolocation', {
            value: geolocation,
            configurable: true,
        });
    });
}

async function installYmapsStub(context: BrowserContext): Promise<void> {
    await context.addInitScript(() => {
        const testState = { maps: [] as any[] };
        (window as any).__test = testState;

        class Placemark {
            geometry: { getCoordinates: () => number[]; setCoordinates: (next: any) => void };
            properties: { set: (key: any, value?: any) => void; setAll: (values: any) => void; get: (key: string) => any };
            options: { set: (key: any, value?: any) => void; get: (key: string) => any };

            constructor(coords: number[], properties?: Record<string, any>, options?: Record<string, any>) {
                let current = [Number(coords[0]), Number(coords[1])];
                const propertyValues = { ...(properties ?? {}) };
                const optionValues = { ...(options ?? {}) };

                this.geometry = {
                    getCoordinates: () => [...current],
                    setCoordinates: (next: number[]) => {
                        current = [Number(next[0]), Number(next[1])];
                    },
                };
                this.properties = {
                    set: (key: any, value?: any) => {
                        if (key && typeof key === 'object') {
                            Object.assign(propertyValues, key);
                        } else {
                            propertyValues[key] = value;
                        }
                    },
                    setAll: (values: any) => Object.assign(propertyValues, values),
                    get: (key: string) => propertyValues[key],
                };
                this.options = {
                    set: (key: any, value?: any) => {
                        if (key && typeof key === 'object') {
                            Object.assign(optionValues, key);
                        } else {
                            optionValues[key] = value;
                        }
                    },
                    get: (key: string) => optionValues[key],
                };
            }
        }

        class Map {
            container: any;
            events: { add: () => void; remove: () => void };
            geoObjects: { add: (object: any) => void; remove: (object: any) => void };
            controls: Record<string, any>;
            objects: any[] = [];
            setCenterCalls: Array<{ coords: number[]; zoom: number | null }> = [];
            panToCalls: Array<{ coords: number[]; options: Record<string, any> | null }> = [];
            private center: number[];
            private zoom: number;

            constructor(container: any, options: Record<string, any> = {}) {
                this.container = container;
                this.events = { add: () => {}, remove: () => {} };
                this.geoObjects = {
                    add: (object: any) => this.objects.push(object),
                    remove: (object: any) => {
                        const index = this.objects.indexOf(object);
                        if (index >= 0) {
                            this.objects.splice(index, 1);
                        }
                    },
                };
                this.controls = {};
                const center = Array.isArray(options.center) ? options.center : [0, 0];
                this.center = [Number(center[0]), Number(center[1])];
                this.zoom = Number.isFinite(Number(options.zoom)) ? Number(options.zoom) : 12;
                testState.maps.push(this);
            }

            getCenter() {
                return [...this.center];
            }

            getZoom() {
                return this.zoom;
            }

            setCenter(coords: number[], zoom?: number) {
                const next = [Number(coords[0]), Number(coords[1])];
                const normalizedZoom = zoom === undefined || zoom === null ? null : Number(zoom);
                this.setCenterCalls.push({ coords: next, zoom: normalizedZoom });
                this.center = next;

                if (normalizedZoom !== null && Number.isFinite(normalizedZoom)) {
                    this.zoom = normalizedZoom;
                }

                return true;
            }

            panTo(coords: number[], options?: Record<string, any>) {
                const next = [Number(coords[0]), Number(coords[1])];
                this.panToCalls.push({ coords: next, options: options ? { ...options } : null });
                this.center = next;

                if (options?.zoom !== undefined && Number.isFinite(Number(options.zoom))) {
                    this.zoom = Number(options.zoom);
                }

                return true;
            }

            destroy() {
                this.container = null;
            }
        }

        const ymaps = {
            Map,
            Placemark,
            ready(callback: (value: any) => void) {
                callback(ymaps);
            },
            geoObjects: {
                add: () => {},
                remove: () => {},
            },
            geocode: async (request: any) => {
                const reverse = Array.isArray(request);

                return [{
                    address: reverse ? 'Тестовая улица, 1' : String(request),
                    coords: reverse ? [Number(request[0]), Number(request[1])] : [55.77, 37.65],
                }];
            },
        };

        Object.defineProperty(window, 'ymaps', {
            value: ymaps,
            writable: true,
            configurable: true,
        });
    });
}

function trackPageErrors(page: Page): string[] {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    return errors;
}

function assertSecurityHeaders(response: Response | null): void {
    expect(response, 'expected an HTTP response with security headers').not.toBeNull();

    if (!response) {
        throw new Error('Missing HTTP response');
    }

    const headers = response.headers();
    expect(headers['content-security-policy']).toBe(EXPECTED_CSP);
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['permissions-policy']).toBe('geolocation=(self)');
}

async function login(
    page: Page,
    baseUrl: string,
    email: string,
    expectedPath: string,
): Promise<Response> {
    const response = await page.goto(new URL('/login', baseUrl).toString(), {
        waitUntil: 'domcontentloaded',
    });

    expect(response, 'login page should return a response').not.toBeNull();

    if (!response) {
        throw new Error('Login page did not return a response');
    }

    expect(response.status()).toBe(200);
    await expect(page.locator('[data-auth-screen="login"]')).toBeVisible();
    const form = page.locator('[data-auth-form="login"]');
    await form.locator('#email').fill(email);
    await form.locator('#password').fill(DEFAULT_PASSWORD);

    const expectedOrigin = new URL(baseUrl).origin;
    const navigation = page.waitForURL(
        (url) => url.origin === expectedOrigin && url.pathname === expectedPath,
        { timeout: 15000 },
    );

    await form.locator('button[type="submit"]').click();
    await navigation;

    return response;
}

async function waitForMap(page: Page) {
    const map = page.locator('[data-taxi-map][data-taxi-map-initialized="true"]').first();
    await expect(map).toBeVisible();
    return map;
}

async function emitWatchPosition(page: Page, latitude: number, longitude: number): Promise<boolean> {
    return page.evaluate(
        ({ lat, lng }) => (window as any).__testGeo.emitWatchPosition(lat, lng),
        { lat: latitude, lng: longitude },
    );
}

async function emitWatchError(page: Page, code: number): Promise<boolean> {
    return page.evaluate((errorCode) => (window as any).__testGeo.emitWatchError(errorCode), code);
}

async function setCurrentOutcome(page: Page, outcome: Record<string, unknown>): Promise<void> {
    await page.evaluate((value) => (window as any).__testGeo.setCurrentOutcome(value), outcome);
}

async function getGeoState(page: Page): Promise<any> {
    return page.evaluate(() => (window as any).__testGeo.getState());
}

async function markerState(page: Page, markerId: string): Promise<{
    id: string | null;
    coords: number[] | null;
    hintContent: string | null;
    markerIds: string[];
    locationMarkerCount: number;
}> {
    return page.evaluate((id) => {
        const element = document.querySelector('[data-taxi-map]');
        const controller = (element as any)?.__taxiMapController;
        const marker = controller?.getMarker?.(id);
        const coords = marker?.placemark?.geometry?.getCoordinates?.();
        const properties = marker?.placemark?.properties;
        let hintContent: string | null = null;

        if (properties) {
            if (typeof properties.get === 'function') {
                hintContent = properties.get('hintContent') ?? null;
            } else if (properties.data && typeof properties.data === 'object') {
                hintContent = properties.data.hintContent ?? null;
            } else if (properties.hintContent !== undefined) {
                hintContent = properties.hintContent;
            }
        }

        const markers = typeof controller?.getMarkers === 'function'
            ? controller.getMarkers()
            : [];

        return {
            id: marker?.id ?? null,
            coords: Array.isArray(coords) ? [Number(coords[0]), Number(coords[1])] : null,
            hintContent: typeof hintContent === 'string' ? hintContent : null,
            markerIds: markers
                .map((entry: any) => entry?.id)
                .filter((value: unknown): value is string => typeof value === 'string')
                .sort(),
            locationMarkerCount: markers.filter((entry: any) => entry?.id === id).length,
        };
    }, markerId);
}

async function markerCoordinates(page: Page, markerId: string): Promise<number[] | null> {
    return (await markerState(page, markerId)).coords;
}

async function readCsrfToken(page: Page): Promise<string | null> {
    return page.locator('meta[name="csrf-token"]').getAttribute('content');
}

async function waitForActiveWatch(page: Page): Promise<void> {
    await expect.poll(() => page.evaluate(() => (window as any).__testGeo?.getState?.()?.activeWatch === true)).toBe(true);
}

function captureLocationPuts(page: Page): Array<{
    headers: Record<string, string>;
    body: any;
    at: number;
}> {
    const requests: Array<{ headers: Record<string, string>; body: any; at: number }> = [];

    page.on('request', (request) => {
        if (request.method() !== 'PUT') {
            return;
        }

        let pathname = '';

        try {
            pathname = new URL(request.url()).pathname;
        } catch {
            return;
        }

        if (pathname !== '/api/location') {
            return;
        }

        let body: any = null;

        try {
            body = request.postDataJSON();
        } catch {
            body = null;
        }

        requests.push({
            headers: request.headers(),
            body,
            at: Date.now(),
        });
    });

    return requests;
}

function csrfHeader(headers: Record<string, string>): string | undefined {
    return headers['x-csrf-token'] ?? headers['X-CSRF-TOKEN'];
}

async function latestMapState(page: Page): Promise<any> {
    return page.evaluate(() => {
        const maps = (window as any).__test?.maps ?? [];
        const map = maps[maps.length - 1];

        if (!map) {
            return null;
        }

        return {
            center: map.getCenter(),
            zoom: map.getZoom(),
            setCenterCalls: map.setCenterCalls,
            panToCalls: map.panToCalls,
        };
    });
}

test('client location updates marker, recenters after pan and zoom, handles errors, denied and unavailable', async ({ context, page }) => {
    await installGeolocationStub(context);
    await installYmapsStub(context);
    await guardExternalRequests(context);
    const pageErrors = trackPageErrors(page);
    const loginResponse = await login(page, KEY_BASE_URL, 'client-geo@example.test', '/client');
    assertSecurityHeaders(loginResponse);

    await expect(page.locator('[data-client-home]')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    const mapElement = await waitForMap(page);
    await expect(mapElement).toHaveAttribute('data-map-lang', 'ru_RU');
    await expect(mapElement).toHaveAttribute('data-map-key', 'test-map-key');
    const locationButton = page.locator('[data-map-location-button]');
    await expect(locationButton).toHaveAttribute('aria-label', 'Моё местоположение');

    const firstSavedLocation = page.waitForResponse((response) => {
        const url = new URL(response.url());

        return url.pathname === '/api/location' && response.request().method() === 'PUT';
    });
    expect(await emitWatchPosition(page, 55.761111, 37.641111)).toBe(true);
    const savedLocationResponse = await firstSavedLocation;
    expect(savedLocationResponse.ok()).toBe(true);
    const csrfToken = await readCsrfToken(page);
    expect(csrfToken).toBeTruthy();
    expect(csrfHeader(savedLocationResponse.request().headers())).toBe(csrfToken);
    expect(savedLocationResponse.request().postDataJSON()).toEqual({
        latitude: 55.761111,
        longitude: 37.641111,
    });
    await expect.poll(() => markerState(page, 'user-location')).toEqual({
        id: 'user-location',
        coords: [55.761111, 37.641111],
        hintContent: 'Вы здесь',
        markerIds: ['address-pickup', 'user-location'],
        locationMarkerCount: 1,
    });
    const afterWatch = await latestMapState(page);
    expect(afterWatch.setCenterCalls.at(-1)?.coords).toEqual([55.761111, 37.641111]);

    const locationError = page.locator('[data-location-error]').first();
    expect(await emitWatchError(page, 1)).toBe(true);
    await expect(locationError).toBeVisible();
    await expect(locationError).toHaveAttribute('role', 'alert');
    await expect(locationError).toHaveText(LOCATION_ERROR_MESSAGES[1]);
    await expect.poll(() => markerState(page, 'user-location')).toEqual({
        id: 'user-location',
        coords: [55.761111, 37.641111],
        hintContent: 'Вы здесь',
        markerIds: ['address-pickup', 'user-location'],
        locationMarkerCount: 1,
    });
    const afterDenied = await latestMapState(page);
    expect(afterDenied.center).toEqual([55.761111, 37.641111]);

    await page.evaluate(() => {
        const map = (window as any).__test.maps.at(-1);
        map.panTo([55.79, 37.69], { zoom: 15 });
        map.setCenter([55.80, 37.70], 17);
    });
    const afterManualPan = await latestMapState(page);
    expect(afterManualPan.center).toEqual([55.80, 37.70]);
    expect(afterManualPan.zoom).toBe(17);
    expect(afterManualPan.panToCalls).toHaveLength(1);

    await setCurrentOutcome(page, {
        type: 'success',
        latitude: 55.771234,
        longitude: 37.651234,
    });
    await locationButton.click();
    await expect.poll(() => markerCoordinates(page, 'user-location')).toEqual([55.771234, 37.651234]);
    await expect.poll(() => locationButton.getAttribute('aria-busy')).toBeNull();
    const afterButton = await latestMapState(page);
    expect(afterButton.setCenterCalls.at(-1)).toEqual({
        coords: [55.771234, 37.651234],
        zoom: 17,
    });

    for (const [code, message] of Object.entries(LOCATION_ERROR_MESSAGES)) {
        await setCurrentOutcome(page, { type: 'error', code: Number(code) });
        await locationButton.click();
        await expect(locationError).toBeVisible();
        await expect(locationError).toHaveText(message);
        await expect.poll(() => locationButton.getAttribute('aria-busy')).toBeNull();
        await expect.poll(() => markerCoordinates(page, 'user-location')).toEqual([55.771234, 37.651234]);
    }

    await setCurrentOutcome(page, {
        type: 'success',
        latitude: 55.782345,
        longitude: 37.662345,
    });
    await locationButton.click();
    await expect.poll(() => markerCoordinates(page, 'user-location')).toEqual([55.782345, 37.662345]);
    await expect(locationError).toBeHidden();
    await expect.poll(() => locationButton.getAttribute('aria-busy')).toBeNull();

    await page.evaluate(() => sessionStorage.clear());
    const reloadResponse = await page.reload({ waitUntil: 'domcontentloaded' });
    expect(reloadResponse?.status()).toBe(200);
    assertSecurityHeaders(reloadResponse);
    await expect(page.locator('[data-client-home]')).toBeVisible();
    await waitForMap(page);
    expect(await emitWatchError(page, 1)).toBe(true);
    await expect(locationError).toBeVisible();
    await expect(locationError).toHaveText(LOCATION_ERROR_MESSAGES[1]);
    await expect(page.locator('[data-address-form]')).toHaveAttribute('data-address-geolocation', 'manual');
    await expect(page.locator('[data-address-geolocation-status]')).toHaveText(
        'Определение местоположения недоступно. Введите адрес посадки вручную.',
    );
    await expect(page.locator('[data-address-input="pickup"]')).toBeFocused();
    await expect(page.locator('[data-address-input="pickup"]')).toHaveValue('');
    await expect(page.locator('[data-address-lat="pickup"]')).toHaveValue('');
    await expect(page.locator('[data-address-lng="pickup"]')).toHaveValue('');

    const noGeoResponse = await page.goto(
        new URL('/client?no_geolocation=1', KEY_BASE_URL).toString(),
        { waitUntil: 'domcontentloaded' },
    );
    expect(noGeoResponse?.status()).toBe(200);
    assertSecurityHeaders(noGeoResponse);
    await expect(page.locator('[data-client-home]')).toBeVisible();
    await expect(locationError).toBeVisible();
    await expect(locationError).toHaveText('Геолокация недоступна или не поддерживается этим браузером.');
    await expect(page.locator('[data-address-form]')).toHaveAttribute('data-address-geolocation', 'manual');
    await expect(page.locator('[data-address-geolocation-status]')).toHaveText(
        'Определение местоположения недоступно. Введите адрес посадки вручную.',
    );
    await expect(page.locator('[data-address-input="pickup"]')).toBeFocused();
    expect(await getGeoState(page)).toMatchObject({
        hasGeolocation: false,
        watchPositionCalls: 0,
        getCurrentPositionCalls: 0,
    });
    expect(pageErrors).toEqual([]);
});

test('client location throttles rapid updates, coalesces latest coordinates and keeps CSRF/body valid', async ({ context, page }) => {
    await installGeolocationStub(context);
    await installYmapsStub(context);
    await guardExternalRequests(context);
    const pageErrors = trackPageErrors(page);
    const loginResponse = await login(page, KEY_BASE_URL, 'client-geo@example.test', '/client');
    assertSecurityHeaders(loginResponse);

    await expect(page.locator('[data-client-home]')).toBeVisible();
    await waitForMap(page);
    await waitForActiveWatch(page);
    const csrfToken = await readCsrfToken(page);
    expect(csrfToken).toBeTruthy();
    const locationRequests = captureLocationPuts(page);

    const firstSaved = page.waitForResponse((response) => {
        const url = new URL(response.url());

        return url.pathname === '/api/location' && response.request().method() === 'PUT';
    });
    expect(await emitWatchPosition(page, 55.731111, 37.631111)).toBe(true);
    const firstResponse = await firstSaved;
    expect(firstResponse.ok()).toBe(true);
    expect(csrfHeader(firstResponse.request().headers())).toBe(csrfToken);
    expect(firstResponse.request().postDataJSON()).toEqual({
        latitude: 55.731111,
        longitude: 37.631111,
    });
    await expect.poll(() => markerState(page, 'user-location')).toEqual({
        id: 'user-location',
        coords: [55.731111, 37.631111],
        hintContent: 'Вы здесь',
        markerIds: ['address-pickup', 'user-location'],
        locationMarkerCount: 1,
    });

    const secondSaved = page.waitForResponse((response) => {
        const url = new URL(response.url());

        return url.pathname === '/api/location' && response.request().method() === 'PUT';
    }, { timeout: 10000 });

    expect(await emitWatchPosition(page, 55.732222, 37.632222)).toBe(true);
    expect(await emitWatchPosition(page, 55.733333, 37.633333)).toBe(true);
    await expect.poll(() => markerState(page, 'user-location')).toEqual({
        id: 'user-location',
        coords: [55.733333, 37.633333],
        hintContent: 'Вы здесь',
        markerIds: ['address-pickup', 'user-location'],
        locationMarkerCount: 1,
    });

    await page.waitForTimeout(400);
    expect(locationRequests).toHaveLength(1);

    const secondResponse = await secondSaved;
    expect(secondResponse.ok()).toBe(true);
    expect(csrfHeader(secondResponse.request().headers())).toBe(csrfToken);
    expect(secondResponse.request().postDataJSON()).toEqual({
        latitude: 55.733333,
        longitude: 37.633333,
    });
    expect(locationRequests).toHaveLength(2);
    expect(locationRequests[1]!.at - locationRequests[0]!.at).toBeGreaterThanOrEqual(4000);
    await expect.poll(() => markerState(page, 'user-location')).toEqual({
        id: 'user-location',
        coords: [55.733333, 37.633333],
        hintContent: 'Вы здесь',
        markerIds: ['address-pickup', 'user-location'],
        locationMarkerCount: 1,
    });
    expect(pageErrors).toEqual([]);
});

test('client real browser geolocation permission shows marker, centers and saves location with CSRF', async ({ context, page }) => {
    await installYmapsStub(context);
    await guardExternalRequests(context);
    const origin = new URL(KEY_BASE_URL).origin;
    const latitude = 55.741111;
    const longitude = 37.621111;
    await context.grantPermissions(['geolocation'], { origin });
    await context.setGeolocation({ latitude, longitude });
    const pageErrors = trackPageErrors(page);
    const locationRequests = captureLocationPuts(page);
    const loginResponse = await login(page, KEY_BASE_URL, 'client-geo@example.test', '/client');
    assertSecurityHeaders(loginResponse);

    await expect(page.locator('[data-client-home]')).toBeVisible();
    await waitForMap(page);
    const csrfToken = await readCsrfToken(page);
    expect(csrfToken).toBeTruthy();

    await expect.poll(() => locationRequests.length, { timeout: 15000 }).toBeGreaterThan(0);
    await expect.poll(() => markerState(page, 'user-location'), { timeout: 15000 }).toEqual({
        id: 'user-location',
        coords: [latitude, longitude],
        hintContent: 'Вы здесь',
        markerIds: ['address-pickup', 'user-location'],
        locationMarkerCount: 1,
    });
    const savedRequest = locationRequests[0]!;
    expect(csrfHeader(savedRequest.headers)).toBe(csrfToken);
    expect(savedRequest.body).toEqual({ latitude, longitude });
    const mapState = await latestMapState(page);
    expect(mapState.center).toEqual([latitude, longitude]);
    expect(mapState.setCenterCalls.at(-1)?.coords).toEqual([latitude, longitude]);
    expect(pageErrors).toEqual([]);
});

test('client without API key shows configuration error and location button does not request geolocation', async ({ context, page }) => {
    await installGeolocationStub(context);
    await guardExternalRequests(context);
    const pageErrors = trackPageErrors(page);
    const loginResponse = await login(page, NO_KEY_BASE_URL, 'client-nokey@example.test', '/client');
    assertSecurityHeaders(loginResponse);

    await expect(page.locator('[data-client-home]')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    const configurationError = page.locator('[data-map-error="configuration"]');
    await expect(configurationError).toBeVisible();
    await expect(configurationError).toHaveText(
        'API ключ Yandex Maps не настроен. Установите YANDEX_MAPS_API_KEY в .env.',
    );
    await expect(page.locator('[data-taxi-map]')).toHaveCount(0);
    const locationButton = page.locator('[data-map-location-button]');
    await expect(locationButton).toHaveAttribute('aria-label', 'Моё местоположение');

    await setCurrentOutcome(page, {
        type: 'success',
        latitude: 55.771234,
        longitude: 37.651234,
    });
    await locationButton.click();
    const buttonError = page.locator('[data-location-map-error="configuration"]');
    await expect(buttonError).toBeVisible();
    await expect(buttonError).toHaveAttribute('role', 'alert');
    await expect(buttonError).toHaveText(
        'API ключ Yandex Maps не настроен. Установите YANDEX_MAPS_API_KEY в .env.',
    );
    await expect.poll(() => locationButton.getAttribute('aria-busy')).toBeNull();
    expect(await getGeoState(page)).toMatchObject({
        hasGeolocation: true,
        watchPositionCalls: 1,
        getCurrentPositionCalls: 0,
    });
    expect(pageErrors).toEqual([]);
});

test('client creates an order, redirects to active order and home redirect restores active order', async ({ context, page }) => {
    await installGeolocationStub(context);
    await installYmapsStub(context);
    await guardExternalRequests(context);
    const pageErrors = trackPageErrors(page);
    const loginResponse = await login(page, KEY_BASE_URL, 'client-order@example.test', '/client');
    assertSecurityHeaders(loginResponse);

    await expect(page.locator('[data-client-home]')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await waitForMap(page);
    const orderPanel = page.locator('[data-order-panel]');
    await expect(orderPanel).toHaveAttribute('data-order-state', 'empty');
    await expect(orderPanel).toHaveAttribute('data-order-id', '');

    const savedLocation = page.waitForResponse((response) => {
        const url = new URL(response.url());

        return url.pathname === '/api/location' && response.request().method() === 'PUT';
    });
    expect(await emitWatchPosition(page, 55.7558, 37.6173)).toBe(true);
    expect((await savedLocation).ok()).toBe(true);
    await expect(page.locator('[data-address-input="pickup"]')).toHaveValue('Тестовая улица, 1');
    await expect(page.locator('[data-address-field="pickup"]')).toHaveAttribute('data-address-source', 'geolocation');
    await expect(page.locator('[data-address-field="pickup"]')).toHaveAttribute('data-address-state', 'ready');
    expect(Number(await page.locator('[data-address-lat="pickup"]').inputValue())).toBeCloseTo(55.7558, 5);
    expect(Number(await page.locator('[data-address-lng="pickup"]').inputValue())).toBeCloseTo(37.6173, 5);

    const destinationInput = page.locator('[data-address-input="destination"]');
    await destinationInput.fill('Тестовый проспект, 2');
    await destinationInput.blur();
    await expect.poll(async () => Number(await page.locator('[data-address-lat="destination"]').inputValue()))
        .toBeCloseTo(55.77, 5);
    expect(Number(await page.locator('[data-address-lng="destination"]').inputValue())).toBeCloseTo(37.65, 5);
    await expect(page.locator('[data-address-field="destination"]')).toHaveAttribute('data-address-state', 'ready');

    let capturedOrderResponse: { status: number; body: any; postData: any } | null = null;
    await page.route(
        (url) => url.pathname === '/api/orders',
        async (route) => {
            if (route.request().method() !== 'POST') {
                await route.continue();
                return;
            }

            const response = await route.fetch();
            const bodyText = await response.body();
            capturedOrderResponse = {
                status: response.status(),
                body: JSON.parse(bodyText.toString()),
                postData: route.request().postDataJSON(),
            };
            await route.fulfill({ response, body: bodyText });
        },
    );
    const activeNavigation = page.waitForResponse((response) => {
        const url = new URL(response.url());

        return response.request().isNavigationRequest() && url.pathname === '/client/orders/active';
    });
    const activeUrl = page.waitForURL((url) => url.pathname === '/client/orders/active');
    await page.locator('button[data-address-submit]').click();

    const activeResponse = await activeNavigation;
    await activeUrl;
    expect(capturedOrderResponse, 'expected the order creation response').not.toBeNull();

    if (!capturedOrderResponse) {
        throw new Error('Order creation response was not captured');
    }

    expect(capturedOrderResponse.status).toBe(201);
    const submitted = capturedOrderResponse.postData;
    expect(submitted.pickup_address).toBe('Тестовая улица, 1');
    expect(submitted.destination_address).toBe('Тестовый проспект, 2');
    expect(Number(submitted.pickup_lat)).toBeCloseTo(55.7558, 5);
    expect(Number(submitted.pickup_lng)).toBeCloseTo(37.6173, 5);
    expect(Number(submitted.destination_lat)).toBeCloseTo(55.77, 5);
    expect(Number(submitted.destination_lng)).toBeCloseTo(37.65, 5);
    const createdOrder = capturedOrderResponse.body;
    expect(createdOrder).toMatchObject({
        status: 'new',
        pickup_address: 'Тестовая улица, 1',
        destination_address: 'Тестовый проспект, 2',
    });
    expect(createdOrder.id).toBeTruthy();

    expect(activeResponse.status()).toBe(200);
    assertSecurityHeaders(activeResponse);
    await expect(page.locator('[data-client-active-order-page]')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await expect(page.locator('[data-map-location-button]')).toHaveAttribute('aria-label', 'Моё местоположение');
    await expect(page.locator('[data-order-panel]')).toHaveAttribute('data-order-state', 'active');
    await expect(page.locator('[data-order-panel]')).toHaveAttribute('data-order-id', String(createdOrder.id));
    await expect(page.locator('[data-order-status]')).toHaveAttribute('data-order-status', 'new');
    await expect(page.locator('[data-order-status]')).toHaveText('Новый');
    await expect(page.locator('[data-order-pickup-address]')).toHaveText('Тестовая улица, 1');
    await expect(page.locator('[data-order-destination-address]')).toHaveText('Тестовый проспект, 2');
    await waitForMap(page);
    const activeMap = await latestMapState(page);
    expect(activeMap.center).toEqual([55.7558, 37.6173]);

    const activeApiResponse = await page.request.get(
        new URL('/api/orders/active', KEY_BASE_URL).toString(),
        { headers: { Accept: 'application/json' } },
    );
    expect(activeApiResponse.status()).toBe(200);
    const activeApiJson = await activeApiResponse.json();
    expect(activeApiJson.order).toMatchObject({
        id: createdOrder.id,
        status: 'new',
        pickup_address: 'Тестовая улица, 1',
        destination_address: 'Тестовый проспект, 2',
    });

    const redirectingHomeResponse = page.waitForResponse((response) => {
        const url = new URL(response.url());

        return response.request().isNavigationRequest()
            && response.request().method() === 'GET'
            && url.pathname === '/client';
    });
    const finalActiveResponse = page.waitForResponse((response) => {
        const url = new URL(response.url());

        return response.request().isNavigationRequest()
            && response.request().method() === 'GET'
            && url.pathname === '/client/orders/active';
    });
    await page.goto(new URL('/client', KEY_BASE_URL).toString(), {
        waitUntil: 'domcontentloaded',
    });
    const homeRedirectResponse = await redirectingHomeResponse;
    expect(homeRedirectResponse.status()).toBe(302);
    expect(new URL(homeRedirectResponse.headers().location).pathname).toBe('/client/orders/active');
    const activeAfterHomeResponse = await finalActiveResponse;
    expect(activeAfterHomeResponse.status()).toBe(200);
    assertSecurityHeaders(activeAfterHomeResponse);
    await expect(page).toHaveURL(absoluteUrl(KEY_BASE_URL, '/client/orders/active'));
    await expect(page.locator('[data-order-panel]')).toHaveAttribute('data-order-id', String(createdOrder.id));
    await expect(page.locator('[data-order-status]')).toHaveText('Новый');
    expect(pageErrors).toEqual([]);
});

test('driver toggles online and offline with real requests, DOM state, events and persisted reload', async ({ context, page }) => {
    await installGeolocationStub(context);
    await installYmapsStub(context);
    await guardExternalRequests(context);
    const pageErrors = trackPageErrors(page);
    const loginResponse = await login(page, KEY_BASE_URL, 'driver-online@example.test', '/driver');
    assertSecurityHeaders(loginResponse);

    await expect(page.locator('[data-driver-home]')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await waitForMap(page);
    await expect(page.locator('[data-map-location-button]')).toHaveAttribute('aria-label', 'Моё местоположение');
    await expect(page.locator('[data-driver-profile-link]')).toBeVisible();

    const onlineState = page.locator('[data-driver-online-state]');
    const onlineForm = page.locator('[data-driver-online-form="online"]');
    const offlineForm = page.locator('[data-driver-online-form="offline"]');
    await expect(onlineState).toHaveAttribute('data-driver-online-state', 'offline');
    await expect(onlineState).toHaveText('Offline');
    await expect(onlineForm).toHaveAttribute('action', absoluteUrl(KEY_BASE_URL, '/driver/online'));
    await expect(offlineForm).toHaveAttribute('action', absoluteUrl(KEY_BASE_URL, '/driver/offline'));
    await expect(onlineForm).toBeVisible();
    await expect(onlineForm.locator('button[type="submit"]')).toBeEnabled();
    await expect(offlineForm).toBeHidden();
    await expect(offlineForm.locator('button[type="submit"]')).toBeDisabled();

    await page.evaluate(() => {
        (window as any).__driverOnlineEvents = [];
        window.addEventListener('driver:online-change', (event: Event) => {
            (window as any).__driverOnlineEvents.push((event as CustomEvent).detail);
        });
    });
    const onlineRequest = page.waitForResponse((response) => {
        const url = new URL(response.url());

        return url.pathname === '/driver/online' && response.request().method() === 'POST';
    });
    await onlineForm.locator('button[type="submit"]').click();
    const onlineResponse = await onlineRequest;
    expect(onlineResponse.status()).toBe(200);
    expect(await onlineResponse.json()).toEqual({ is_online: true });
    await expect(onlineState).toHaveAttribute('data-driver-online-state', 'online');
    await expect(onlineState).toHaveText('Online');
    await expect(onlineForm).toBeHidden();
    await expect(onlineForm.locator('button[type="submit"]')).toBeDisabled();
    await expect(offlineForm).toBeVisible();
    await expect(offlineForm.locator('button[type="submit"]')).toBeEnabled();
    await expect.poll(async () => (await page.evaluate(() => (window as any).__driverOnlineEvents)).length)
        .toBeGreaterThan(0);
    const onlineEvents = await page.evaluate(() => (window as any).__driverOnlineEvents);
    expect(onlineEvents).toEqual(expect.arrayContaining([{ isOnline: true }]));
    expect(onlineEvents.every((event: any) => event?.isOnline === true)).toBe(true);

    const reloadResponse = await page.reload({ waitUntil: 'domcontentloaded' });
    expect(reloadResponse?.status()).toBe(200);
    assertSecurityHeaders(reloadResponse);
    await expect(page.locator('[data-driver-home]')).toBeVisible();
    await waitForMap(page);
    await expect(onlineState).toHaveAttribute('data-driver-online-state', 'online');
    await expect(onlineForm).toBeHidden();
    await expect(offlineForm).toBeVisible();

    await page.evaluate(() => {
        (window as any).__driverOnlineEvents = [];
        window.addEventListener('driver:online-change', (event: Event) => {
            (window as any).__driverOnlineEvents.push((event as CustomEvent).detail);
        });
    });
    const offlineRequest = page.waitForResponse((response) => {
        const url = new URL(response.url());

        return url.pathname === '/driver/offline' && response.request().method() === 'POST';
    });
    await offlineForm.locator('button[type="submit"]').click();
    const offlineResponse = await offlineRequest;
    expect(offlineResponse.status()).toBe(200);
    expect(await offlineResponse.json()).toEqual({ is_online: false });
    await expect(onlineState).toHaveAttribute('data-driver-online-state', 'offline');
    await expect(onlineState).toHaveText('Offline');
    await expect(onlineForm).toBeVisible();
    await expect(onlineForm.locator('button[type="submit"]')).toBeEnabled();
    await expect(offlineForm).toBeHidden();
    await expect(offlineForm.locator('button[type="submit"]')).toBeDisabled();
    await expect.poll(async () => (await page.evaluate(() => (window as any).__driverOnlineEvents)).length)
        .toBeGreaterThan(0);
    const offlineEvents = await page.evaluate(() => (window as any).__driverOnlineEvents);
    expect(offlineEvents).toEqual(expect.arrayContaining([{ isOnline: false }]));
    expect(offlineEvents.every((event: any) => event?.isOnline === false)).toBe(true);
    expect(pageErrors).toEqual([]);
});

test('driver transitions accepted order through arrival, start and completion with real forms and navigation', async ({ context, page }) => {
    await installGeolocationStub(context);
    await installYmapsStub(context);
    await guardExternalRequests(context);
    const pageErrors = trackPageErrors(page);
    const loginResponse = await login(page, KEY_BASE_URL, 'driver-orders@example.test', '/driver/orders/active');
    assertSecurityHeaders(loginResponse);

    await expect(page.locator('[data-driver-active-order-page]')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await expect(page.locator('[data-map-location-button]')).toHaveAttribute('aria-label', 'Моё местоположение');
    const orderPanel = page.locator('[data-order-panel]');
    const orderId = await orderPanel.getAttribute('data-order-id');
    expect(orderId).toMatch(/^\d+$/);
    await expect(orderPanel).toHaveAttribute('data-order-state', 'active');
    await expect(page.locator('[data-order-status]')).toHaveAttribute('data-order-status', 'accepted');
    await expect(page.locator('[data-order-status]')).toHaveText('Принят');
    await waitForMap(page);
    await expect.poll(() => markerCoordinates(page, 'order-client')).toEqual([55.7501, 37.6001]);
    const acceptedMap = await latestMapState(page);
    expect(acceptedMap.center).toEqual([55.7558, 37.6173]);

    const routeNavigation = page.locator('[data-route-navigation]');
    await expect(routeNavigation).toBeVisible();
    await expect(routeNavigation).toHaveAttribute('aria-label', 'Маршрут в навигаторе');
    await expect(routeNavigation).toHaveAttribute('data-status', 'accepted');
    await expect(routeNavigation).toHaveAttribute('data-route-status', 'accepted');
    await expect(routeNavigation).toHaveAttribute('data-pickup-address', 'Pickup Street, 1');
    await expect(routeNavigation).toHaveAttribute('data-destination-address', 'Destination Avenue, 2');
    await expect(routeNavigation).toHaveAttribute('data-target-address', 'Pickup Street, 1');
    expect(Number(await routeNavigation.getAttribute('data-target-lat'))).toBeCloseTo(55.7558, 4);
    expect(Number(await routeNavigation.getAttribute('data-target-lng'))).toBeCloseTo(37.6173, 4);
    await expect(page.locator('[data-route-navigation-target]')).toHaveText('Pickup Street, 1');
    await expect(routeNavigation.getByText('Цель маршрута', { exact: true })).toBeVisible();
    await expect(page.locator('[data-route-navigation-button]')).toHaveText('Маршрут в навигаторе');

    const arriveForm = page.locator('[data-order-arrive-form]');
    await expect(arriveForm).toBeVisible();
    await expect(arriveForm).toHaveAttribute('action', absoluteUrl(KEY_BASE_URL, `/driver/orders/${orderId}/arrive`));
    await expect(page.locator('[data-order-start-form]')).toHaveCount(0);
    await expect(page.locator('[data-order-complete-form]')).toHaveCount(0);

    const arriveRequest = page.waitForResponse((response) => {
        const url = new URL(response.url());

        return url.pathname === `/driver/orders/${orderId}/arrive` && response.request().method() === 'POST';
    });
    await arriveForm.locator('button[type="submit"]').click();
    const arriveResponse = await arriveRequest;
    expect(arriveResponse.status()).toBe(200);
    expect(await arriveResponse.json()).toEqual({ status: 'arrived' });
    await expect(page.locator('[data-order-status]')).toHaveAttribute('data-order-status', 'arrived');
    await expect(page.locator('[data-order-status]')).toHaveText('Водитель прибыл');
    await expect(arriveForm).toBeHidden();
    await expect(arriveForm.locator('button[type="submit"]')).toBeDisabled();

    const arrivedReload = await page.reload({ waitUntil: 'domcontentloaded' });
    expect(arrivedReload?.status()).toBe(200);
    assertSecurityHeaders(arrivedReload);
    await expect(page.locator('[data-order-status]')).toHaveAttribute('data-order-status', 'arrived');
    await expect(page.locator('[data-order-status]')).toHaveText('Водитель прибыл');
    await expect(page.locator('[data-order-arrive-form]')).toHaveCount(0);
    const startForm = page.locator('[data-order-start-form]');
    await expect(startForm).toBeVisible();
    await expect(startForm).toHaveAttribute('action', absoluteUrl(KEY_BASE_URL, `/driver/orders/${orderId}/start`));
    await expect(page.locator('[data-route-navigation-target]')).toHaveText('Pickup Street, 1');
    await waitForMap(page);

    const startRequest = page.waitForResponse((response) => {
        const url = new URL(response.url());

        return url.pathname === `/driver/orders/${orderId}/start` && response.request().method() === 'POST';
    });
    await page.locator('[data-order-start-button]').click();
    const startResponse = await startRequest;
    expect(startResponse.status()).toBe(200);
    expect(await startResponse.json()).toEqual({ status: 'in_progress' });
    await expect(page.locator('[data-order-status]')).toHaveAttribute('data-order-status', 'in_progress');
    await expect(page.locator('[data-order-status]')).toHaveText('Поездка идёт');
    await expect(startForm).toBeHidden();
    await expect(startForm.locator('button[type="submit"]')).toBeDisabled();
    await expect(page.locator('[data-order-complete-form]')).toHaveCount(0);

    const progressReload = await page.reload({ waitUntil: 'domcontentloaded' });
    expect(progressReload?.status()).toBe(200);
    assertSecurityHeaders(progressReload);
    await expect(page.locator('[data-order-status]')).toHaveAttribute('data-order-status', 'in_progress');
    await expect(page.locator('[data-order-status]')).toHaveText('Поездка идёт');
    await expect(page.locator('[data-order-start-form]')).toHaveCount(0);
    const completeForm = page.locator('[data-order-complete-form]');
    await expect(completeForm).toBeVisible();
    await expect(completeForm).toHaveAttribute('action', absoluteUrl(KEY_BASE_URL, `/driver/orders/${orderId}/complete`));
    const inProgressNavigation = page.locator('[data-route-navigation]');
    await expect(inProgressNavigation).toBeVisible();
    await expect(inProgressNavigation).toHaveAttribute('data-status', 'in_progress');
    await expect(inProgressNavigation).toHaveAttribute('data-route-status', 'in_progress');
    await expect(inProgressNavigation).toHaveAttribute('data-target-address', 'Destination Avenue, 2');
    expect(Number(await inProgressNavigation.getAttribute('data-target-lat'))).toBeCloseTo(55.76, 4);
    expect(Number(await inProgressNavigation.getAttribute('data-target-lng'))).toBeCloseTo(37.63, 4);
    await expect(page.locator('[data-route-navigation-target]')).toHaveText('Destination Avenue, 2');
    await expect(inProgressNavigation.getByText('Цель маршрута', { exact: true })).toBeVisible();
    await expect(page.locator('[data-route-navigation-button]')).toHaveText('Маршрут в навигаторе');
    await waitForMap(page);

    let capturedCompleteResponse: { status: number; body: any } | null = null;
    await page.route(
        (url) => url.pathname === `/driver/orders/${orderId}/complete`,
        async (route) => {
            if (route.request().method() !== 'POST') {
                await route.continue();
                return;
            }

            const response = await route.fetch();
            const bodyText = await response.body();
            capturedCompleteResponse = {
                status: response.status(),
                body: JSON.parse(bodyText.toString()),
            };
            await route.fulfill({ response, body: bodyText });
        },
    );
    const redirectToHome = page.waitForURL((url) => url.pathname === '/driver', { timeout: 10000 });
    await page.locator('[data-order-complete-button]').click();
    await redirectToHome;
    expect(capturedCompleteResponse, 'expected the complete-order response').not.toBeNull();

    if (!capturedCompleteResponse) {
        throw new Error('Complete-order response was not captured');
    }

    expect(capturedCompleteResponse.status).toBe(200);
    expect(capturedCompleteResponse.body).toEqual({ status: 'completed', redirect: '/driver' });
    await expect(page.locator('[data-driver-home]')).toBeVisible();

    const afterCompleteResponse = await page.request.get(
        new URL('/api/orders/active', KEY_BASE_URL).toString(),
        { headers: { Accept: 'application/json' } },
    );
    expect(afterCompleteResponse.status()).toBe(200);
    const afterCompleteJson = await afterCompleteResponse.json();
    expect(afterCompleteJson.order).toBeNull();
    expect(pageErrors).toEqual([]);
});

test('registration validates in Russian, rejects duplicates and redirects to role home', async ({ browser, context, page }) => {
    await installGeolocationStub(context);
    await installYmapsStub(context);
    await guardExternalRequests(context);
    const pageErrors = trackPageErrors(page);
    const registerResponse = await page.goto(new URL('/register', KEY_BASE_URL).toString(), {
        waitUntil: 'domcontentloaded',
    });
    expect(registerResponse?.status()).toBe(200);
    assertSecurityHeaders(registerResponse);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await expect(page.locator('[data-auth-screen="register"]')).toBeVisible();
    const form = page.locator('[data-auth-form="register"]');
    await expect(form).toHaveAttribute('action', absoluteUrl(KEY_BASE_URL, '/register'));
    await expect(form.locator('#role option[value="client"]')).toHaveCount(1);
    await expect(form.locator('#role option[value="driver"]')).toHaveCount(1);
    await form.evaluate((element) => {
        (element as HTMLFormElement).noValidate = true;
    });

    await form.locator('#name').fill('');
    await form.locator('#email').fill('not-an-email');
    await form.locator('#role').evaluate((select) => {
        const option = document.createElement('option');
        option.value = 'admin';
        option.textContent = 'admin';
        (select as HTMLSelectElement).appendChild(option);
    });
    await form.locator('#role').selectOption('admin');
    await form.locator('#password').fill('short');
    await form.locator('#password_confirmation').fill('different');
    await form.locator('button[type="submit"]').click();

    const validationErrors = form.locator('[data-validation-errors]');
    await expect(validationErrors).toBeVisible();
    await expect(page).toHaveURL(new URL('/register', KEY_BASE_URL).toString());
    await expect(validationErrors.locator('li')).toHaveCount(5);
    expect(await validationErrors.locator('li').allTextContents()).toEqual(expect.arrayContaining([
        'Поле обязательно для заполнения',
        'Укажите правильный адрес электронной почты',
        'Поле должно содержать не меньше 8 символов',
        'Поле подтверждения не совпадает с полем',
        'Выбранное значение недопустимо',
    ]));

    await form.locator('#name').fill('Duplicate Client');
    await form.locator('#email').fill('client-geo@example.test');
    await form.locator('#role').selectOption('client');
    await form.locator('#password').fill('password123');
    await form.locator('#password_confirmation').fill('password123');
    await form.locator('button[type="submit"]').click();
    await expect(validationErrors.locator('li')).toHaveCount(1);
    await expect(validationErrors.locator('li')).toHaveText('Это значение уже используется');
    await expect(page).toHaveURL(new URL('/register', KEY_BASE_URL).toString());

    await form.locator('#email').fill('new-client@example.test');
    await form.locator('#role').selectOption('client');
    await form.locator('#password').fill('password123');
    await form.locator('#password_confirmation').fill('password123');
    const clientRedirect = page.waitForURL((url) => url.pathname === '/client');
    await form.locator('button[type="submit"]').click();
    await clientRedirect;
    await expect(page.locator('[data-client-home]')).toBeVisible();
    await expect(page.locator('[data-user-role="client"]')).toBeVisible();
    await expect(page.locator('[data-flash="success"]')).toContainText('Регистрация прошла успешно.');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await waitForMap(page);
    await expect(page.locator('[data-map-location-button]')).toHaveAttribute('aria-label', 'Моё местоположение');
    expect(pageErrors).toEqual([]);

    const driverContext = await browser.newContext();
    try {
        await installGeolocationStub(driverContext);
        await installYmapsStub(driverContext);
        await guardExternalRequests(driverContext);
        const driverPage = await driverContext.newPage();
        const driverPageErrors = trackPageErrors(driverPage);
        const driverRegisterResponse = await driverPage.goto(
            new URL('/register', KEY_BASE_URL).toString(),
            { waitUntil: 'domcontentloaded' },
        );
        expect(driverRegisterResponse?.status()).toBe(200);
        assertSecurityHeaders(driverRegisterResponse);
        await expect(driverPage.locator('html')).toHaveAttribute('lang', 'ru');
        const driverForm = driverPage.locator('[data-auth-form="register"]');
        await driverForm.locator('#name').fill('New Driver');
        await driverForm.locator('#email').fill('new-driver@example.test');
        await driverForm.locator('#role').selectOption('driver');
        await driverForm.locator('#password').fill('password123');
        await driverForm.locator('#password_confirmation').fill('password123');
        const driverRedirect = driverPage.waitForURL((url) => url.pathname === '/driver');
        await driverForm.locator('button[type="submit"]').click();
        await driverRedirect;
        await expect(driverPage.locator('[data-driver-home]')).toBeVisible();
        await expect(driverPage.locator('[data-user-role="driver"]')).toBeVisible();
        await expect(driverPage.locator('[data-flash="success"]')).toContainText('Регистрация прошла успешно.');
        await expect(driverPage.locator('html')).toHaveAttribute('lang', 'ru');
        await waitForMap(driverPage);
        await expect(driverPage.locator('[data-map-location-button]')).toHaveAttribute('aria-label', 'Моё местоположение');
        expect(driverPageErrors).toEqual([]);
    } finally {
        await driverContext.close();
    }
});
