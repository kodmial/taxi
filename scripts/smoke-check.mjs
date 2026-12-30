#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import {
    appendFileSync,
    existsSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    runPwaBrowserSmoke,
    SW_REQUEST_PATH,
    validateServiceWorkerResponse,
} from './pwa-smoke.mjs';

export { runPwaBrowserSmoke, validateServiceWorkerResponse };

export const PWA_SMOKE_CHECKS = Object.freeze({
    url: '/sw.js',
    mime: 'application/javascript',
    offlineUrl: '/offline.html',
    staticAssetPrefix: '/build/assets/',
    ready: 'navigator.serviceWorker.ready',
    registration: "navigator.serviceWorker.getRegistration('/sw.js')",
    scope: "registration.scope === new URL('/', location.href).href",
    authRoutes: ['/login', '/register'],
});

export const MOBILE_USER_AGENT =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36 TaxiSmoke/1.0';
export const SHELL_MARKERS = ['data-role=', 'id="main-content"', 'app-shell'];
export const REQUEST_TIMEOUT_MS = 30000;

function fragment(body) {
    return String(body ?? '').replace(/\s+/g, ' ').trim().slice(0, 240);
}

/**
 * Extract the public base URL from a step summary, artifact, or workflow output.
 */
export function extractBaseUrl(text) {
    const urls = [...String(text ?? '').matchAll(/https?:\/\/[^\s<>"'`)\]]+/gi)]
        .map((match) => match[0].replace(/[.,;:!?]+$/g, ''));

    if (urls.length === 0) {
        return null;
    }

    return (
        urls.find((url) => /\.lhr\.life(?::\d+)?(?:\/|$)/i.test(url)) ??
        urls.find((url) => /\.trycloudflare\.com(?:\/|$)/i.test(url)) ??
        urls.find((url) => !/^https?:\/\/(?:github\.com|api\.github\.com)/i.test(url)) ??
        urls[0]
    );
}

export function normalizeBaseUrl(raw) {
    const text = String(raw ?? '').trim();
    const candidate = /^https?:\/\//i.test(text) ? text : extractBaseUrl(text);

    if (!candidate) {
        throw new Error('base_url is required');
    }

    let parsed;

    try {
        parsed = new URL(candidate);
    } catch {
        throw new Error(`Invalid base_url: ${candidate}`);
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(`base_url must use http or https: ${candidate}`);
    }

    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/g, '');
}

function findFile(directory, filename) {
    if (!existsSync(directory)) {
        return null;
    }

    for (const entry of readdirSync(directory)) {
        const fullPath = join(directory, entry);
        const stat = statSync(fullPath);

        if (stat.isDirectory()) {
            const nested = findFile(fullPath, filename);

            if (nested) {
                return nested;
            }
        } else if (entry === filename) {
            return fullPath;
        }
    }

    return null;
}

function defaultRunGh(args) {
    return execFileSync('gh', args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    });
}

export function resolveBaseUrl(options = {}) {
    const {
        baseUrl = '',
        hostingRunId = '',
        stepSummary = '',
        stepSummaryFile = '',
        repository = process.env.GITHUB_REPOSITORY || '',
        runGh = defaultRunGh,
    } = options;

    if (String(baseUrl).trim() !== '') {
        return normalizeBaseUrl(baseUrl);
    }

    if (String(hostingRunId).trim() !== '') {
        const artifactDirectory = mkdtempSync(join(tmpdir(), 'taxi-smoke-'));

        try {
            try {
                const args = [
                    'run',
                    'download',
                    String(hostingRunId).trim(),
                    '--name',
                    'tunnel-url',
                    '--dir',
                    artifactDirectory,
                ];

                if (repository) {
                    args.push('--repo', repository);
                }

                runGh(args);

                const artifactFile = findFile(artifactDirectory, 'tunnel-url.txt');

                if (artifactFile) {
                    const extracted = extractBaseUrl(readFileSync(artifactFile, 'utf8'));

                    if (extracted) {
                        return normalizeBaseUrl(extracted);
                    }
                }
            } catch {
                // A completed hosting run may expose the URL through its output instead of a live artifact.
            }

            if (repository) {
                try {
                    const output = runGh([
                        'api',
                        `repos/${repository}/actions/runs/${String(hostingRunId).trim()}/jobs`,
                        '--jq',
                        '[.jobs[].outputs.base_url // empty] | map(select(length > 0)) | first // empty',
                    ]);
                    const extracted = extractBaseUrl(String(output));

                    if (extracted) {
                        return normalizeBaseUrl(extracted);
                    }
                } catch {
                    // Fall through to step-summary resolution.
                }
            }
        } finally {
            rmSync(artifactDirectory, { recursive: true, force: true });
        }
    }

    if (String(stepSummaryFile).trim() !== '') {
        const extracted = extractBaseUrl(readFileSync(String(stepSummaryFile).trim(), 'utf8'));

        if (extracted) {
            return normalizeBaseUrl(extracted);
        }
    }

    if (String(stepSummary).trim() !== '') {
        const summaryPath = String(stepSummary).trim();
        const text = existsSync(summaryPath) ? readFileSync(summaryPath, 'utf8') : summaryPath;
        const extracted = extractBaseUrl(text);

        if (extracted) {
            return normalizeBaseUrl(extracted);
        }
    }

    throw new Error(
        'base_url is required: pass --base-url, --hosting-run-id with a tunnel-url artifact/output, or --step-summary',
    );
}

export function parseArgs(argv) {
    const options = {
        baseUrl: '',
        hostingRunId: '',
        stepSummary: '',
        stepSummaryFile: '',
        timeoutMs: REQUEST_TIMEOUT_MS,
        extractUrl: false,
    };

    for (let index = 0; index < argv.length; index += 1) {
        const argument = argv[index];
        const equalsIndex = argument.indexOf('=');
        const key = equalsIndex >= 0 ? argument.slice(0, equalsIndex) : argument;
        const inlineValue = equalsIndex >= 0 ? argument.slice(equalsIndex + 1) : undefined;
        const readValue = () => {
            if (inlineValue !== undefined) {
                return inlineValue;
            }

            if (index + 1 >= argv.length) {
                throw new Error(`Missing value for ${key}`);
            }

            index += 1;

            return argv[index];
        };

        switch (key) {
            case '--extract-url':
                options.extractUrl = true;
                break;
            case '--base-url':
                options.baseUrl = readValue();
                break;
            case '--hosting-run-id':
                options.hostingRunId = readValue();
                break;
            case '--step-summary':
                options.stepSummary = readValue();
                break;
            case '--step-summary-file':
                options.stepSummaryFile = readValue();
                break;
            case '--timeout':
                options.timeoutMs = Number(readValue()) * 1000;
                break;
            case '--timeout-ms':
                options.timeoutMs = Number(readValue());
                break;
            default:
                throw new Error(`Unknown argument: ${argument}`);
        }
    }

    if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) {
        throw new Error('timeout must be a positive number');
    }

    return options;
}

