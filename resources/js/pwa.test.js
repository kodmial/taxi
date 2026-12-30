import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    initServiceWorker,
    isLoopbackHostname,
    isServiceWorkerEnabledInMarkup,
    LOOPBACK_HOSTNAMES,
    registerServiceWorker,
    shouldRegisterServiceWorker,
} from './pwa.js';

const publicRoot = 'https://taxi.example';

function swMock(registerImpl = vi.fn().mockResolvedValue({ scope: `${publicRoot}/` })) {
    return {
        register: registerImpl,
    };
}

function baseOptions(overrides = {}) {
    return {
        isProduction: true,
        markupEnabled: true,
        secureContext: true,
        href: `${publicRoot}/client`,
        serviceWorker: swMock(),
        ...overrides,
    };
}

afterEach(() => {
    vi.restoreAllMocks();
    delete globalThis.APP_ENV;
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.navigator;
});

describe('service worker registration predicate', () => {
    it('registers only for production HTTPS public pages with markup flag and serviceWorker support', () => {
        expect(shouldRegisterServiceWorker(baseOptions())).toBe(true);
    });

    it('requires the production build flag', () => {
        expect(shouldRegisterServiceWorker(baseOptions({ isProduction: false }))).toBe(false);
        expect(shouldRegisterServiceWorker(baseOptions({ isProduction: undefined }))).toBe(false);
    });

    it('requires the rendered pwa-sw-enabled meta flag with content 1', () => {
        const rootFor = (content) => ({
            querySelector: vi.fn(() => ({
                getAttribute: (name) => (name === 'content' ? content : null),
            })),
        });

        expect(isServiceWorkerEnabledInMarkup(rootFor('1'))).toBe(true);
        expect(isServiceWorkerEnabledInMarkup(rootFor('0'))).toBe(false);
        expect(isServiceWorkerEnabledInMarkup(rootFor(null))).toBe(false);
        expect(isServiceWorkerEnabledInMarkup(null)).toBe(false);

        expect(shouldRegisterServiceWorker(baseOptions({ markupEnabled: false }))).toBe(false);
        expect(shouldRegisterServiceWorker(baseOptions({ markupEnabled: undefined, root: rootFor('0') }))).toBe(false);
        expect(shouldRegisterServiceWorker(baseOptions({ markupEnabled: undefined, root: rootFor('1') }))).toBe(true);
    });

    it('requires a secure context and rejects HTTP even if a secure flag is supplied', () => {
        expect(shouldRegisterServiceWorker(baseOptions({ secureContext: false }))).toBe(false);
        expect(shouldRegisterServiceWorker(baseOptions({ href: 'http://taxi.example/client', secureContext: true }))).toBe(false);
        expect(shouldRegisterServiceWorker(baseOptions({ href: 'https://taxi.example/client', secureContext: true }))).toBe(true);
    });

    it('rejects localhost, 127.0.0.1 and bracketed IPv6 loopback hostnames', () => {
        expect(LOOPBACK_HOSTNAMES).toEqual(['localhost', '127.0.0.1', '[::1]']);

        for (const href of [
            'https://localhost/client',
            'https://localhost:8443/client',
            'https://127.0.0.1/client',
            'https://[::1]/client',
            'https://[::1]:8443/client',
            'https://LOCALHOST/client',
        ]) {
            expect(shouldRegisterServiceWorker(baseOptions({ href })), href).toBe(false);
        }

        expect(isLoopbackHostname(new URL('https://[::1]/').hostname)).toBe(true);
        expect(new URL('https://[::1]/').hostname).toBe('[::1]');
        expect(isLoopbackHostname('taxi.example')).toBe(false);
        expect(shouldRegisterServiceWorker(baseOptions({ href: 'https://127.0.0.2/client' }))).toBe(true);
        expect(shouldRegisterServiceWorker(baseOptions({ href: 'not a url' }))).toBe(false);
    });

    it('never registers on /login or /register even when the meta flag is present', () => {
        expect(shouldRegisterServiceWorker(baseOptions({ href: `${publicRoot}/login` }))).toBe(false);
        expect(shouldRegisterServiceWorker(baseOptions({ href: `${publicRoot}/register` }))).toBe(false);
        expect(shouldRegisterServiceWorker(baseOptions({ href: `${publicRoot}/login?next=/client` }))).toBe(false);
        expect(shouldRegisterServiceWorker(baseOptions({ href: `${publicRoot}/client` }))).toBe(true);
        expect(shouldRegisterServiceWorker(baseOptions({ href: `${publicRoot}/driver` }))).toBe(true);
    });

    it('requires navigator.serviceWorker with a register function', () => {
        expect(shouldRegisterServiceWorker(baseOptions({ serviceWorker: undefined }))).toBe(false);
        expect(shouldRegisterServiceWorker(baseOptions({ serviceWorker: {} }))).toBe(false);
        expect(shouldRegisterServiceWorker(baseOptions({ serviceWorker: { register: 'yes' } }))).toBe(false);
    });

    it('reads global browser state without depending on APP_ENV', () => {
        globalThis.document = {
            querySelector: (selector) => (selector === 'meta[name="pwa-sw-enabled"]'
                ? { getAttribute: () => '1' }
                : null),
        };
        globalThis.window = {
            isSecureContext: true,
            location: { href: 'https://taxi.example/driver' },
        };
        const register = vi.fn();
        globalThis.navigator = { serviceWorker: { register } };

        expect(shouldRegisterServiceWorker({ isProduction: true })).toBe(true);

        for (const appEnv of ['local', 'testing', 'staging', 'production']) {
            globalThis.APP_ENV = appEnv;
            expect(shouldRegisterServiceWorker({ isProduction: true }), appEnv).toBe(true);
        }
    });
});

