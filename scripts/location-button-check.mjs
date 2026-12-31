#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { findBrowserExecutable } from './pwa-smoke.mjs';

export const DEFAULT_VIEWPORTS = Object.freeze([
    { width: 360, height: 800 },
    { width: 390, height: 844 },
    { width: 430, height: 932 },
]);

const PASSWORD = 'password';
const EXPECTED_LABEL = 'Моё местоположение';
const GEOLOCATION_ERROR_CODE_2 = 'Не удалось определить местоположение. Проверьте подключение к интернету и попробуйте снова.';
const P1 = { latitude: 55.7558, longitude: 37.6173, accuracy: 12, timestamp: 100000 };
const P2 = { latitude: 59.9343, longitude: 30.3351, accuracy: 6, timestamp: 200000 };
const FRESH_WATCH = { latitude: 55.9, longitude: 37.8, accuracy: 5, timestamp: 201000 };

function sleep(ms) {
    return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function near(a, b, epsilon = 0.000001) {
    return Array.isArray(a)
        && Array.isArray(b)
        && a.length >= 2
        && b.length >= 2
        && Math.abs(Number(a[0]) - Number(b[0])) <= epsilon
        && Math.abs(Number(a[1]) - Number(b[1])) <= epsilon;
}

function nearPosition(position, expected) {
    return Boolean(position)
        && Math.abs(Number(position.latitude) - expected.latitude) <= 0.000001
        && Math.abs(Number(position.longitude) - expected.longitude) <= 0.000001;
}

async function poll(check, description, timeout = 8000) {
    const deadline = Date.now() + timeout;
    let lastError = null;

    while (Date.now() < deadline) {
        try {
            const result = await check();

            if (result) {
                return result;
            }
        } catch (error) {
            lastError = error;
        }

        await sleep(50);
    }

    throw new Error(`Timed out waiting for ${description}${lastError ? `: ${lastError.message}` : ''}`);
}

function assertSecurityHeaders(response, label) {
    if (!response) {
        throw new Error(`${label}: missing HTTP response`);
    }

    const headers = response.headers();
    const csp = headers['content-security-policy'] ?? '';

    for (const directive of [
        "default-src 'self'",
        "base-uri 'self'",
        "form-action 'self'",
        "object-src 'none'",
        "frame-ancestors 'none'",
        "script-src 'self' https://api-maps.yandex.ru https://yastatic.net",
        "style-src 'self' 'unsafe-inline' https://yastatic.net",
        "connect-src 'self' https://api-maps.yandex.ru https://*.maps.yandex.net https://*.yandex.ru https://yastatic.net",
    ]) {
        if (!csp.includes(directive)) {
            throw new Error(`${label}: CSP is missing "${directive}" (got: ${csp})`);
        }
    }

    const expectedHeaders = {
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'strict-origin-when-cross-origin',
        'x-frame-options': 'DENY',
        'permissions-policy': 'geolocation=(self)',
    };

    for (const [name, expected] of Object.entries(expectedHeaders)) {
        if ((headers[name] ?? '') !== expected) {
            throw new Error(`${label}: expected ${name}="${expected}", got "${headers[name] ?? ''}"`);
        }
    }
}

async function launchBrowser() {
    let executablePath = null;

    try {
        executablePath = findBrowserExecutable();
    } catch {
        executablePath = null;
    }

    const options = {
        headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    };

    if (executablePath) {
        options.executablePath = executablePath;
    }

    return chromium.launch(options);
}

function installLocationButtonFakes() {
    const state = {
        mode: 'success',
        errorCode: 2,
        position: { latitude: 55.751244, longitude: 37.618423, accuracy: 10, timestamp: 1000 },
        getCurrentPositionCalls: 0,
        watchPositionCalls: 0,
        clearWatchCalls: 0,
        pending: [],
        watches: new Map(),
        nextWatchId: 1,
        positionEventCount: 0,
        errorEventCount: 0,
        maps: [],
    };

    window.addEventListener('taxi:geo:position', () => {
        state.positionEventCount += 1;
    });
    window.addEventListener('taxi:geo:error', () => {
        state.errorEventCount += 1;
    });

    const geolocation = {
        getCurrentPosition(success, error) {
            state.getCurrentPositionCalls += 1;

            if (state.mode === 'pending') {
                state.pending.push({ success, error });

                return;
            }

            if (state.mode === 'error') {
                const code = state.errorCode;
                setTimeout(() => error?.({ code, message: 'test geolocation error' }), 0);

                return;
            }

            const position = { ...state.position };
            setTimeout(() => success?.({
                coords: {
                    latitude: position.latitude,
                    longitude: position.longitude,
                    accuracy: position.accuracy,
                },
                timestamp: position.timestamp,
            }), 0);
        },
        watchPosition(success, error) {
            state.watchPositionCalls += 1;
            const id = state.nextWatchId;
            state.nextWatchId += 1;
            state.watches.set(id, { success, error });

            return id;
        },
        clearWatch(id) {
            state.clearWatchCalls += 1;
            state.watches.delete(id);
        },
    };

    Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: geolocation,
    });

    function FakeMap(container, options) {
        const record = {
            container,
            center: Array.isArray(options?.center) ? [...options.center] : null,
            zoom: options?.zoom ?? null,
            setCenterCalls: [],
            geoObjects: {
                objects: [],
                add(placemark) {
                    this.objects.push(placemark);
                },
                remove(placemark) {
                    const index = this.objects.indexOf(placemark);

                    if (index >= 0) {
                        this.objects.splice(index, 1);
                    }
                },
            },
        };

        record.setCenter = function setCenter(coords, zoom) {
            record.center = Array.isArray(coords) ? [...coords] : null;

            if (zoom !== undefined && zoom !== null) {
                record.zoom = zoom;
            }

            record.setCenterCalls.push({
                center: record.center ? [...record.center] : null,
                zoom: record.zoom,
            });
        };
        record.getZoom = function getZoom() {
            return record.zoom;
        };
        record.getCenter = function getCenter() {
            return record.center ? [...record.center] : null;
        };
        state.maps.push(record);

        return record;
    }

    function FakePlacemark(coords, properties) {
        this.geometry = {
            coordinates: Array.isArray(coords) ? [...coords] : [],
            setCoordinates(next) {
                this.coordinates = Array.isArray(next) ? [...next] : [];
            },
        };
        const values = { ...(properties ?? {}) };
        this.properties = {
            ...values,
            set(name, value) {
                values[name] = value;
                this[name] = value;
            },
        };
        this.options = {};
    }

    window.ymaps = {
        Map: FakeMap,
        Placemark: FakePlacemark,
        ready(callback) {
            callback?.();

            return Promise.resolve();
        },
    };

    window.__locationButtonTest = {
        setMode(mode) {
            state.mode = mode;
        },
        setErrorCode(code) {
            state.errorCode = code;
        },
        setPosition(position) {
            state.position = { ...position };
        },
        resolvePending() {
            const pending = state.pending.splice(0);
            const position = { ...state.position };

            pending.forEach(({ success }) => {
                success?.({
                    coords: {
                        latitude: position.latitude,
                        longitude: position.longitude,
                        accuracy: position.accuracy,
                    },
                    timestamp: position.timestamp,
                });
            });
        },
        emitWatch(position) {
            const payload = { ...(position ?? state.position) };

            state.watches.forEach(({ success }) => {
                success?.({
                    coords: {
                        latitude: payload.latitude,
                        longitude: payload.longitude,
                        accuracy: payload.accuracy,
                    },
                    timestamp: payload.timestamp,
                });
            });
        },
        snapshot() {
            let stored = null;

            try {
                stored = JSON.parse(sessionStorage.getItem('taxi.geo.last') ?? 'null');
            } catch {
                stored = null;
            }

            return {
                mode: state.mode,
                getCurrentPositionCalls: state.getCurrentPositionCalls,
                watchPositionCalls: state.watchPositionCalls,
                clearWatchCalls: state.clearWatchCalls,
                pendingCount: state.pending.length,
                watchCount: state.watches.size,
                positionEventCount: state.positionEventCount,
                errorEventCount: state.errorEventCount,
                stored,
            };
        },
        mapSnapshot() {
            const map = state.maps[0] ?? null;
            const initialized = document.querySelector('[data-taxi-map]')?.getAttribute('data-taxi-map-initialized') === 'true';

            if (!map) {
                return { initialized, hasMap: false, marker: null, center: null, setCenterCalls: [] };
            }

            let marker = null;
            const placemarks = map.geoObjects.objects.map((placemark) => {
                const coords = Array.isArray(placemark?.geometry?.coordinates)
                    ? [...placemark.geometry.coordinates]
                    : null;
                const hint = placemark?.properties?.hintContent ?? null;

                if (hint === 'Вы здесь') {
                    marker = coords;
                }

                return { coords, hintContent: hint };
            });

            return {
                initialized,
                hasMap: true,
                marker,
                center: map.center ? [...map.center] : null,
                zoom: map.zoom,
                placemarks,
                setCenterCalls: map.setCenterCalls.map((call) => ({
                    center: call.center ? [...call.center] : null,
                    zoom: call.zoom,
                })),
            };
        },
    };
}

