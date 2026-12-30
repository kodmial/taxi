import { describe, expect, it } from 'vitest';
import {
    isJavaScriptContentType,
    PWA_SMOKE_BROWSER_USER_AGENT_FLAG,
    PWA_SMOKE_USER_AGENT,
    SW_REQUEST_PATH,
    validateNoServiceWorkerRegistration,
    validateOfflineCacheState,
    validateServiceWorkerRegistration,
    validateServiceWorkerResponse,
} from './pwa-smoke.mjs';

const ORIGIN = 'https://taxi.example';
const SCOPE = `${ORIGIN}/`;

describe('PWA smoke validation', () => {
    it('launches Chrome with a real mobile browser User-Agent for service-worker fetches', () => {
        expect(PWA_SMOKE_USER_AGENT).toContain('Mozilla/5.0');
        expect(PWA_SMOKE_USER_AGENT).toContain('Mobile');
        expect(PWA_SMOKE_BROWSER_USER_AGENT_FLAG).toBe(`--user-agent=${PWA_SMOKE_USER_AGENT}`);
    });

    it('accepts the service worker route only with HTTP 200, JS MIME and substituted version', () => {
        expect(SW_REQUEST_PATH).toBe('/sw.js');
        expect(isJavaScriptContentType('text/javascript; charset=utf-8')).toBe(true);
        expect(isJavaScriptContentType('application/javascript')).toBe(true);
        expect(isJavaScriptContentType('application/x-javascript')).toBe(true);
        expect(isJavaScriptContentType('text/html')).toBe(false);
        expect(isJavaScriptContentType('')).toBe(false);

        const response = {
            status: 200,
            contentType: 'text/javascript',
            body: "const CACHE_NAME = 'taxi-static-1.0.0-abc1234';",
        };

        expect(validateServiceWorkerResponse(`${ORIGIN}/sw.js`, response)).toBe(response);
    });

    it('rejects /sw.js failures with non-zero-worthy errors', () => {
        expect(() => validateServiceWorkerResponse(`${ORIGIN}/sw.js`, {
            status: 404,
            contentType: 'text/html',
            body: 'missing',
        })).toThrow(/expected HTTP 200, got HTTP 404/);

        expect(() => validateServiceWorkerResponse(`${ORIGIN}/sw.js`, {
            status: 200,
            contentType: 'text/html',
            body: 'not js',
        })).toThrow(/expected a JavaScript MIME type/);

        expect(() => validateServiceWorkerResponse(`${ORIGIN}/sw.js`, {
            status: 200,
            contentType: 'application/javascript',
            body: '   ',
        })).toThrow(/non-empty JavaScript body/);

        expect(() => validateServiceWorkerResponse(`${ORIGIN}/sw.js`, {
            status: 200,
            contentType: 'application/javascript',
            body: "const CACHE_NAME = 'taxi-static-__SW_VERSION__';",
        })).toThrow(/version placeholder/);
    });

    it('validates ready/active registration and exact root scope', () => {
        const valid = {
            serviceWorkerAvailable: true,
            secureContext: true,
            found: true,
            active: true,
            readyScope: SCOPE,
            scope: SCOPE,
            expectedScope: SCOPE,
        };

        expect(validateServiceWorkerRegistration(valid, ORIGIN)).toBe(valid);

        expect(() => validateServiceWorkerRegistration({ ...valid, serviceWorkerAvailable: false }, ORIGIN))
            .toThrow(/navigator\.serviceWorker is unavailable/);
        expect(() => validateServiceWorkerRegistration({ ...valid, secureContext: false }, ORIGIN))
            .toThrow(/isSecureContext is not true/);
        expect(() => validateServiceWorkerRegistration({ ...valid, found: false }, ORIGIN))
            .toThrow(/getRegistration\("\/sw\.js"\) returned no registration/);
        expect(() => validateServiceWorkerRegistration({ ...valid, active: false }, ORIGIN))
            .toThrow(/no active service worker/);
        expect(() => validateServiceWorkerRegistration({ ...valid, scope: `${ORIGIN}/client/` }, ORIGIN))
            .toThrow(/service worker scope mismatch/);
        expect(() => validateServiceWorkerRegistration({ ...valid, readyScope: null }, ORIGIN))
            .toThrow(/service worker scope mismatch/);
        expect(() => validateServiceWorkerRegistration({ ...valid, expectedScope: `${ORIGIN}/client/` }, ORIGIN))
            .toThrow(/does not match root scope/);
    });

    it('requires /login and /register to remain outside service worker registration', () => {
        const clean = { serviceWorkerAvailable: true, controller: false, scopes: [] };

        expect(validateNoServiceWorkerRegistration(clean, `${ORIGIN}/login`)).toBe(clean);
        expect(() => validateNoServiceWorkerRegistration({ ...clean, controller: true }, `${ORIGIN}/login`))
            .toThrow(/unexpectedly controlled/);
        expect(() => validateNoServiceWorkerRegistration({ ...clean, scopes: [SCOPE] }, `${ORIGIN}/register`))
            .toThrow(/registration exists/);
        expect(() => validateNoServiceWorkerRegistration({ ...clean, serviceWorkerAvailable: false }, `${ORIGIN}/login`))
            .toThrow(/navigator\.serviceWorker is unavailable/);
    });

    it('allows only offline page and versioned Vite assets in Cache Storage', () => {
        const valid = {
            names: ['taxi-static-1.0.0-abc1234'],
            paths: ['/offline.html', '/build/assets/app-abc.js'],
        };

        expect(validateOfflineCacheState(valid)).toBe(valid);
        expect(() => validateOfflineCacheState({ names: [], paths: [] })).toThrow(/no Cache Storage entries/);
        expect(() => validateOfflineCacheState({
            names: ['taxi-static-__SW_VERSION__'],
            paths: ['/offline.html'],
        })).toThrow(/unsubstituted version placeholder/);
        expect(() => validateOfflineCacheState({
            names: ['taxi-static-1.0.0-abc1234'],
            paths: ['/api/orders/active'],
        })).toThrow(/unexpected cached request \/api\/orders\/active/);
        expect(() => validateOfflineCacheState({
            names: ['taxi-static-1.0.0-abc1234'],
            paths: ['/client'],
        })).toThrow(/unexpected cached request \/client/);
    });
});
