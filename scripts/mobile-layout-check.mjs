#!/usr/bin/env node
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchHeadlessBrowser } from './pwa-smoke.mjs';

export const MOBILE_VIEWPORT_WIDTH = 360;
export const MOBILE_VIEWPORT_HEIGHT = 800;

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

const OVERFLOW_EXPRESSION = `(() => {
    const viewportWidth = window.innerWidth;
    const documentElement = document.documentElement;
    const body = document.body;
    const overflowingElements = [];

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
                const id = element.id ? '#' + element.id : '';
                const className = typeof element.className === 'string' && element.className.trim() !== ''
                    ? '.' + element.className.trim().split(/\\s+/).slice(0, 3).join('.')
                    : '';

                overflowingElements.push({
                    selector: element.tagName.toLowerCase() + id + className,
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

    return {
        viewportWidth,
        documentScrollWidth: documentElement ? documentElement.scrollWidth : 0,
        bodyScrollWidth: body ? body.scrollWidth : 0,
        overflowingElements,
    };
})()`;

export function validateMobileLayout(metrics, expectedWidth = MOBILE_VIEWPORT_WIDTH) {
    if (!metrics || typeof metrics !== 'object') {
        throw new Error('Mobile layout check returned no metrics');
    }

    if (Number(metrics.viewportWidth) !== expectedWidth) {
        throw new Error(
            `Mobile layout viewport mismatch: expected ${expectedWidth}px, got ${metrics.viewportWidth}px`,
        );
    }

    const documentScrollWidth = Number(metrics.documentScrollWidth ?? 0);
    const bodyScrollWidth = Number(metrics.bodyScrollWidth ?? 0);

    if (documentScrollWidth > expectedWidth || bodyScrollWidth > expectedWidth) {
        throw new Error(
            `Mobile layout overflow at ${expectedWidth}px: document.scrollWidth=${documentScrollWidth}px, body.scrollWidth=${bodyScrollWidth}px`,
        );
    }

    const overflowingElements = Array.isArray(metrics.overflowingElements)
        ? metrics.overflowingElements
        : [];

    if (overflowingElements.length > 0) {
        const details = overflowingElements
            .map((element) => `${element.selector} (left=${element.left}, right=${element.right}, width=${element.width})`)
            .join('; ');

        throw new Error(`Mobile layout overflow at ${expectedWidth}px: ${details}`);
    }

    return metrics;
}

function rewriteHtml(html, origin, appUrl) {
    let output = String(html ?? '');

    if (appUrl) {
        output = output.split(appUrl).join(origin);
    }

    output = output.replace(/https?:\/\/localhost(?::\d+)?/g, origin);

    // Layout verification needs the rendered markup and compiled CSS only.
    // Removing scripts prevents external map/polling work from delaying or
    // changing the layout measurement.
    return output.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
}

function startStaticServer(html, publicDir, appUrl) {
    const publicRoot = resolve(publicDir);
    let origin = '';

    const server = createServer((request, response) => {
        try {
            const url = new URL(request.url ?? '/', 'http://127.0.0.1');
            const pathname = decodeURIComponent(url.pathname);

            if (pathname === '/' || pathname === '/client') {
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

            response.writeHead(200, {
                'Content-Type': MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
                'Cache-Control': 'no-store',
            });
            response.end(readFileSync(filePath));
        } catch (error) {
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

async function withTimeout(promise, timeoutMs, message) {
    let timer;

    return Promise.race([
        promise.finally(() => clearTimeout(timer)),
        new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(message)), timeoutMs);
        }),
    ]);
}

async function evaluate(client, expression, timeoutMs) {
    const response = await withTimeout(
        client.send('Runtime.evaluate', {
            expression,
            awaitPromise: true,
            returnByValue: true,
        }),
        timeoutMs,
        'Timed out evaluating the mobile layout in the browser',
    );

    if (response.exceptionDetails) {
        const details = response.exceptionDetails.exception?.description
            ?? response.exceptionDetails.text
            ?? 'unknown error';

        throw new Error(`Browser layout evaluation failed: ${details}`);
    }

    return response.result?.value;
}

export async function runMobileLayoutCheck(options = {}) {
    const width = Number(options.width ?? MOBILE_VIEWPORT_WIDTH);
    const height = Number(options.height ?? MOBILE_VIEWPORT_HEIGHT);
    const timeoutMs = options.timeoutMs ?? 30000;
    const htmlPath = options.htmlPath;

    if (!htmlPath || !existsSync(htmlPath)) {
        throw new Error(`HTML fixture not found: ${htmlPath ?? ''}`);
    }

    if (!options.publicDir || !existsSync(options.publicDir)) {
        throw new Error(`Public directory not found: ${options.publicDir ?? ''}`);
    }

    const html = readFileSync(htmlPath, 'utf8');
    const { server, origin } = await startStaticServer(html, options.publicDir, options.appUrl);
    let browser;

    try {
        browser = await launchHeadlessBrowser({
            timeoutMs: Math.max(15000, Math.min(timeoutMs, 30000)),
            args: options.browserArgs,
        });
    } catch (error) {
        server.closeAllConnections?.();
        await new Promise((resolveServer) => server.close(resolveServer));

        throw error;
    }

    try {
        const { client } = browser;
        await client.send('Page.enable');
        await client.send('Runtime.enable');
        await client.send('Network.enable');
        await client.send('Network.setBlockedURLs', { urls: ['https://*'] });
        await client.send('Emulation.setDeviceMetricsOverride', {
            width,
            height,
            deviceScaleFactor: 1,
            mobile: true,
        });

        const loaded = client.waitForEvent('Page.loadEventFired', timeoutMs);
        const navigation = await client.send('Page.navigate', { url: `${origin}/client` });

        if (navigation.errorText) {
            throw new Error(`Mobile layout navigation failed: ${navigation.errorText}`);
        }

        await loaded;

        const metrics = await evaluate(client, OVERFLOW_EXPRESSION, timeoutMs);

        return validateMobileLayout(metrics, width);
    } finally {
        browser.client.close();
        await browser.cleanup();
        await new Promise((resolveServer) => server.close(resolveServer));
    }
}

function parseArgs(argv) {
    const options = {
        htmlPath: '',
        publicDir: '',
        width: MOBILE_VIEWPORT_WIDTH,
        height: MOBILE_VIEWPORT_HEIGHT,
        appUrl: '',
        timeoutMs: 30000,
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
            case '--html':
                options.htmlPath = readValue();
                break;
            case '--public-dir':
                options.publicDir = readValue();
                break;
            case '--width':
                options.width = Number(readValue());
                break;
            case '--height':
                options.height = Number(readValue());
                break;
            case '--app-url':
                options.appUrl = readValue();
                break;
            case '--timeout':
                options.timeoutMs = Number(readValue()) * 1000;
                break;
            default:
                throw new Error(`Unknown argument: ${argument}`);
        }
    }

    return options;
}

async function main() {
    const metrics = await runMobileLayoutCheck(parseArgs(process.argv.slice(2)));

    console.log(JSON.stringify(metrics));
}

const entrypoint = process.argv[1] ? resolve(process.argv[1]) : '';

if (entrypoint === fileURLToPath(import.meta.url)) {
    main().catch((error) => {
        console.error(`Mobile layout check failed: ${error?.message || String(error)}`);
        process.exitCode = 1;
    });
}