async function getSnapshot(page) {
    return page.evaluate(() => window.__locationButtonTest.snapshot());
}

async function getMapSnapshot(page) {
    return page.evaluate(() => window.__locationButtonTest.mapSnapshot());
}

async function getButtonState(page) {
    return page.evaluate(() => {
        const buttons = Array.from(document.querySelectorAll('[data-map-location-button]'));
        const button = buttons[0] ?? null;
        const locationError = document.querySelector('[data-location-error]');

        return {
            count: buttons.length,
            ariaDisabled: button?.getAttribute('aria-disabled') ?? null,
            ariaBusy: button?.getAttribute('aria-busy') ?? null,
            nativeDisabled: Boolean(button?.disabled),
            label: button?.getAttribute('aria-label') ?? null,
            type: button?.getAttribute('type') ?? null,
            initialized: Boolean(button?.__locationButtonInitialized),
            locationErrorHidden: locationError ? Boolean(locationError.hidden) : null,
            locationErrorText: locationError?.textContent ?? '',
            nativeDisabledSeen: Boolean(window.__nativeDisabledSeen),
        };
    });
}

async function waitForInitialized(page, expectMap) {
    await page.waitForFunction(({ expectMap }) => {
        const button = document.querySelector('[data-map-location-button]');
        const map = document.querySelector('[data-taxi-map]');
        const snapshot = window.__locationButtonTest?.snapshot?.();

        if (!button?.__locationButtonInitialized || !snapshot || snapshot.watchPositionCalls < 1) {
            return false;
        }

        if (expectMap) {
            return Boolean(map && map.getAttribute('data-taxi-map-initialized') === 'true');
        }

        return true;
    }, { expectMap }, { timeout: 15000 });
}

