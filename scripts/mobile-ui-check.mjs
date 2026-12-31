#!/usr/bin/env node
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { findBrowserExecutable } from './pwa-smoke.mjs';

export const MOBILE_UI_VIEWPORTS = Object.freeze([
    { width: 360, height: 800 },
    { width: 390, height: 844 },
    { width: 430, height: 932 },
]);

export const MIN_TOUCH_TARGET = 44;
export const THUMB_ZONE_RATIO = 0.5;
export const MAX_SCREENSHOT_DIFF_RATIO = 0.01;
export const SCREENSHOT_PIXEL_THRESHOLD = 0.1;

const MIME_TYPES = {
    '.css': 'text/css; charset=utf-8',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.jpeg': 'image/jpeg',
    '.jpg': 'image/jpeg',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
};

export async function waitForSettledState(page) {
    await page.evaluate(async () => {
        await document.fonts?.ready;

        const images = Array.from(document.images ?? []);

        await Promise.all(images.map((image) => {
            if (image.complete) {
                return Promise.resolve();
            }

            return new Promise((resolve) => {
                image.addEventListener('load', resolve, { once: true });
                image.addEventListener('error', resolve, { once: true });
            });
        }));

        await Promise.all(images
            .filter((image) => image.complete && image.naturalWidth > 0)
            .map((image) => image.decode?.().catch(() => {})));

        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
}

export function baselineFileName(name, width, height) {
    return `${name}-${width}x${height}.png`;
}

export function validateOverflowMetrics(metrics, expectedWidth) {
    if (!metrics || typeof metrics !== 'object') {
        throw new Error('Mobile UI layout check returned no metrics');
    }

    if (Number(metrics.viewportWidth) !== expectedWidth) {
        throw new Error(
            `Mobile UI viewport mismatch: expected ${expectedWidth}px, got ${metrics.viewportWidth}px`,
        );
    }

    const documentScrollWidth = Number(metrics.documentScrollWidth ?? 0);
    const bodyScrollWidth = Number(metrics.bodyScrollWidth ?? 0);

    if (documentScrollWidth > expectedWidth || bodyScrollWidth > expectedWidth) {
        throw new Error(
            `Mobile UI horizontal overflow at ${expectedWidth}px: `
            + `document.scrollWidth=${documentScrollWidth}px, body.scrollWidth=${bodyScrollWidth}px`,
        );
    }

    const overflowingElements = Array.isArray(metrics.overflowingElements)
        ? metrics.overflowingElements
        : [];

    if (overflowingElements.length > 0) {
        const details = overflowingElements
            .map((element) => `${element.selector} (left=${element.left}, right=${element.right}, width=${element.width})`)
            .join('; ');

        throw new Error(`Mobile UI horizontal overflow at ${expectedWidth}px: ${details}`);
    }

    return metrics;
}

export function validateCriticalElementReport(report, expectedWidth, expectedHeight) {
    if (!report || typeof report !== 'object') {
        throw new Error('Mobile UI critical element check returned no report');
    }

    for (const failure of Array.isArray(report.failures) ? report.failures : []) {
        throw new Error(`Mobile UI check failed at ${expectedWidth}x${expectedHeight}: ${failure}`);
    }

    if (!Array.isArray(report.checked) || report.checked.length === 0) {
        throw new Error(`Mobile UI check at ${expectedWidth}x${expectedHeight} found no critical elements`);
    }

    return report;
}

export function compareScreenshotBuffers(actualBuffer, baselineBuffer, width, height) {
    let actual;
    let baseline;

    try {
        actual = PNG.sync.read(actualBuffer);
        baseline = PNG.sync.read(baselineBuffer);
    } catch (error) {
        throw new Error(`Unable to decode screenshot PNG: ${error?.message || error}`);
    }

    if (actual.width !== width || actual.height !== height) {
        throw new Error(
            `Actual screenshot size mismatch: expected ${width}x${height}, got ${actual.width}x${actual.height}`,
        );
    }

    if (baseline.width !== width || baseline.height !== height) {
        throw new Error(
            `Baseline screenshot size mismatch: expected ${width}x${height}, got ${baseline.width}x${baseline.height}`,
        );
    }

    const diff = new PNG({ width, height });
    const diffPixels = pixelmatch(
        baseline.data,
        actual.data,
        diff.data,
        width,
        height,
        { threshold: SCREENSHOT_PIXEL_THRESHOLD },
    );
    const totalPixels = width * height;
    const diffRatio = totalPixels > 0 ? diffPixels / totalPixels : 0;

    return {
        diffPixels,
        totalPixels,
        diffRatio,
        diffBuffer: PNG.sync.write(diff),
    };
}

export function assertScreenshotMatchesBaseline(name, width, height, actualBuffer, baselineBuffer) {
    const result = compareScreenshotBuffers(actualBuffer, baselineBuffer, width, height);

    if (result.diffRatio > MAX_SCREENSHOT_DIFF_RATIO) {
        throw new Error(
            `Screenshot baseline mismatch for ${name} at ${width}x${height}: `
            + `${result.diffPixels} differing pixels (${(result.diffRatio * 100).toFixed(3)}%, limit ${(MAX_SCREENSHOT_DIFF_RATIO * 100).toFixed(3)}%). `
            + `Review the UI change and update baselines with: UPDATE_MOBILE_UI_BASELINES=1 php artisan test --filter=MobileUiPlaywrightTest`,
        );
    }

    return result;
}

function rewriteHtml(html, origin, appUrl) {
    let output = String(html ?? '');

    if (appUrl) {
        output = output.split(appUrl).join(origin);
    }

    output = output.replace(/https?:\/\/localhost(?::\d+)?/g, origin);

    // Static layout and screenshot checks do not need application scripts.
    // Removing them avoids polling/geolocation work changing the rendered UI.
    return output.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
}

function startFixtureServer(fixtures, publicDir, appUrl) {
    const publicRoot = resolve(publicDir);
    const fixturesByName = new Map(fixtures.map((fixture) => [fixture.name, fixture]));
    const fixturesByRoute = new Map();

    for (const fixture of fixtures) {
        const list = fixturesByRoute.get(fixture.route) ?? [];
        list.push(fixture);
        fixturesByRoute.set(fixture.route, list);
    }

    let origin = '';

    const server = createServer((request, response) => {
        try {
            const url = new URL(request.url ?? '/', 'http://127.0.0.1');
            const pathname = decodeURIComponent(url.pathname);
            const requestedState = url.searchParams.get('state');
            const fixture = requestedState
                ? fixturesByName.get(requestedState)
                : (fixturesByRoute.get(pathname)?.length === 1 ? fixturesByRoute.get(pathname)[0] : null);

            if (fixture && fixture.route === pathname) {
                const html = readFileSync(fixture.html, 'utf8');
                response.writeHead(200, {
                    'Content-Type': 'text/html; charset=utf-8',
                    'Cache-Control': 'no-store',
                });
                response.end(rewriteHtml(html, origin, appUrl));

                return;
            }

            const filePath = resolve(publicRoot, pathname.replace(/^\/+/, ''));

            if (
                !filePath.startsWith(`${publicRoot}${sep}`)
                || !existsSync(filePath)
                || !statSync(filePath).isFile()
            ) {
                response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
                response.end('Not found');

                return;
            }

            const fileContent = readFileSync(filePath);

            response.writeHead(200, {
                'Content-Type': MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
                'Cache-Control': 'no-store',
            });
            response.end(fileContent);
        } catch (error) {
            // Never call writeHead() again once headers are on the wire; doing so throws
            // ERR_HTTP_HEADERS_SENT and crashes the check process.
            if (response.headersSent) {
                if (!response.writableEnded) {
                    response.end();
                }

                return;
            }

            response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
            response.end(String(error?.message ?? error));
        }
    });

    return new Promise((resolveServer, rejectServer) => {
        server.once('error', rejectServer);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            origin = `http://127.0.0.1:${address.port}`;
            resolveServer({ server, origin });
        });
    });
}

