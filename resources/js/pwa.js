export const SERVICE_WORKER_URL = '/sw.js';
export const SERVICE_WORKER_SCOPE = '/';
export const PWA_SW_ENABLED_META = 'pwa-sw-enabled';
export const LOOPBACK_HOSTNAMES = ['localhost', '127.0.0.1', '[::1]'];
export const AUTH_REGISTRATION_EXCLUDED_PATHS = ['/login', '/register'];

export function isLoopbackHostname(hostname) {
    const normalized = String(hostname ?? '').toLowerCase();

    return LOOPBACK_HOSTNAMES.includes(normalized);
}

export function isServiceWorkerEnabledInMarkup(root = globalThis.document) {
    if (!root || typeof root.querySelector !== 'function') {
        return false;
    }

    const meta = root.querySelector('meta[name="pwa-sw-enabled"]');

    return meta?.getAttribute?.('content') === '1';
}

export function shouldRegisterServiceWorker(options = {}) {
    const isProduction = options.isProduction ?? options.production ?? (import.meta.env.PROD === true);
    const root = options.root ?? globalThis.document;
    const markupEnabled = options.markupEnabled ?? options.metaEnabled ?? isServiceWorkerEnabledInMarkup(root);
    const secureContext = options.secureContext
        ?? (globalThis.window?.isSecureContext === true);
    const href = options.href
        ?? globalThis.window?.location?.href
        ?? globalThis.location?.href
        ?? '';
    const serviceWorker = options.serviceWorker
        ?? globalThis.navigator?.serviceWorker;

    if (!isProduction || !markupEnabled || !secureContext) {
        return false;
    }

    let parsedUrl;

    try {
        parsedUrl = new URL(href);
    } catch {
        return false;
    }

    if (parsedUrl.protocol !== 'https:' || isLoopbackHostname(parsedUrl.hostname)) {
        return false;
    }

    if (AUTH_REGISTRATION_EXCLUDED_PATHS.includes(parsedUrl.pathname)) {
        return false;
    }

    return Boolean(serviceWorker && typeof serviceWorker.register === 'function');
}

export async function registerServiceWorker(options = {}) {
    if (!shouldRegisterServiceWorker(options)) {
        return null;
    }

    const serviceWorker = options.serviceWorker
        ?? globalThis.navigator?.serviceWorker;

    try {
        return await serviceWorker.register(SERVICE_WORKER_URL);
    } catch (error) {
        options.onError?.(error);

        return null;
    }
}

export function initServiceWorker(options = {}) {
    return registerServiceWorker(options);
}