async function installNativeDisabledObserver(page) {
    await page.evaluate(() => {
        const button = document.querySelector('[data-map-location-button]');
        window.__nativeDisabledSeen = Boolean(button?.disabled);

        if (button) {
            window.__disabledObserver = new MutationObserver(() => {
                if (button.disabled) {
                    window.__nativeDisabledSeen = true;
                }
            });
            window.__disabledObserver.observe(button, {
                attributes: true,
                attributeFilter: ['disabled'],
            });
        }
    });
}

async function checkLayout(page, viewport, requireMap) {
    return page.evaluate(({ viewport, requireMap }) => {
        const failures = [];
        const width = viewport.width;
        const height = viewport.height;
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;

        if (viewportWidth !== width || viewportHeight !== height) {
            failures.push(`viewport is ${viewportWidth}x${viewportHeight}, expected ${width}x${height}`);
        }

        const documentElement = document.documentElement;
        const body = document.body;

        if ((documentElement?.scrollWidth ?? 0) > viewportWidth + 1) {
            failures.push(`document scrollWidth ${documentElement.scrollWidth} exceeds ${viewportWidth}`);
        }
        if ((body?.scrollWidth ?? 0) > viewportWidth + 1) {
            failures.push(`body scrollWidth ${body.scrollWidth} exceeds ${viewportWidth}`);
        }

        const buttons = Array.from(document.querySelectorAll('[data-map-location-button]'));

        if (buttons.length !== 1) {
            failures.push(`expected exactly one location button, found ${buttons.length}`);
        }

        const button = buttons[0] ?? null;

        if (button) {
            const style = window.getComputedStyle(button);
            const rect = button.getBoundingClientRect();

            if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || 1) <= 0.01) {
                failures.push('location button is not visible');
            }
            if (button.getAttribute('aria-label') !== 'Моё местоположение') {
                failures.push(`unexpected aria-label: ${button.getAttribute('aria-label')}`);
            }
            if (button.getAttribute('type') !== 'button') {
                failures.push(`unexpected button type: ${button.getAttribute('type')}`);
            }
            if (rect.width <= 0 || rect.height <= 0) {
                failures.push('location button has zero size');
            }
            if (rect.top < -1 || rect.left < -1 || rect.bottom > viewportHeight + 1 || rect.right > viewportWidth + 1) {
                failures.push(`location button is outside viewport: ${rect.left},${rect.top} ${rect.width}x${rect.height}`);
            }

            for (let ancestor = button.parentElement; ancestor; ancestor = ancestor.parentElement) {
                if (ancestor === body || ancestor === documentElement) {
                    continue;
                }

                const ancestorStyle = window.getComputedStyle(ancestor);
                const clipsX = /^(hidden|clip|auto|scroll)$/.test(ancestorStyle.overflowX || '');
                const clipsY = /^(hidden|clip|auto|scroll)$/.test(ancestorStyle.overflowY || '');

                if (!clipsX && !clipsY) {
                    continue;
                }

                const ancestorRect = ancestor.getBoundingClientRect();

                if (
                    (clipsX && (rect.left < ancestorRect.left - 1 || rect.right > ancestorRect.right + 1))
                    || (clipsY && (rect.top < ancestorRect.top - 1 || rect.bottom > ancestorRect.bottom + 1))
                ) {
                    failures.push('location button is clipped by an ancestor');
                    break;
                }
            }

            const hit = document.elementFromPoint(
                Math.min(Math.max(rect.left + rect.width / 2, 0), viewportWidth - 1),
                Math.min(Math.max(rect.top + rect.height / 2, 0), viewportHeight - 1),
            );

            if (!hit || (hit !== button && !button.contains(hit))) {
                failures.push(`location button is covered: hit ${hit?.tagName ?? 'none'}`);
            }

            const panel = document.querySelector('.bottom-panel');
            if (panel) {
                const panelRect = panel.getBoundingClientRect();
                const overlaps = rect.left < panelRect.right && rect.right > panelRect.left
                    && rect.top < panelRect.bottom && rect.bottom > panelRect.top;

                if (overlaps) {
                    failures.push('location button overlaps the bottom panel');
                }
            }
        }

        const mapScreen = document.querySelector('.map-screen');
        if (mapScreen) {
            const screenRect = mapScreen.getBoundingClientRect();
            if (
                screenRect.left > 1
                || screenRect.top > 1
                || screenRect.right < viewportWidth - 1
                || screenRect.bottom < viewportHeight - 1
            ) {
                failures.push('map screen is not full viewport');
            }
        } else {
            failures.push('missing .map-screen');
        }

        if (requireMap) {
            const map = document.querySelector('[data-taxi-map]');
            if (!map) {
                failures.push('missing [data-taxi-map]');
            } else {
                const rect = map.getBoundingClientRect();
                if (
                    rect.left > 1
                    || rect.top > 1
                    || rect.right < viewportWidth - 1
                    || rect.bottom < viewportHeight - 1
                ) {
                    failures.push(`map is not fullscreen: ${rect.left},${rect.top} ${rect.width}x${rect.height}`);
                }
            }
        }

        return { failures, viewportWidth, viewportHeight };
    }, { viewport, requireMap });
}