describe('service worker registration lifecycle', () => {
    it('registers exactly /sw.js without an explicit scope and returns the registration', async () => {
        const registration = { scope: `${publicRoot}/` };
        const register = vi.fn().mockResolvedValue(registration);
        const options = baseOptions({ serviceWorker: { register } });

        await expect(registerServiceWorker(options)).resolves.toBe(registration);
        expect(register).toHaveBeenCalledTimes(1);
        expect(register).toHaveBeenCalledWith('/sw.js');
        expect(register.mock.calls[0]).toHaveLength(1);
    });

    it('does not register when any part of the predicate is false', async () => {
        const register = vi.fn();
        const serviceWorker = { register };

        await expect(registerServiceWorker(baseOptions({ serviceWorker, isProduction: false }))).resolves.toBeNull();
        await expect(registerServiceWorker(baseOptions({ serviceWorker, markupEnabled: false }))).resolves.toBeNull();
        await expect(registerServiceWorker(baseOptions({ serviceWorker, secureContext: false }))).resolves.toBeNull();
        await expect(registerServiceWorker(baseOptions({ serviceWorker, href: 'https://localhost/client' }))).resolves.toBeNull();
        await expect(registerServiceWorker(baseOptions({ serviceWorker, serviceWorker: undefined }))).resolves.toBeNull();

        expect(register).not.toHaveBeenCalled();
    });

    it('swallows registration failures so pages keep working', async () => {
        const error = new Error('registration denied');
        const onError = vi.fn();
        const register = vi.fn().mockRejectedValue(error);

        await expect(
            registerServiceWorker(baseOptions({ serviceWorker: { register }, onError })),
        ).resolves.toBeNull();
        expect(onError).toHaveBeenCalledWith(error);
    });

    it('initializes registration from the page entrypoint', async () => {
        const register = vi.fn().mockResolvedValue({ scope: `${publicRoot}/` });

        await expect(initServiceWorker(baseOptions({ serviceWorker: { register } }))).resolves.toEqual({
            scope: `${publicRoot}/`,
        });
        expect(register).toHaveBeenCalledWith('/sw.js');
    });
});
