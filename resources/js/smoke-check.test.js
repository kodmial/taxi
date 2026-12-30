import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
    extractBaseUrl,
    extractViteAssets,
    normalizeBaseUrl,
    parseArgs,
    resolveBaseUrl,
    runSmokeChecks,
    SHELL_MARKERS,
} from '../../scripts/smoke-check.mjs';

function response(status, body, contentType = 'text/html') {
    return {
        status,
        headers: {
            get: (name) => (name.toLowerCase() === 'content-type' ? contentType : null),
        },
        async text() {
            return body;
        },
    };
}

const html = (body) =>
    `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/build/assets/app-123.css"><script type="module" src="/build/assets/app-456.js"></script></head><body><div id="main-content" data-role="passenger">${body}</div></body></html>`;

function fetchFor(overrides = {}) {
    const defaults = {
        '/health': response(200, JSON.stringify({ status: 'ok', checks: {} }), 'application/json'),
        '/': response(200, html(`<p>Taxi</p>`)),
        '/login': response(200, html('<input name="email"><input name="password">')),
        '/register': response(200, html('<select name="role"><option value="client">Client</option><option value="driver">Driver</option></select>')),
        '/build/assets/app-123.css': response(200, 'body{}', 'text/css'),
        '/build/assets/app-456.js': response(200, 'console.log(1)', 'text/javascript'),
        '/sw.js': response(200, "const CACHE_NAME = 'taxi-static-1.0.0-abc1234';", 'application/javascript'),
    };

    return (url, init) => {
        expect(init.headers['User-Agent']).toContain('Mobile');
        expect(init.headers['X-Pinggy-No-Screen']).toBeUndefined();

        const key = new URL(url).pathname;

        if (overrides[key]) {
            return Promise.resolve(overrides[key]);
        }

        return Promise.resolve(defaults[key] ?? response(404, 'not found'));
    };
}