async function assertLayoutAcrossViewports(page, viewports, label, requireMap) {
    for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        await page.waitForTimeout(75);
        const report = await checkLayout(page, viewport, requireMap);

        if (Array.isArray(report.failures) && report.failures.length > 0) {
            throw new Error(`${label} layout failed at ${viewport.width}x${viewport.height}: ${report.failures.join('; ')}`);
        }
    }

    await page.setViewportSize(viewports[1] ?? viewports[0]);
    await page.waitForTimeout(50);
}

function attachDiagnostics(page, origin) {
    const runtimeErrors = [];
    const locationPuts = [];

    page.on('pageerror', (error) => {
        runtimeErrors.push(`pageerror: ${error?.message || String(error)}`);
    });
    page.on('console', (message) => {
        const text = message.text();

        if (message.type() === 'error' && /Content Security Policy|Refused to/i.test(text)) {
            runtimeErrors.push(`console: ${text}`);
        }
    });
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

        try {
            locationPuts.push(JSON.parse(request.postData() ?? '{}'));
        } catch {
            locationPuts.push({ parseError: true });
        }
    });

    return { runtimeErrors, locationPuts, origin };
}

async function blockExternalRequests(context, origin) {
    await context.route('**/*', (route) => {
        const url = route.request().url();

        if (url.startsWith(origin) || url.startsWith('data:') || url.startsWith('blob:')) {
            return route.continue();
        }

        return route.abort();
    });
}