export function extractViteAssets(html, baseUrl = '') {
    const references = [...String(html ?? '').matchAll(/(?:href|src)=["']([^"']+)["']/gi)]
        .map((match) => match[1].trim());
    const seen = new Set();
    const assets = [];

    for (const reference of references) {
        if (!/(?:^|\/)build\/assets\/[^?#]+\.(?:css|js)(?:[?#].*)?$/i.test(reference)) {
            continue;
        }

        const absolute = baseUrl ? new URL(reference, `${baseUrl}/`).href : reference;

        if (!seen.has(absolute)) {
            seen.add(absolute);
            assets.push(absolute);
        }
    }

    return assets;
}

async function fetchText(fetchImpl, url, headers, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const response = await fetchImpl(url, {
            method: 'GET',
            redirect: 'manual',
            headers: {
                'User-Agent': MOBILE_USER_AGENT,
                'X-Pinggy-No-Screen': 'true',
                ...headers,
            },
            signal: controller.signal,
        });
        const body = await response.text();

        return {
            status: Number(response.status),
            body,
            contentType: response.headers?.get?.('content-type') ?? '',
        };
    } catch (error) {
        const reason = error?.name === 'AbortError'
            ? `timeout after ${timeoutMs}ms`
            : (error?.message || String(error));

        throw new Error(`Request failed for ${url}: ${reason}`);
    } finally {
        clearTimeout(timer);
    }
}

function assertStatus(name, url, response, expectedStatus = 200) {
    if (response.status !== expectedStatus) {
        throw new Error(
            `${name} check failed for ${url}: expected HTTP ${expectedStatus}, got HTTP ${response.status}; body: ${fragment(response.body)}`,
        );
    }
}