function buildMeasureExpression(fixture, viewport) {
    return `(() => {
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;
        const documentElement = document.documentElement;
        const body = document.body;
        const overflowingElements = [];
        const failures = [];
        const checked = [];
        const criticalSelectors = ${JSON.stringify(fixture.critical ?? [])};
        const ctaSelectors = ${JSON.stringify(fixture.ctas ?? [])};
        const mapSelectors = ${JSON.stringify(fixture.fullscreenMap ?? [])};
        const ctaSelectorSet = new Set(ctaSelectors);

        function selectorOf(element) {
            const id = element.id ? '#' + element.id : '';
            const className = typeof element.className === 'string' && element.className.trim() !== ''
                ? '.' + element.className.trim().split(/\\s+/).slice(0, 3).join('.')
                : '';
            const dataKey = Array.from(element.attributes || [])
                .find((attribute) => attribute.name.startsWith('data-'));
            return element.tagName.toLowerCase() + id + className + (dataKey ? '[' + dataKey.name + ']' : '');
        }

        function clippedByAncestorHorizontally(element) {
            for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
                const ancestorStyle = window.getComputedStyle(ancestor);
                if (/^(hidden|clip|auto|scroll)$/.test(ancestorStyle.overflowX || '')) {
                    return true;
                }
            }
            return false;
        }

        if (body) {
            for (const element of body.querySelectorAll('*')) {
                const style = window.getComputedStyle(element);
                if (!style || style.display === 'none' || style.visibility === 'hidden') {
                    continue;
                }
                const rect = element.getBoundingClientRect();
                if (rect.width <= 0 && rect.height <= 0) {
                    continue;
                }
                if (rect.right > viewportWidth + 1 || rect.left < -1) {
                    // Ancestors that clip horizontally (overflow: hidden/clip/auto/scroll)
                    // contain the element, so it cannot cause document-level scrolling.
                    // Map panes, off-canvas UI, and scroll containers are expected here;
                    // real overflow is still caught by document/body scrollWidth.
                    if (clippedByAncestorHorizontally(element)) {
                        continue;
                    }
                    overflowingElements.push({
                        selector: selectorOf(element),
                        left: Math.round(rect.left * 100) / 100,
                        right: Math.round(rect.right * 100) / 100,
                        width: Math.round(rect.width * 100) / 100,
                    });
                    if (overflowingElements.length >= 10) {
                        break;
                    }
                }
            }
        }

        function visibleElement(selector) {
            const candidates = Array.from(document.querySelectorAll(selector));
            return candidates.find((element) => {
                const style = window.getComputedStyle(element);
                const rect = element.getBoundingClientRect();
                return style.display !== 'none'
                    && style.visibility !== 'hidden'
                    && Number(style.opacity || 1) > 0.01
                    && rect.width > 0
                    && rect.height > 0
                    && !element.closest('[hidden]');
            }) ?? null;
        }

        for (const selector of criticalSelectors) {
            const element = visibleElement(selector);

            if (!element) {
                failures.push('missing or invisible critical element: ' + selector);
                continue;
            }

            const rect = element.getBoundingClientRect();
            const style = window.getComputedStyle(element);
            const centerX = rect.left + rect.width / 2;
            const centerY = rect.top + rect.height / 2;
            const hit = document.elementFromPoint(
                Math.min(Math.max(centerX, 0), viewportWidth - 1),
                Math.min(Math.max(centerY, 0), viewportHeight - 1),
            );
            const clickable = Boolean(hit && (hit === element || element.contains(hit)));
            const insideViewport = rect.top >= -1
                && rect.left >= -1
                && rect.bottom <= viewportHeight + 1
                && rect.right <= viewportWidth + 1;
            let clipped = false;

            for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
                if (ancestor === document.body || ancestor === document.documentElement) {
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
                    clipped = true;
                    break;
                }
            }

            const isCta = ctaSelectorSet.has(selector);

            checked.push({
                selector,
                left: Math.round(rect.left * 100) / 100,
                top: Math.round(rect.top * 100) / 100,
                width: Math.round(rect.width * 100) / 100,
                height: Math.round(rect.height * 100) / 100,
                clickable,
                isCta,
            });

            if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity || 1) <= 0.01) {
                failures.push('critical element is not visible: ' + selector);
            }
            if (rect.width < ${MIN_TOUCH_TARGET} || rect.height < ${MIN_TOUCH_TARGET}) {
                if (isCta) {
                    failures.push('CTA smaller than ${MIN_TOUCH_TARGET}x${MIN_TOUCH_TARGET}: ' + selector + ' (' + Math.round(rect.width) + 'x' + Math.round(rect.height) + ')');
                }
            }
            if (!insideViewport) {
                failures.push('critical element extends outside viewport: ' + selector);
            }
            if (clipped) {
                failures.push('critical element is clipped by a scroll container: ' + selector);
            }
            if (!clickable) {
                failures.push('critical element is covered or not clickable: ' + selector);
            }
            if (isCta && rect.top < viewportHeight * ${THUMB_ZONE_RATIO}) {
                failures.push('CTA is outside the thumb zone: ' + selector + ' (top=' + Math.round(rect.top) + ', viewport=' + viewportHeight + ')');
            }
        }

        const mapReport = [];
        for (const selector of mapSelectors) {
            const element = visibleElement(selector);
            if (!element) {
                failures.push('missing fullscreen map: ' + selector);
                continue;
            }
            const rect = element.getBoundingClientRect();
            mapReport.push({
                selector,
                left: Math.round(rect.left * 100) / 100,
                top: Math.round(rect.top * 100) / 100,
                width: Math.round(rect.width * 100) / 100,
                height: Math.round(rect.height * 100) / 100,
            });
            if (rect.left > 1 || rect.top > 1 || rect.right < viewportWidth - 1 || rect.bottom < viewportHeight - 1) {
                failures.push('map is not fullscreen: ' + selector + ' (' + Math.round(rect.left) + ',' + Math.round(rect.top) + ' ' + Math.round(rect.width) + 'x' + Math.round(rect.height) + ')');
            }
        }

        return {
            viewportWidth,
            viewportHeight,
            documentScrollWidth: documentElement ? documentElement.scrollWidth : 0,
            bodyScrollWidth: body ? body.scrollWidth : 0,
            overflowingElements,
            failures,
            checked,
            maps: mapReport,
        };
    })()`;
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

export async function runMobileUiCheck(options = {}) {
    const fixturesDir = options.fixturesDir;
    const publicDir = options.publicDir;
    const baselinesDir = options.baselinesDir;
    const appUrl = options.appUrl ?? '';
    const updateBaselines = Boolean(options.updateBaselines);
    const viewports = options.viewports ?? MOBILE_UI_VIEWPORTS;

    if (!fixturesDir || !existsSync(fixturesDir)) {
        throw new Error(`Mobile UI fixtures directory not found: ${fixturesDir ?? ''}`);
    }
    if (!publicDir || !existsSync(publicDir)) {
        throw new Error(`Public directory not found: ${publicDir ?? ''}`);
    }
    if (!baselinesDir) {
        throw new Error('Baselines directory is required');
    }

    const manifestPath = resolve(fixturesDir, 'manifest.json');
    if (!existsSync(manifestPath)) {
        throw new Error(`Mobile UI fixture manifest not found: ${manifestPath}`);
    }

    const fixtures = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (!Array.isArray(fixtures) || fixtures.length === 0) {
        throw new Error('Mobile UI fixture manifest is empty');
    }

    mkdirSync(baselinesDir, { recursive: true });

    const { server, origin } = await startFixtureServer(fixtures, publicDir, appUrl);
    let browser;

    try {
        browser = await launchBrowser();
        const summary = { viewports: [], screenshots: 0, updated: 0, compared: 0 };

        for (const viewport of viewports) {
            const { width, height } = viewport;
            const context = await browser.newContext({
                viewport: { width, height },
                deviceScaleFactor: 1,
                isMobile: true,
                hasTouch: true,
            });
            await context.route('**/*', (route) => {
                const url = route.request().url();
                if (url.startsWith(origin) || url.startsWith('data:') || url.startsWith('blob:')) {
                    route.continue();
                } else {
                    route.abort();
                }
            });

            const page = await context.newPage();

            try {
                for (const fixture of fixtures) {
                    const url = `${origin}${fixture.route}?state=${encodeURIComponent(fixture.name)}`;
                    await page.goto(url, { waitUntil: 'load', timeout: 30000 });
                    await page.addStyleTag({
                        content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}',
                    });
                    await waitForSettledState(page);

                    const metrics = await page.evaluate(buildMeasureExpression(fixture, viewport));
                    validateOverflowMetrics(metrics, width);
                    validateCriticalElementReport(metrics, width, height);

                    const screenshotBuffer = await page.screenshot({
                        type: 'png',
                        fullPage: false,
                        animations: 'disabled',
                    });
                    const fileName = baselineFileName(fixture.name, width, height);
                    const baselinePath = resolve(baselinesDir, fileName);

                    if (updateBaselines) {
                        writeFileSync(baselinePath, screenshotBuffer);
                        summary.updated += 1;
                    } else if (!existsSync(baselinePath)) {
                        throw new Error(
                            `Missing screenshot baseline ${baselinePath}. `
                            + 'Generate baselines with: UPDATE_MOBILE_UI_BASELINES=1 php artisan test --filter=MobileUiPlaywrightTest',
                        );
                    } else {
                        assertScreenshotMatchesBaseline(
                            fixture.name,
                            width,
                            height,
                            screenshotBuffer,
                            readFileSync(baselinePath),
                        );
                        summary.compared += 1;
                    }

                    summary.screenshots += 1;
                }
            } finally {
                await context.close();
            }

            summary.viewports.push({ width, height, fixtures: fixtures.length });
        }

        return summary;
    } finally {
        try {
            if (browser) {
                await browser.close();
            }
        } finally {
            server.closeAllConnections?.();
            await new Promise((resolveServer) => server.close(resolveServer));
        }
    }
}

function parseArgs(argv) {
    const options = {
        fixturesDir: '',
        publicDir: '',
        baselinesDir: resolve('tests/Browser/baselines'),
        appUrl: '',
        updateBaselines: process.env.UPDATE_MOBILE_UI_BASELINES === '1',
    };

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

        switch (key) {
            case '--fixtures-dir':
                options.fixturesDir = readValue();
                break;
            case '--public-dir':
                options.publicDir = readValue();
                break;
            case '--baselines-dir':
                options.baselinesDir = readValue();
                break;
            case '--app-url':
                options.appUrl = readValue();
                break;
            case '--update-baselines':
                options.updateBaselines = true;
                break;
            default:
                throw new Error(`Unknown argument: ${argument}`);
        }
    }

    return options;
}

async function main() {
    const summary = await runMobileUiCheck(parseArgs(process.argv.slice(2)));
    console.log(JSON.stringify(summary));
}

const entrypoint = process.argv[1] ? resolve(process.argv[1]) : '';

if (entrypoint === fileURLToPath(import.meta.url)) {
    main().catch((error) => {
        console.error(`Mobile UI check failed: ${error?.message || String(error)}`);
        process.exitCode = 1;
    });
}