async function login(page, baseUrl, email) {
    const response = await page.goto(`${baseUrl}/login`, { waitUntil: 'load', timeout: 30000 });
    assertSecurityHeaders(response, `login page for ${email}`);

    await page.waitForSelector('form[data-auth-form="login"]', { timeout: 15000 });
    await page.fill('form[data-auth-form="login"] input[name="email"]', email);
    await page.fill('form[data-auth-form="login"] input[name="password"]', PASSWORD);
    await page.click('form[data-auth-form="login"] button[type="submit"]');
    await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 15000 });
    await page.waitForLoadState('load');
}

async function gotoRoute(page, baseUrl, route, label) {
    const response = await page.goto(`${baseUrl}${route}`, { waitUntil: 'load', timeout: 30000 });

    if (!response) {
        throw new Error(`${label}: no response for ${route}`);
    }
    if (response.status() !== 200) {
        throw new Error(`${label}: expected 200 for ${route}, got ${response.status()}`);
    }
    if (new URL(page.url()).pathname !== route) {
        throw new Error(`${label}: ended up at ${page.url()} instead of ${route}`);
    }

    assertSecurityHeaders(response, label);
}

async function expectHiddenLocationError(page, label) {
    await poll(async () => {
        const state = await getButtonState(page);

        return state.locationErrorHidden === true && state.locationErrorText === '' ? state : null;
    }, `${label}: location error cleared`);
}

