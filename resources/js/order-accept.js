import { redirectToActiveOrder } from './driver-home.js';
import { readCsrfToken, redirectToLogin } from './driver-online.js';
import { DRIVER_ORDER_ACCEPTED_EVENT, dispatchDriverEvent } from './driver-events.js';

export const ORDER_ACCEPT_ENDPOINT_PREFIX = '/api/orders/';

function resolveLocation() {
    return globalThis.window?.location ?? globalThis.location ?? null;
}

export function orderAcceptUrl(orderId) {
    const id = orderId === null || orderId === undefined ? '' : String(orderId).trim();

    return `${ORDER_ACCEPT_ENDPOINT_PREFIX}${encodeURIComponent(id)}/accept`;
}

export function acceptHeaders(token) {
    const headers = {
        Accept: 'application/json',
    };

    if (typeof token === 'string' && token.length > 0) {
        headers['X-CSRF-TOKEN'] = token;
    }

    return headers;
}

function applyAcceptError(container, text) {
    if (!container || typeof container.querySelectorAll !== 'function') {
        return false;
    }

    const elements = container.querySelectorAll('[data-order-accept-error]');

    if (!elements || elements.length === 0) {
        return false;
    }

    elements.forEach((element) => {
        element.textContent = text;
        element.hidden = text === '';

        if (typeof element.setAttribute === 'function') {
            element.setAttribute('role', 'alert');
        }
    });

    return true;
}

export function showAcceptError(root, message, fallbackRoot = null) {
    const text = typeof message === 'string' ? message : '';

    if (applyAcceptError(root, text)) {
        return;
    }

    if (fallbackRoot && fallbackRoot !== root) {
        applyAcceptError(fallbackRoot, text);
    }
}

export async function acceptOrder(orderId, options = {}) {
    const root = options.root ?? (typeof document !== 'undefined' ? document : null);
    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    const location = options.location ?? resolveLocation();
    const token = options.token ?? (root && typeof root.querySelector === 'function'
        ? readCsrfToken(root)
        : '');
    const url = options.url ?? orderAcceptUrl(orderId);
    const body = options.body ?? '{}';

    if (typeof fetchImpl !== 'function') {
        return { ok: false, status: 0, payload: null, networkError: true };
    }

    let response;

    try {
        response = await fetchImpl(url, {
            method: 'POST',
            credentials: 'same-origin',
            headers: acceptHeaders(token),
            body,
        });
    } catch {
        return { ok: false, status: 0, payload: null, networkError: true };
    }

    let payload = null;

    if (response && typeof response.json === 'function') {
        try {
            payload = await response.json();
        } catch {
            payload = null;
        }
    }

    const status = response && typeof response.status === 'number' ? response.status : 0;
    const ok = response && typeof response.ok === 'boolean'
        ? response.ok
        : status >= 200 && status < 300;

    if (status === 401) {
        redirectToLogin(location);
    }

    return { ok: Boolean(ok), status, payload, networkError: false };
}

function resolveFormUrl(form, orderId) {
    if (orderId !== null && orderId !== undefined) {
        return orderAcceptUrl(orderId);
    }

    const action = form && typeof form.getAttribute === 'function'
        ? form.getAttribute('action')
        : null;

    if (typeof action === 'string' && action.trim() !== '') {
        return action;
    }

    const id = form && typeof form.getAttribute === 'function'
        ? form.getAttribute('data-order-id')
        : null;

    if (id !== null && String(id).trim() !== '') {
        return orderAcceptUrl(id);
    }

    if (form && typeof form.action === 'string' && form.action.trim() !== '') {
        return form.action;
    }

    return orderAcceptUrl(id);
}

export async function submitOrderAcceptForm(form, options = {}) {
    const root = options.root ?? (typeof document !== 'undefined' ? document : null);
    const url = resolveFormUrl(form, options.orderId);
    const result = await acceptOrder(options.orderId, { ...options, root, url });

    if (!result.ok) {
        const fallback = form && typeof form.getAttribute === 'function'
            ? form.getAttribute(`data-error-${result.status}`)
                || form.getAttribute('data-generic-error')
                || 'Could not accept order.'
            : 'Could not accept order.';
        const networkFallback = form && typeof form.getAttribute === 'function'
            ? form.getAttribute('data-network-error') || fallback
            : fallback;

        showAcceptError(
            form,
            result.networkError ? networkFallback : (result.payload?.message || fallback),
            root,
        );

        return result;
    }

    showAcceptError(form, '', root);
    dispatchDriverEvent(root, DRIVER_ORDER_ACCEPTED_EVENT, {
        orderId: options.orderId,
        payload: result.payload,
    });

    if (options.redirect !== false) {
        redirectToActiveOrder(options.location ?? resolveLocation());
    }

    options.onAccepted?.(result.payload, result);

    return result;
}

const inFlightForms = new WeakSet();
const initializedAcceptForms = new WeakSet();

export function initOrderAcceptForms(root = typeof document !== 'undefined' ? document : null, options = {}) {
    if (!root || typeof root.querySelectorAll !== 'function') {
        return;
    }

    root.querySelectorAll('[data-order-accept-form]').forEach((form) => {
        if (initializedAcceptForms.has(form)) {
            return;
        }

        initializedAcceptForms.add(form);

        form.addEventListener('submit', (event) => {
            event.preventDefault();

            if (inFlightForms.has(form)) {
                return;
            }

            inFlightForms.add(form);

            void submitOrderAcceptForm(form, { ...options, root }).finally(() => {
                inFlightForms.delete(form);
            });
        });
    });
}
