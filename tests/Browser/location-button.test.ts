import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const manifestPath = path.resolve(here, '../../public/build/manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, { file: string }>;
const appScriptUrl = `/build/${manifest['resources/js/app.js']?.file ?? ''}`;
const appStylesUrl = `/build/${manifest['resources/css/app.css']?.file ?? ''}`;

if (!manifest['resources/js/app.js']?.file || !manifest['resources/css/app.css']?.file) {
    throw new Error('The built Vite manifest must contain the app JS and CSS entries for browser tests.');
}

const VIEWPORTS = [
    { width: 360, height: 800 },
    { width: 390, height: 844 },
    { width: 430, height: 932 },
];

function mapFixtureHtml(withMap: boolean): string {
    const mapMarkup = withMap
        ? `<div
                id="client-map"
                data-taxi-map
                data-map-key="test-map-key"
                data-map-center="[55.7558,37.6173]"
                data-map-zoom="14"
                data-map-lang="ru_RU"
                data-map-markers="[]"
                class="h-full w-full"
                role="region"
                aria-label="Карта клиента"
            ></div>`
        : `<div role="alert" data-map-error="configuration" class="flex min-h-11 w-full items-center rounded-card border border-taxi-danger/30 bg-red-50 px-4 py-3 text-sm text-red-900">
                Карта не настроена. Проверьте настройки Yandex Maps API ключа.
            </div>`;

    return `
        <div class="map-screen min-w-0 max-w-full">
            <section class="map-screen__canvas">
                ${mapMarkup}
                <div class="map-overlay-controls" data-map-controls>
                    <span class="map-status-chip" data-map-status role="status">Карта готова</span>
                    <button type="button" class="map-location-button" aria-label="Моё местоположение" data-map-location-button>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-12S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>
                        </svg>
                    </button>
                </div>
            </section>
            <section class="bottom-panel" aria-label="Новый заказ">
                <div class="bottom-panel__handle" aria-hidden="true"><span></span></div>
                <div class="bottom-panel__body">
                    <p class="text-sm text-taxi-danger" data-location-error role="alert" hidden></p>
                    <p class="text-sm text-taxi-muted">Выберите адрес подачи и назначения.</p>
                </div>
            </section>
        </div>
    `;
}

function installBrowserStubs(): void {
    const win = window as unknown as Record<string, unknown>;

    const geo = {
        mode: 'success',
        coords: { latitude: 55.7558, longitude: 37.6173, accuracy: 12 },
        code: 2,
        calls: [] as Array<{ options: PositionOptions | undefined }>,
        pending: [] as Array<{
            success: PositionCallback;
            error: PositionErrorCallback | null | undefined;
        }>,
    };
    win.__geoStub = geo;

    const geolocation = {
        getCurrentPosition(
            success: PositionCallback,
            error?: PositionErrorCallback | null,
            options?: PositionOptions,
        ) {
            geo.calls.push({ options });
            if (geo.mode === 'pending') {
                geo.pending.push({ success, error });

                return;
            }
            setTimeout(() => {
                if (geo.mode === 'error') {
                    error?.({ code: geo.code } as GeolocationPositionError);
                } else {
                    success({ coords: geo.coords } as GeolocationPosition);
                }
            }, 0);
        },
    };
    Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: geolocation,
    });

    win.__fakeMaps = [];
    win.__centerCalls = [];

    class FakeMap {
        zoom: number;
        center: unknown;
        setCenterCalls: Array<{ coords: number[]; zoom: number | undefined }>;
        geoObjects = { add: () => {}, remove: () => {} };

        constructor(_container: HTMLElement, options?: { zoom?: number; center?: unknown }) {
            this.zoom = typeof options?.zoom === 'number' ? options.zoom : 14;
            this.center = options?.center;
            this.setCenterCalls = [];
            (win.__fakeMaps as unknown[]).push(this);
            win.__centerCalls = this.setCenterCalls;
        }

        getZoom() {
            return this.zoom;
        }

        setCenter(coords: number[], zoom?: number) {
            if (typeof zoom === 'number') {
                this.zoom = zoom;
            }
            this.center = coords;
            this.setCenterCalls.push({
                coords: [Number(coords[0]), Number(coords[1])],
                zoom: typeof zoom === 'number' ? zoom : this.zoom,
            });

            return true;
        }

        panTo(coords: number[], options?: { zoom?: number }) {
            return this.setCenter(coords, options?.zoom);
        }

        destroy() {
            return true;
        }
    }

    function FakePlacemark(coords: number[]) {
        return {
            geometry: {
                getCoordinates: () => coords,
                setCoordinates: () => {},
            },
            properties: { get: () => undefined, set: () => {}, setAll: () => {} },
            options: { get: () => undefined, set: () => {} },
        };
    }

    win.ymaps = {
        Map: FakeMap,
        Placemark: FakePlacemark,
        ready(handler: () => void) {
            if (typeof handler === 'function') {
                handler();
            }
        },
    };
}