async function runKeyedRoute(browser, routeDefinition, baseUrl, viewports) {
    const label = `${routeDefinition.name} (${routeDefinition.route})`;
    const context = await browser.newContext({
        viewport: viewports[1] ?? viewports[0],
        deviceScaleFactor: 1,
        isMobile: true,
        hasTouch: true,
        locale: 'ru-RU',
    });
    await blockExternalRequests(context, baseUrl);
    await context.addInitScript(installLocationButtonFakes);
    const page = await context.newPage();
    const diagnostics = attachDiagnostics(page, baseUrl);

    try {
        await login(page, baseUrl, routeDefinition.email);
        await gotoRoute(page, baseUrl, routeDefinition.route, label);
        await waitForInitialized(page, true);

        const initialButton = await getButtonState(page);
        if (initialButton.count !== 1 || initialButton.ariaDisabled !== null || initialButton.nativeDisabled) {
            throw new Error(`${label}: unexpected initial button state ${JSON.stringify(initialButton)}`);
        }
        await expectHiddenLocationError(page, label);
        await installNativeDisabledObserver(page);
        await assertLayoutAcrossViewports(page, viewports, label, true);

        const button = page.locator('[data-map-location-button]');

        // 1. Geolocation error is visible and recoverable.
        await page.evaluate(() => {
            window.__locationButtonTest.setMode('error');
            window.__locationButtonTest.setErrorCode(2);
        });
        const callsBeforeError = (await getSnapshot(page)).getCurrentPositionCalls;
        await button.click();
        await poll(async () => {
            const state = await getButtonState(page);

            return state.locationErrorHidden === false
                && state.locationErrorText === GEOLOCATION_ERROR_CODE_2
                && state.ariaDisabled === null
                && state.ariaBusy === null
                ? state
                : null;
        }, `${label}: geolocation error message`);
        if ((await getSnapshot(page)).getCurrentPositionCalls !== callsBeforeError + 1) {
            throw new Error(`${label}: expected one getCurrentPosition call for the error attempt`);
        }

        // 2. Successful manual recenter uses the shared pipeline, updates marker/storage/backend, and clears error.
        await page.evaluate((position) => {
            window.__locationButtonTest.setMode('success');
            window.__locationButtonTest.setPosition(position);
        }, P1);
        const putsBeforeP1 = diagnostics.locationPuts.length;
        const eventsBeforeP1 = (await getSnapshot(page)).positionEventCount;
        await button.click();
        await poll(async () => {
            const map = await getMapSnapshot(page);
            const snapshot = await getSnapshot(page);

            return near(map.marker, [P1.latitude, P1.longitude])
                && nearPosition(snapshot.stored, P1)
                ? { map, snapshot }
                : null;
        }, `${label}: manual position marker and storage`);
        await expectHiddenLocationError(page, label);
        await poll(async () => {
            const map = await getMapSnapshot(page);
            const last = map.setCenterCalls[map.setCenterCalls.length - 1];

            return last && near(last.center, [P1.latitude, P1.longitude]) ? last : null;
        }, `${label}: manual map center P1`);
        await poll(
            () => diagnostics.locationPuts.slice(putsBeforeP1).some((payload) => nearPosition(payload, P1)),
            `${label}: PUT /api/location P1`,
        );
        const snapshotAfterP1 = await getSnapshot(page);
        if (snapshotAfterP1.positionEventCount <= eventsBeforeP1) {
            throw new Error(`${label}: manual success did not emit a shared position event`);
        }

        // 3. In-flight guard uses aria-disabled/aria-busy, never the native disabled attribute.
        await page.evaluate((position) => {
            window.__locationButtonTest.setMode('pending');
            window.__locationButtonTest.setPosition(position);
        }, P2);
        const callsBeforePending = (await getSnapshot(page)).getCurrentPositionCalls;
        await button.click();
        await poll(async () => {
            const state = await getButtonState(page);
            const snapshot = await getSnapshot(page);

            return state.ariaDisabled === 'true'
                && state.ariaBusy === 'true'
                && state.nativeDisabled === false
                && snapshot.pendingCount === 1
                && snapshot.getCurrentPositionCalls === callsBeforePending + 1
                ? { state, snapshot }
                : null;
        }, `${label}: pending aria-disabled state`);

        await button.click({ force: true });
        await sleep(200);
        const whilePending = await getSnapshot(page);
        if (whilePending.getCurrentPositionCalls !== callsBeforePending + 1 || whilePending.pendingCount !== 1) {
            throw new Error(`${label}: second click bypassed the in-flight guard`);
        }

        await page.evaluate(() => window.__locationButtonTest.resolvePending());
        await poll(async () => {
            const state = await getButtonState(page);
            const map = await getMapSnapshot(page);
            const snapshot = await getSnapshot(page);

            return state.ariaDisabled === null
                && state.ariaBusy === null
                && state.nativeDisabled === false
                && near(map.marker, [P2.latitude, P2.longitude])
                && nearPosition(snapshot.stored, P2)
                ? { state, map, snapshot }
                : null;
        }, `${label}: pending position resolved`);
        await sleep(100);

        // 4. A stale watch event must not overwrite the fresh manual position.
        const beforeStaleMap = await getMapSnapshot(page);
        const staleWatch = {
            latitude: 40.0,
            longitude: 20.0,
            accuracy: 99,
            timestamp: P2.timestamp - 1000,
        };
        await page.evaluate((position) => window.__locationButtonTest.emitWatch(position), staleWatch);
        await sleep(250);
        const afterStaleMap = await getMapSnapshot(page);
        const afterStaleSnapshot = await getSnapshot(page);
        if (
            !near(afterStaleMap.marker, [P2.latitude, P2.longitude])
            || !nearPosition(afterStaleSnapshot.stored, P2)
            || afterStaleMap.setCenterCalls.length !== beforeStaleMap.setCenterCalls.length
        ) {
            throw new Error(`${label}: stale watch event overwrote the manual position`);
        }

        // 5. A newer watch position is accepted and updates marker/storage/center.
        await page.evaluate((position) => window.__locationButtonTest.emitWatch(position), FRESH_WATCH);
        await poll(async () => {
            const map = await getMapSnapshot(page);
            const snapshot = await getSnapshot(page);
            const last = map.setCenterCalls[map.setCenterCalls.length - 1];

            return near(map.marker, [FRESH_WATCH.latitude, FRESH_WATCH.longitude])
                && nearPosition(snapshot.stored, FRESH_WATCH)
                && last
                && near(last.center, [FRESH_WATCH.latitude, FRESH_WATCH.longitude])
                ? { map, snapshot }
                : null;
        }, `${label}: fresh watch position applied`);
        await expectHiddenLocationError(page, label);

        const finalButton = await getButtonState(page);
        if (finalButton.nativeDisabledSeen || finalButton.nativeDisabled) {
            throw new Error(`${label}: native disabled attribute was used`);
        }
        if (diagnostics.runtimeErrors.length > 0) {
            throw new Error(`${label}: runtime errors: ${diagnostics.runtimeErrors.join(' | ')}`);
        }

        let storageState = null;
        if (routeDefinition.name === 'client-home') {
            storageState = await context.storageState();
        }

        return {
            name: routeDefinition.name,
            route: routeDefinition.route,
            layout: true,
            csp: true,
            errorCleared: true,
            pendingGuard: true,
            staleWatchRejected: true,
            freshWatchApplied: true,
            locationPuts: diagnostics.locationPuts.length,
            storageState,
        };
    } finally {
        await context.close();
    }
}