describe('smoke-check', () => {
    it('extracts and normalizes the public URL from workflow artifacts or summaries', () => {
        expect(extractBaseUrl('Tunnel URL: https://b58caa7e795b0b.app.lhr.life/')).toBe(
            'https://b58caa7e795b0b.app.lhr.life/',
        );
        expect(normalizeBaseUrl('https://b58caa7e795b0b.app.lhr.life///')).toBe(
            'https://b58caa7e795b0b.app.lhr.life',
        );
        expect(
            resolveBaseUrl({
                stepSummary: 'Public URL: https://example.lhr.life/\nRun: https://github.com/kodmial/taxi/actions/runs/1',
            }),
        ).toBe('https://example.lhr.life');
        expect(resolveBaseUrl({ baseUrl: 'https://b58caa7e795b0b.app.lhr.life/' })).toBe(
            'https://b58caa7e795b0b.app.lhr.life',
        );
    });

    it('resolves the URL from the hosting workflow artifact and job output', () => {
        const artifactUrl = resolveBaseUrl({
            hostingRunId: '123',
            repository: 'kodmial/taxi',
            runGh: (args) => {
                expect(args).toEqual([
                    'run',
                    'download',
                    '123',
                    '--name',
                    'tunnel-url',
                    '--dir',
                    expect.any(String),
                    '--repo',
                    'kodmial/taxi',
                ]);
                const directory = args[args.indexOf('--dir') + 1];
                writeFileSync(join(directory, 'tunnel-url.txt'), 'https://artifact.lhr.life/\n');

                return '';
            },
        });

        expect(artifactUrl).toBe('https://artifact.lhr.life');

        const outputUrl = resolveBaseUrl({
            hostingRunId: '456',
            repository: 'kodmial/taxi',
            runGh: (args) => {
                if (args[0] === 'run') {
                    throw new Error('artifact expired');
                }

                expect(args[0]).toBe('api');
                expect(args[1]).toBe('repos/kodmial/taxi/actions/runs/456/jobs');
                expect(args[2]).toBe('--jq');

                return 'https://output.lhr.life/\n';
            },
        });

        expect(outputUrl).toBe('https://output.lhr.life');
    });

    it('parses workflow CLI arguments', () => {
        const args = parseArgs(['--base-url', 'https://example.lhr.life', '--timeout', '5']);

        expect(args.baseUrl).toBe('https://example.lhr.life');
        expect(args.timeoutMs).toBe(5000);
        expect(parseArgs(['--extract-url']).extractUrl).toBe(true);
    });

    it('extracts Vite asset URLs and rejects missing input', () => {
        expect(extractViteAssets(html(''), 'https://example.lhr.life')).toEqual([
            'https://example.lhr.life/build/assets/app-123.css',
            'https://example.lhr.life/build/assets/app-456.js',
        ]);
        expect(SHELL_MARKERS).toContain('id="main-content"');
        expect(extractViteAssets('<div>no assets</div>')).toEqual([]);
    });

    it('passes health, root, Vite asset, login and register checks', async () => {
        const result = await runSmokeChecks('https://example.lhr.life', {
            fetchImpl: fetchFor(),
        });

        expect(result.baseUrl).toBe('https://example.lhr.life');
        expect(result.assets).toEqual([
            'https://example.lhr.life/build/assets/app-123.css',
            'https://example.lhr.life/build/assets/app-456.js',
        ]);
        expect(result.checks.map((check) => check.name)).toEqual([
            'health',
            'root',
            'vite-asset',
            'vite-asset',
            'sw.js',
            'login',
            'register',
        ]);
    });

    it('fails with URL, status and body fragment for a 5xx or unhealthy response', async () => {
        await expect(
            runSmokeChecks('https://example.lhr.life', {
                fetchImpl: fetchFor({ '/health': response(503, '{"status":"error"}', 'application/json') }),
            }),
        ).rejects.toThrow(/health check failed for https:\/\/example\.lhr\.life\/health: expected HTTP 200, got HTTP 503; body:/);

        await expect(
            runSmokeChecks('https://example.lhr.life', {
                fetchImpl: fetchFor({ '/health': response(200, 'not-json', 'application/json') }),
            }),
        ).rejects.toThrow(/health check failed for https:\/\/example\.lhr\.life\/health: HTTP 200; invalid JSON; body:/);

        await expect(
            runSmokeChecks('https://example.lhr.life', {
                fetchImpl: fetchFor({ '/health': response(200, '{"status":"no"}', 'application/json') }),
            }),
        ).rejects.toThrow(/HTTP 200; expected status=ok/);
    });

    it('fails on redirects instead of following them', async () => {
        await expect(
            runSmokeChecks('https://example.lhr.life', {
                fetchImpl: fetchFor({ '/': response(302, 'Redirecting', 'text/html') }),
            }),
        ).rejects.toThrow(/root check failed for https:\/\/example\.lhr\.life\/: expected HTTP 200, got HTTP 302; body:/);
    });

    it('fails on missing shell marker or broken Vite asset', async () => {
        await expect(
            runSmokeChecks('https://example.lhr.life', {
                fetchImpl: fetchFor({ '/': response(200, '<!doctype html><html><head><meta name="viewport"></head><body>bare</body></html>') }),
            }),
        ).rejects.toThrow(/root check failed for https:\/\/example\.lhr\.life\/: HTTP 200; shell marker not found; body:/);

        await expect(
            runSmokeChecks('https://example.lhr.life', {
                fetchImpl: fetchFor({ '/build/assets/app-123.css': response(404, 'missing', 'text/css') }),
            }),
        ).rejects.toThrow(/Vite asset check failed for https:\/\/example\.lhr\.life\/build\/assets\/app-123\.css: expected HTTP 200/);
    });

    it('fails on missing login/register fields and reports network errors', async () => {
        await expect(
            runSmokeChecks('https://example.lhr.life', {
                fetchImpl: fetchFor({ '/login': response(200, html('<input name="email">')) }),
            }),
        ).rejects.toThrow(/login check failed for https:\/\/example\.lhr\.life\/login: HTTP 200; email\/password fields not found; body:/);

        await expect(
            runSmokeChecks('https://example.lhr.life', {
                fetchImpl: fetchFor({ '/register': response(200, html('<select name="role"></select>')) }),
            }),
        ).rejects.toThrow(/register check failed for https:\/\/example\.lhr\.life\/register: HTTP 200; role selection fields not found; body:/);

        await expect(
            runSmokeChecks('https://example.lhr.life', {
                fetchImpl: () => Promise.reject(new Error('network down')),
            }),
        ).rejects.toThrow(/Request failed for https:\/\/example\.lhr\.life\/health: network down/);
    });
    it('fails when /sw.js is missing a JS MIME type, has a bad status or keeps __SW_VERSION__', async () => {
        await expect(
            runSmokeChecks('https://example.lhr.life', {
                fetchImpl: fetchFor({
                    '/sw.js': response(200, 'const CACHE_NAME = "taxi-static-1.0.0-abc";', 'text/html'),
                }),
            }),
        ).rejects.toThrow(/sw\.js check failed for https:\/\/example\.lhr\.life\/sw\.js: expected a JavaScript MIME type/);

        await expect(
            runSmokeChecks('https://example.lhr.life', {
                fetchImpl: fetchFor({ '/sw.js': response(404, 'not found', 'text/html') }),
            }),
        ).rejects.toThrow(/sw\.js check failed for https:\/\/example\.lhr\.life\/sw\.js: expected HTTP 200, got HTTP 404/);

        await expect(
            runSmokeChecks('https://example.lhr.life', {
                fetchImpl: fetchFor({
                    '/sw.js': response(200, "const CACHE_NAME = 'taxi-static-__SW_VERSION__';", 'text/javascript'),
                }),
            }),
        ).rejects.toThrow(/service worker version placeholder was not substituted/);
    });
});