async function openMapPage(
    page: import('@playwright/test').Page,
    options: { withYmaps?: boolean } = {},
) {
    const cspViolations: string[] = [];
    const pageErrors: string[] = [];
    const withYmaps = options.withYmaps !== false;

    page.on('console', (message) => {
        if (/Content Security Policy/i.test(message.text())) {
            cspViolations.push(message.text());
        }
    });
    page.on('pageerror', (error) => {
        pageErrors.push(error.message);
    });

    if (withYmaps) {
        await page.addInitScript(installBrowserStubs);
    }

    await page.goto('/offline.html');
    await page.addStyleTag({ url: appStylesUrl });
    await page.evaluate((html) => {
        document.body.innerHTML = html;
    }, mapFixtureHtml(withYmaps));
    await page.evaluate(async (url) => {
        await import(url);
    }, appScriptUrl);
    await page.waitForFunction(
        () =>
            (document.querySelector('.map-location-button') as
                | (HTMLElement & { __locationButtonInitialized?: boolean })
                | null)?.__locationButtonInitialized === true,
    );

    return { cspViolations, pageErrors };
}

async function centerCalls(page: import('@playwright/test').Page) {
    return page.evaluate(
        () => (window as unknown as { __centerCalls: Array<{ coords: number[]; zoom?: number }> }).__centerCalls,
    );
}