async function runNoKeyPage(browser, baseUrl, storageState, viewports) {
    const label = 'no-key map configuration';
    const context = await browser.newContext({
        viewport: viewports[1] ?? viewports[0],
        deviceScaleFactor: 1,
        isMobile: true,
        hasTouch: true,
        locale: 'ru-RU',
        storageState,
    });
    await blockExternalRequests(context, baseUrl);
    await context.addInitScript(installLocationButtonFakes);
    const page = await context.newPage();
    const diagnostics = attachDiagnostics(page, baseUrl);

    try {
        await gotoRoute(page, baseUrl, '/client', label);
        await waitForInitialized(page, false);

        const existingServerError = await page.locator('[data-map-error="configuration"]').count();
        if (existingServerError < 1) {
            throw new Error(`${label}: missing server-rendered map configuration error`);
        }
        if (await page.locator('[data-taxi-map]').count() !== 0) {
            throw new Error(`${label}: map should not initialize without a key`);
        }

        await expectHiddenLocationError(page, label);
        await installNativeDisabledObserver(page);
        await assertLayoutAcrossViewports(page, viewports, label, false);

        await page.locator('[data-map-location-button]').click();
        await poll(async () => {
            const state = await page.evaluate(() => {
                const error = document.querySelector('[data-location-map-error="configuration"]');
                const style = error ? getComputedStyle(error) : null;
                const rect = error?.getBoundingClientRect?.() ?? null;
                const hit = rect
                    ? document.elementFromPoint(
                        Math.min(Math.max(rect.left + rect.width / 2, 0), window.innerWidth - 1),
                        Math.min(Math.max(rect.top + rect.height / 2, 0), window.innerHeight - 1),
                    )
                    : null;

                return {
                    count: document.querySelectorAll('[data-location-map-error="configuration"]').length,
                    hidden: error ? Boolean(error.hidden) : null,
                    text: error?.textContent ?? '',
                    className: error?.className ?? '',
                    inMapScreen: Boolean(error?.parentElement?.classList?.contains('map-screen')),
                    position: style?.position ?? '',
                    zIndex: style ? Number(style.zIndex) : 0,
                    rect: rect
                        ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }
                        : null,
                    clickable: Boolean(error && hit && (hit === error || error.contains(hit))),
                    viewport: { width: window.innerWidth, height: window.innerHeight },
                };
            });

            return state.count === 1
                && state.hidden === false
                && /Yandex Maps API key is not configured/i.test(state.text)
                && state.inMapScreen
                && state.position === 'absolute'
                && state.zIndex >= 30
                && state.rect
                && state.rect.width > 0
                && state.rect.height > 0
                && state.rect.left >= -1
                && state.rect.top >= -1
                && state.rect.right <= state.viewport.width + 1
                && state.rect.bottom <= state.viewport.height + 1
                && state.clickable
                ? state
                : null;
        }, `${label}: visible map error feedback`);

        const buttonState = await getButtonState(page);
        if (
            buttonState.ariaDisabled !== null
            || buttonState.ariaBusy !== null
            || buttonState.nativeDisabled
            || buttonState.nativeDisabledSeen
        ) {
            throw new Error(`${label}: location button did not recover from missing map`);
        }
        if ((await getSnapshot(page)).getCurrentPositionCalls !== 0) {
            throw new Error(`${label}: geolocation was requested even though the map is not configured`);
        }
        if (diagnostics.runtimeErrors.length > 0) {
            throw new Error(`${label}: runtime errors: ${diagnostics.runtimeErrors.join(' | ')}`);
        }

        return { noKey: true, csp: true, visibleMapError: true, geolocationNotRequested: true };
    } finally {
        await context.close();
    }
}