function assertHtml(name, url, response) {
    assertStatus(name, url, response);

    if (!/<!doctype html>/i.test(response.body)) {
        throw new Error(`${name} check failed for ${url}: HTTP ${response.status}; missing HTML doctype; body: ${fragment(response.body)}`);
    }

    if (!/<meta\b[^>]*name=["']viewport["'][^>]*>/i.test(response.body)) {
        throw new Error(`${name} check failed for ${url}: HTTP ${response.status}; missing mobile viewport meta; body: ${fragment(response.body)}`);
    }
}

export async function runSmokeChecks(baseUrl, options = {}) {
    const normalizedBaseUrl = normalizeBaseUrl(baseUrl);
    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;

    if (typeof fetchImpl !== 'function') {
        throw new Error('fetch implementation is required');
    }

    const checks = [];
    const get = async (name, path, headers) => {
        const url = `${normalizedBaseUrl}${path}`;
        const response = await fetchText(fetchImpl, url, headers, timeoutMs);

        checks.push({ name, path, url, status: response.status });

        return { url, response };
    };

    const health = await get('health', '/health', { Accept: 'application/json' });
    assertStatus('health', health.url, health.response);

    let healthPayload;

    try {
        healthPayload = JSON.parse(health.response.body);
    } catch {
        throw new Error(
            `health check failed for ${health.url}: HTTP ${health.response.status}; invalid JSON; body: ${fragment(health.response.body)}`,
        );
    }

    if (healthPayload?.status !== 'ok') {
        throw new Error(
            `health check failed for ${health.url}: HTTP ${health.response.status}; expected status=ok, got ${JSON.stringify(healthPayload?.status)}; body: ${fragment(health.response.body)}`,
        );
    }

    const root = await get('root', '/', { Accept: 'text/html' });
    assertHtml('root', root.url, root.response);

    if (!SHELL_MARKERS.some((marker) => root.response.body.includes(marker))) {
        throw new Error(
            `root check failed for ${root.url}: HTTP ${root.response.status}; shell marker not found; body: ${fragment(root.response.body)}`,
        );
    }

    const assets = extractViteAssets(root.response.body, normalizedBaseUrl);

    if (assets.length === 0) {
        throw new Error(`root check failed for ${root.url}: HTTP ${root.response.status}; no Vite asset URL found; body: ${fragment(root.response.body)}`);
    }

    for (const assetUrl of assets) {
        const response = await fetchText(fetchImpl, assetUrl, { Accept: '*/*' }, timeoutMs);

        checks.push({ name: 'vite-asset', path: assetUrl, url: assetUrl, status: response.status });

        if (response.status !== 200 || response.body.trim() === '') {
            throw new Error(
                `Vite asset check failed for ${assetUrl}: expected HTTP 200 with a non-empty body, got HTTP ${response.status}; body: ${fragment(response.body)}`,
            );
        }
    }

    const serviceWorker = await get('sw.js', SW_REQUEST_PATH, { Accept: 'application/javascript' });
    validateServiceWorkerResponse(serviceWorker.url, serviceWorker.response);

    const login = await get('login', '/login', { Accept: 'text/html' });
    assertHtml('login', login.url, login.response);

    if (!/name=["']email["']/i.test(login.response.body) || !/name=["']password["']/i.test(login.response.body)) {
        throw new Error(`login check failed for ${login.url}: HTTP ${login.response.status}; email/password fields not found; body: ${fragment(login.response.body)}`);
    }

    const register = await get('register', '/register', { Accept: 'text/html' });
    assertHtml('register', register.url, register.response);

    if (
        !/name=["']role["']/i.test(register.response.body) ||
        !/value=["']client["']/i.test(register.response.body) ||
        !/value=["']driver["']/i.test(register.response.body)
    ) {
        throw new Error(`register check failed for ${register.url}: HTTP ${register.response.status}; role selection fields not found; body: ${fragment(register.response.body)}`);
    }

    return {
        baseUrl: normalizedBaseUrl,
        checks,
        assets,
    };
}

export function formatSummary(result) {
    const lines = [
        '## Smoke check passed',
        '',
        `- Base URL: ${result.baseUrl}`,
        `- User-Agent: ${MOBILE_USER_AGENT}`,
        `- Checks: ${result.checks.length}`,
        '',
        ...result.checks.map((check) => `- ${check.name}: HTTP ${check.status} ${check.url}`),
        ...(result.pwa
            ? [
                `- pwa-browser: service worker scope ${result.pwa.scope} at ${result.pwa.clientUrl}`,
                `- pwa-cache: ${result.pwa.cacheNames.join(', ')}`,
            ]
            : []),
    ];

    return `${lines.join('\n')}\n`;
}

function appendSummary(text) {
    if (process.env.GITHUB_STEP_SUMMARY) {
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
    }
}

async function main() {
    const options = parseArgs(process.argv.slice(2));

    if (options.extractUrl) {
        const text = options.stepSummaryFile
            ? readFileSync(options.stepSummaryFile, 'utf8')
            : readFileSync(0, 'utf8');
        const extracted = extractBaseUrl(text);

        if (!extracted) {
            throw new Error('No URL found in step summary input');
        }

        console.log(normalizeBaseUrl(extracted));

        return;
    }

    const baseUrl = resolveBaseUrl(options);
    const result = await runSmokeChecks(baseUrl, { timeoutMs: options.timeoutMs });
    const pwaResult = await runPwaBrowserSmoke(result.baseUrl, { timeoutMs: options.timeoutMs });
    result.pwa = pwaResult;
    const summary = formatSummary(result);

    console.log(`Smoke checks passed for ${result.baseUrl}`);
    console.log(`PWA smoke passed: scope=${pwaResult.scope}`);
    console.log(summary);
    appendSummary(summary);
}

const entrypoint = process.argv[1] ? resolve(process.argv[1]) : '';

if (entrypoint === fileURLToPath(import.meta.url)) {
    main().catch((error) => {
        const message = `Smoke check failed: ${error?.message || String(error)}`;

        console.error(message);
        appendSummary(`## Smoke check failed\n\n- ${message}`);
        process.exitCode = 1;
    });
}