for (const viewport of VIEWPORTS) {
    test.describe(`location button at ${viewport.width}x${viewport.height}`, () => {
        test.use({ viewport });

        test('recenters after pan and zoom using a fresh position', async ({ page }) => {
            const { cspViolations, pageErrors } = await openMapPage(page);

            const layout = await page.evaluate(() => {
                const button = document.querySelector('.map-location-button') as HTMLElement;
                const panel = document.querySelector('.bottom-panel') as HTMLElement;
                const buttonRect = button.getBoundingClientRect();
                const panelRect = panel.getBoundingClientRect();
                const hit = document.elementFromPoint(
                    buttonRect.left + buttonRect.width / 2,
                    buttonRect.top + buttonRect.height / 2,
                );

                return {
                    insideViewport:
                        buttonRect.left >= 0 &&
                        buttonRect.top >= 0 &&
                        buttonRect.right <= window.innerWidth &&
                        buttonRect.bottom <= window.innerHeight,
                    overlapsBottomPanel: !(
                        buttonRect.right <= panelRect.left ||
                        buttonRect.left >= panelRect.right ||
                        buttonRect.bottom <= panelRect.top ||
                        buttonRect.top >= panelRect.bottom
                    ),
                    clickable: hit === button || button.contains(hit),
                };
            });

            expect(layout.insideViewport).toBe(true);
            expect(layout.overlapsBottomPanel).toBe(false);
            expect(layout.clickable).toBe(true);

            await page.locator('.map-location-button').click();
            await expect.poll(async () => (await centerCalls(page)).length).toBe(1);

            let calls = await centerCalls(page);
            expect(calls[0].coords).toEqual([55.7558, 37.6173]);
            expect(calls[0].zoom).toBe(14);

            const geoOptions = await page.evaluate(
                () =>
                    (window as unknown as { __geoStub: { calls: Array<{ options?: PositionOptions }> } }).__geoStub
                        .calls[0]?.options,
            );
            expect(geoOptions?.enableHighAccuracy).toBe(true);
            expect(geoOptions?.maximumAge).toBe(0);

            await page.evaluate(() => {
                const state = window as unknown as {
                    __fakeMaps: Array<{ zoom: number }>;
                    __geoStub: { coords: { latitude: number; longitude: number; accuracy: number } };
                };
                state.__fakeMaps[0].zoom = 16;
                state.__geoStub.coords = { latitude: 59.9343, longitude: 30.3351, accuracy: 6 };
            });

            await page.locator('.map-location-button').click();
            await expect.poll(async () => (await centerCalls(page)).length).toBe(2);

            calls = await centerCalls(page);
            expect(calls[1].coords).toEqual([59.9343, 30.3351]);
            expect(calls[1].zoom).toBe(16);

            expect(cspViolations).toEqual([]);
            expect(pageErrors).toEqual([]);
        });

        test('shows loading state, Russian error, and recovers on retry', async ({ page }) => {
            const { cspViolations, pageErrors } = await openMapPage(page);
            const button = page.locator('.map-location-button');

            await page.evaluate(() => {
                (window as unknown as { __geoStub: { mode: string } }).__geoStub.mode = 'pending';
            });
            await button.click();
            await expect(button).toBeDisabled();
            await expect(button).toHaveAttribute('aria-busy', 'true');

            await page.evaluate(() => {
                const geo = (
                    window as unknown as {
                        __geoStub: { pending: Array<{ success: (position: unknown) => void }> };
                    }
                ).__geoStub;
                const pending = geo.pending.shift();
                pending?.success({ coords: { latitude: 55.7, longitude: 37.6, accuracy: 9 } });
            });
            await expect(button).toBeEnabled();
            await expect(button).not.toHaveAttribute('aria-busy', 'true');
            await expect.poll(async () => (await centerCalls(page)).length).toBe(1);

            await page.evaluate(() => {
                const geo = (
                    window as unknown as { __geoStub: { mode: string; code: number } }
                ).__geoStub;
                geo.mode = 'error';
                geo.code = 2;
            });
            await button.click();
            const error = page.locator('[data-location-error]');
            await expect(error).toBeVisible();
            await expect(error).toContainText('Не удалось определить местоположение');
            await expect(button).toBeEnabled();
            await expect(button).not.toHaveAttribute('aria-busy', 'true');

            await page.evaluate(() => {
                const geo = (
                    window as unknown as {
                        __geoStub: {
                            mode: string;
                            coords: { latitude: number; longitude: number; accuracy: number };
                        };
                    }
                ).__geoStub;
                geo.mode = 'success';
                geo.coords = { latitude: 55.8, longitude: 37.7, accuracy: 8 };
            });
            await button.click();
            await expect.poll(async () => (await centerCalls(page)).length).toBe(2);
            await expect(error).toBeHidden();

            expect(cspViolations).toEqual([]);
            expect(pageErrors).toEqual([]);
        });
    });
}

test('no key configured: shows configuration error instead of using stale credentials', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const { cspViolations, pageErrors } = await openMapPage(page, { withYmaps: false });
    const button = page.locator('.map-location-button');

    await button.click();
    const error = page.locator('[data-location-map-error="configuration"]');
    await expect(error).toBeVisible();
    await expect(error).toContainText(/Карта не настроена|Yandex Maps/);
    await expect(button).toBeEnabled();
    await expect(button).not.toHaveAttribute('aria-busy', 'true');

    expect(cspViolations).toEqual([]);
    expect(pageErrors).toEqual([]);
    await context.close();
});
