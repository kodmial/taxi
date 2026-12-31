import { readCsrfToken, redirectToLogin } from './driver-online.js';

export const ORDER_ARRIVE_ENDPOINT_PREFIX = '/driver/orders/';

function resolveLocation() {
    return globalThis.window?.location ?? globalThis.location ?? null;
}

function queryAll(root, selector) {
    if (!root || typeof root.querySelectorAll !== 'function') {
        return [];
    }

    try {
        return Array.from(root.querySelectorAll(selector));
    } catch {
        return [];
    }
}

export function orderArriveUrl(orderId) {
    const id = orderId === null || orderId === undefined ? '' : String(orderId).trim();

    return `${ORDER_ARRIVE_ENDPOINT_PREFIX}${encodeURIComponent(id)}/arrive`;
}

export function arriveHeaders(token) {
    const headers = {
        Accept: 'application/json',
    };

    if (typeof token === 'string' && token.length > 0) {
        headers['X-CSRF-TOKEN'] = token;
    }

    return headers;
}

function applyArriveError(container, text) {
    const elements = queryAll(container, '[data-order-arrive-error]');

    if (elements.length === 0) {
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

export function showArriveError(root, message, fallbackRoot = null) {
    const text = typeof message === 'string' ? message : '';

    if (applyArriveError(root, text)) {
        return;
    }

    if (fallbackRoot && fallbackRoot !== root) {
        applyArriveError(fallbackRoot, text);
    }
}

export function applyArrivedStatus(root, status = 'arrived') {
    const value = typeof status === 'string' && status.trim() !== '' ? status.trim() : 'arrived';

    queryAll(root, '[data-order-status]').forEach((element) => {
        element.textContent = value;

        if (typeof element.setAttribute === 'function') {
            element.setAttribute('data-order-status', value);
        }
    });

    queryAll(root, '[data-order-arrive-form]').forEach((form) => {
        form.hidden = true;

        const button = typeof form.querySelector === 'function'
            ? form.querySelector('button[type="submit"], button')
            : null;

        if (button) {
            button.disabled = true;
        }
    });

    return value;
}

export async function arriveOrder(orderId, options = {}) {
    const root = options.root ?? (typeof document !== 'undefined' ? document : null);
    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    const location = options.location ?? resolveLocation();
    const token = options.token ?? (root && typeof root.querySelector === 'function'
        ? readCsrfToken(root)
        : '');
    const url = options.url ?? orderArriveUrl(orderId);
    const body = options.body ?? '{}';

    if (typeof fetchImpl !== 'function') {
        return { ok: false, status: 0, payload: null, networkError: true };
    }

    let response;

    try {
        response = await fetchImpl(url, {
            method: 'POST',
            credentials: 'same-origin',
            headers: arriveHeaders(token),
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
        return orderArriveUrl(orderId);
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
        return orderArriveUrl(id);
    }

    if (form && typeof form.action === 'string' && form.action.trim() !== '') {
        return form.action;
    }

    return orderArriveUrl(id);
}

export async function submitOrderArriveForm(form, options = {}) {
    const root = options.root
        ?? form?.ownerDocument
        ?? (typeof document !== 'undefined' ? document : null);
    const url = resolveFormUrl(form, options.orderId);
    const result = await arriveOrder(options.orderId, { ...options, root, url });

    if (!result.ok) {
        const fallback = form && typeof form.getAttribute === 'function'
            ? form.getAttribute(`data-error-${result.status}`)
                || form.getAttribute('data-generic-error')
                || 'Не удалось отметить прибытие.'
            : 'Не удалось отметить прибытие.';
        const networkFallback = form && typeof form.getAttribute === 'function'
            ? form.getAttribute('data-network-error') || fallback
            : fallback;

        showArriveError(
            form,
            result.networkError ? networkFallback : (result.payload?.message || fallback),
            root,
        );

        return result;
    }

    showArriveError(form, '', root);
    applyArrivedStatus(root, result.payload?.status || 'arrived');
    // Show the start form/button for the new arrived status
    queryAll(root, '[data-order-start-form]').forEach((form) => {
        form.hidden = false;
    });
    queryAll(root, '[data-order-start-button]').forEach((button) => {
        button.disabled = false;
    });
    options.onArrived?.(result.payload, result);

    return result;
}

const inFlightForms = new WeakSet();

export function initOrderArriveForms(root = typeof document !== 'undefined' ? document : null, options = {}) {
    queryAll(root, '[data-order-arrive-form]').forEach((form) => {
        form.addEventListener('submit', (event) => {
            event.preventDefault();

            if (inFlightForms.has(form)) {
                return;
            }

            inFlightForms.add(form);

            void submitOrderArriveForm(form, { ...options, root }).finally(() => {
                inFlightForms.delete(form);
            });
        });
    });
}