export async function runLocationButtonCheck(options = {}) {
    const configPath = options.configPath;

    if (!configPath) {
        throw new Error('Location button check config path is required');
    }

    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    const keyBaseUrl = String(config.keyBaseUrl ?? '').replace(/\/$/, '');
    const noKeyBaseUrl = String(config.noKeyBaseUrl ?? '').replace(/\/$/, '');
    const routes = Array.isArray(config.routes) ? config.routes : [];
    const viewports = Array.isArray(config.viewports) && config.viewports.length > 0 ? config.viewports : DEFAULT_VIEWPORTS;

    if (!keyBaseUrl || !noKeyBaseUrl || routes.length !== 4) {
        throw new Error('Location button check config must include both base URLs and four routes');
    }

    const browser = await launchBrowser();

    try {
        let clientStorageState = null;
        const interactions = [];

        for (const routeDefinition of routes) {
            const result = await runKeyedRoute(browser, routeDefinition, keyBaseUrl, viewports);

            if (routeDefinition.name === 'client-home') {
                clientStorageState = result.storageState;
            }

            interactions.push({
                name: result.name,
                route: result.route,
                layout: result.layout,
                csp: result.csp,
                errorCleared: result.errorCleared,
                pendingGuard: result.pendingGuard,
                staleWatchRejected: result.staleWatchRejected,
                freshWatchApplied: result.freshWatchApplied,
                locationPuts: result.locationPuts,
            });
        }

        if (!clientStorageState) {
            throw new Error('Missing authenticated storage state from client-home route');
        }

        const noKey = await runNoKeyPage(browser, noKeyBaseUrl, clientStorageState, viewports);

        return {
            routes: interactions.length,
            noKey: noKey.noKey,
            viewports: viewports.map((viewport) => ({ width: viewport.width, height: viewport.height })),
            interactions,
        };
    } finally {
        await browser.close();
    }
}

function parseArgs(argv) {
    const options = { configPath: '' };

    for (let index = 0; index < argv.length; index += 1) {
        const argument = argv[index];
        const equalsIndex = argument.indexOf('=');
        const key = equalsIndex >= 0 ? argument.slice(0, equalsIndex) : argument;
        const readValue = () => {
            if (equalsIndex >= 0) {
                return argument.slice(equalsIndex + 1);
            }
            if (index + 1 >= argv.length) {
                throw new Error(`Missing value for ${key}`);
            }
            index += 1;

            return argv[index];
        };

        if (key === '--config') {
            options.configPath = readValue();
        } else {
            throw new Error(`Unknown argument: ${argument}`);
        }
    }

    return options;
}

async function main() {
    const summary = await runLocationButtonCheck(parseArgs(process.argv.slice(2)));
    console.log(JSON.stringify(summary));
}

const entrypoint = process.argv[1] ? resolve(process.argv[1]) : '';

if (entrypoint === fileURLToPath(import.meta.url)) {
    main().catch((error) => {
        console.error(`Location button check failed: ${error?.message || String(error)}`);
        process.exitCode = 1;
    });
}
