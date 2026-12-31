import { redirectToClientHome } from './client-home.js';
import { redirectToDriverHome } from './driver-home.js';
import { readCsrfToken, redirectToLogin } from './driver-online.js';
import { renderOrderPanel } from './order-polling.js';

export const ORDER_CANCEL_ENDPOINT_PREFIX = '/client/orders/';
export const ORDER_CANCEL_DRIVER_ENDPOINT_PREFIX = '/driver/orders/';
export const ORDER_CANCEL_CONFIRM_MESSAGE = 'Cancel this order?';
export const ORDER_CANCEL_DEFAULT_HOME_PATH = '/client';
export const ORDER_CANCEL_DRIVER_HOME_PATH = '/driver';
export const ORDER_CANCEL_NETWORK_ERROR = 'Соединение потеряно. Пробуем снова скоро.';
export const ORDER_CANCEL_GENERIC_ERROR = 'Не удалось отменить заказ.';
export const DRIVER_ACTIVE_ORDER_PAGE_SELECTOR = '[data-driver-active-order-page]';

const DEFAULT_ERROR_MESSAGES = {
    401: 'Ваша сессия истекла. Пожалуйста, войдите снова.',
    403: 'Вы не можете отменить этот заказ.',
    404: 'Заказ не найден.',
    409: 'Статус заказа изменился. Перезагрузите страницу.',
    419: 'Сессия истекла. Пожалуйста, перезагрузите страницу и попробуйте снова.',
    422: 'Запрос на отмену неверен.',
};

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

export function orderCancelUrl(orderId, prefix = ORDER_CANCEL_ENDPOINT_PREFIX) {
    const id = orderId === null || orderId === undefined ? '' : String(orderId).trim();

    return `${prefix}${encodeURIComponent(id)}/cancel`;
}

export function driverOrderCancelUrl(orderId) {
    return orderCancelUrl(orderId, ORDER_CANCEL_DRIVER_ENDPOINT_PREFIX);
}

export function cancelHeaders(token) {
    const headers = {
        Accept: 'application/json',
    };

    if (typeof token === 'string' && token.length > 0) {
        headers['X-CSRF-TOKEN'] = token;
    }

    return headers;
}

export const cancelOrderHeaders = cancelHeaders;

function applyCancelError(container, text) {
    const elements = [
        ...queryAll(container, '[data-order-cancel-error]'),
        ...(container ? queryAll(container, '[data-order-error]') : []),
    ];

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

export function showCancelError(root, message, fallbackRoot = null) {
    const text = typeof message === 'string' ? message : '';

    if (applyCancelError(root, text)) {
        return;
    }

    if (fallbackRoot && fallbackRoot !== root) {
        applyCancelError(fallbackRoot, text);
    }
}

export function applyCancelledStatus(root, status = 'cancelled') {
    const value = typeof status === 'string' && status.trim() !== '' ? status.trim() : 'cancelled';

    queryAll(root, '[data-order-status]').forEach((element) => {
        element.textContent = value;

        if (typeof element.setAttribute === 'function') {
            element.setAttribute('data-order-status', value);
        }
    });

    queryAll(root, '[data-order-cancel-form]').forEach((form) => {
        form.hidden = true;

        const button = typeof form.querySelector === 'function'
            ? form.querySelector('button[type="submit"], button, [data-order-cancel-button]')
            : null;

        if (button) {
            button.disabled = true;
        }
    });

    return value;
}

function readAttribute(element, name) {
    if (!element || typeof element.getAttribute !== 'function') {
        return null;
    }

    try {
        const value = element.getAttribute(name);

        return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
    } catch {
        return null;
    }
}

function findFirst(candidates) {
    for (const candidate of candidates) {
        if (candidate) {
            return candidate;
        }
    }

    return null;
}

function resolveDriverActivePage(form, root) {
    return findFirst([
        typeof form?.closest === 'function' ? form.closest(DRIVER_ACTIVE_ORDER_PAGE_SELECTOR) : null,
        (typeof root?.matches === 'function' && root.matches(DRIVER_ACTIVE_ORDER_PAGE_SELECTOR)) ? root : null,
        typeof root?.closest === 'function' ? root.closest(DRIVER_ACTIVE_ORDER_PAGE_SELECTOR) : null,
        typeof root?.querySelector === 'function' ? root.querySelector(DRIVER_ACTIVE_ORDER_PAGE_SELECTOR) : null,
    ]);
}

export function isDriverCancelContext(form, root, options = {}) {
    if (options.driver === true) {
        return true;
    }

    return resolveDriverActivePage(form, root) !== null;
}

function resolveDriverHomeUrl(form, root, options = {}) {
    if (typeof options.homeUrl === 'string' && options.homeUrl.trim() !== '') {
        return options.homeUrl.trim();
    }

    const fromForm = readAttribute(form, 'data-home-url');

    if (fromForm) {
        return fromForm;
    }

    const page = resolveDriverActivePage(form, root);
    const fromPage = readAttribute(page, 'data-driver-home-url');

    if (fromPage) {
        return fromPage;
    }

    return readAttribute(root, 'data-driver-home-url') || ORDER_CANCEL_DRIVER_HOME_PATH;
}

/**
 * Characters browsers normalize while parsing a URL: backslashes become
 * forward slashes for special schemes and tab/CR/LF are stripped, so a value
 * such as "/\evil.example" would be navigated as "//evil.example" and leave
 * the current origin.
 */
const UNSAFE_REDIRECT_CHARACTERS = /[\\\u0000-\u001f\u007f]/;

function resolveRedirectOrigin(location) {
    const source = location ?? resolveLocation();
    const base = typeof source?.origin === 'string' && source.origin !== ''
        ? source.origin
        : (typeof source?.href === 'string' ? source.href : '');

    if (base === '') {
        return null;
    }

    try {
        const origin = new URL(base).origin;

        // Opaque origins (e.g. "null") cannot be compared meaningfully.
        return typeof origin === 'string' && origin !== '' && origin !== 'null'
            ? origin
            : null;
    } catch {
        return null;
    }
}

function isSameOriginRedirect(redirect, origin) {
    if (origin === null) {
        return true;
    }

    try {
        return new URL(redirect, origin).origin === origin;
    } catch {
        return false;
    }
}

function resolveRedirectTarget(payload, fallback, location = null) {
    const redirect = typeof payload?.redirect === 'string' ? payload.redirect.trim() : '';

    if (!redirect.startsWith('/') || redirect.startsWith('//')) {
        return fallback;
    }

    if (UNSAFE_REDIRECT_CHARACTERS.test(redirect)) {
        return fallback;
    }

    return isSameOriginRedirect(redirect, resolveRedirectOrigin(location))
        ? redirect
        : fallback;
}

function findOrderPoller(page) {
    if (!page) {
        return null;
    }

    if (page.__orderPoller) {
        return page.__orderPoller;
    }

    const panel = typeof page.querySelector === 'function'
        ? page.querySelector('[data-order-poll]')
        : null;

    return panel?.__orderPoller ?? null;
}

/**
 * Stop the active-order polling and clear the active state after a
 * successful driver cancellation (CANCEL-01).
 */
export function clearDriverActiveOrderState(form, root) {
    const page = resolveDriverActivePage(form, root);

    if (!page) {
        return false;
    }

    const poller = findOrderPoller(page);

    if (poller) {
        if (typeof poller.clear === 'function') {
            poller.clear();
        }

        if (typeof poller.stop === 'function') {
            poller.stop({ reason: 'cancelled', finalState: 'stopped' });
        }

        return true;
    }

    renderOrderPanel(page, null);

    return true;
}

function resolveHomeUrl(form, root, options = {}) {
    if (typeof options.homeUrl === 'string' && options.homeUrl.trim() !== '') {
        return options.homeUrl.trim();
    }

    const fromForm = readAttribute(form, 'data-home-url');

    if (fromForm) {
        return fromForm;
    }

    const page = (typeof form?.closest === 'function' ? form.closest('[data-client-active-order-page]') : null)
        ?? (root && typeof root.matches === 'function' && root.matches('[data-client-active-order-page]') ? root : null)
        ?? (typeof root?.closest === 'function' ? root.closest('[data-client-active-order-page]') : null)
        ?? (typeof root?.querySelector === 'function' ? root.querySelector('[data-client-active-order-page]') : null);
    const fromPage = readAttribute(page, 'data-client-home-url');

    if (fromPage) {
        return fromPage;
    }

    const fromAttributeRoot = readAttribute(root, 'data-client-home-url');

    return fromAttributeRoot || ORDER_CANCEL_DEFAULT_HOME_PATH;
}

function resolveFormUrl(form, orderId, driver = false) {
    const prefix = driver ? ORDER_CANCEL_DRIVER_ENDPOINT_PREFIX : ORDER_CANCEL_ENDPOINT_PREFIX;

    if (orderId !== null && orderId !== undefined && String(orderId).trim() !== '') {
        return orderCancelUrl(orderId, prefix);
    }

    const action = readAttribute(form, 'action');

    if (action) {
        return action;
    }

    const id = readAttribute(form, 'data-order-id');

    if (id) {
        return orderCancelUrl(id, prefix);
    }

    if (form && typeof form.action === 'string' && form.action.trim() !== '') {
        return form.action;
    }

    return orderCancelUrl(readAttribute(form, 'data-order-id'), prefix);
}

function resolveConfirmMessage(form, options = {}) {
    if (typeof options.confirmMessage === 'string' && options.confirmMessage.trim() !== '') {
        return options.confirmMessage.trim();
    }

    return readAttribute(form, 'data-confirm')
        || readAttribute(form, 'data-confirm-message')
        || ORDER_CANCEL_CONFIRM_MESSAGE;
}

function requestConfirmation(options, message) {
    if (options.confirm === false) {
        return true;
    }

    const confirmImpl = typeof options.confirm === 'function'
        ? options.confirm
        : (typeof globalThis.window?.confirm === 'function'
            ? globalThis.window.confirm.bind(globalThis.window)
            : (typeof globalThis.confirm === 'function' ? globalThis.confirm : null));

    if (typeof confirmImpl !== 'function') {
        return true;
    }

    try {
        return Boolean(confirmImpl(message));
    } catch {
        return false;
    }
}

export async function cancelOrder(orderId, options = {}) {
    const root = options.root ?? (typeof document !== 'undefined' ? document : null);
    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    const location = options.location ?? resolveLocation();
    const token = options.token ?? (root && typeof root.querySelector === 'function'
        ? readCsrfToken(root)
        : '');
    const url = options.url ?? orderCancelUrl(orderId);
    const body = options.body ?? '{}';

    if (typeof fetchImpl !== 'function') {
        return { ok: false, status: 0, payload: null, networkError: true };
    }

    let response;

    try {
        response = await fetchImpl(url, {
            method: 'POST',
            credentials: 'same-origin',
            headers: cancelHeaders(token),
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

function errorMessage(form, result) {
    if (result.networkError) {
        return readAttribute(form, 'data-network-error') || ORDER_CANCEL_NETWORK_ERROR;
    }

    const payloadMessage = typeof result.payload?.message === 'string' && result.payload.message.trim() !== ''
        ? result.payload.message
        : null;

    if (payloadMessage) {
        return payloadMessage;
    }

    return readAttribute(form, `data-error-${result.status}`)
        || DEFAULT_ERROR_MESSAGES[result.status]
        || readAttribute(form, 'data-generic-error')
        || ORDER_CANCEL_GENERIC_ERROR;
}

export async function submitOrderCancelForm(form, options = {}) {
    const root = options.root
        ?? form?.ownerDocument
        ?? (typeof document !== 'undefined' ? document : null);

    if (!requestConfirmation(options, resolveConfirmMessage(form, options))) {
        return {
            ok: false,
            status: 0,
            payload: null,
            networkError: false,
            cancelled: false,
            confirmationDeclined: true,
        };
    }

    const driver = isDriverCancelContext(form, root, options);
    const url = resolveFormUrl(form, options.orderId, driver);
    const result = await cancelOrder(options.orderId, { ...options, root, url });

    if (!result.ok) {
        showCancelError(form, errorMessage(form, result), root);

        return { ...result, cancelled: false };
    }

    showCancelError(form, '', root);
    applyCancelledStatus(root, result.payload?.status || 'cancelled');

    if (driver) {
        clearDriverActiveOrderState(form, root);
    }

    options.onCancelled?.(result.payload, result);

    if (options.redirect !== false) {
        if (driver) {
            const location = options.location ?? resolveLocation();
            const target = resolveRedirectTarget(
                result.payload,
                resolveDriverHomeUrl(form, root, options),
                location,
            );

            redirectToDriverHome(location, target);
        } else {
            redirectToClientHome(
                options.location ?? resolveLocation(),
                resolveHomeUrl(form, root, options),
            );
        }
    }

    return { ...result, cancelled: true };
}

const inFlightForms = new WeakSet();
const initializedCancelForms = new WeakSet();

export function initOrderCancelForms(root = typeof document !== 'undefined' ? document : null, options = {}) {
    if (!root || typeof root.querySelectorAll !== 'function') {
        return;
    }

    queryAll(root, '[data-order-cancel-form]').forEach((form) => {
        if (initializedCancelForms.has(form)) {
            return;
        }

        initializedCancelForms.add(form);

        form.addEventListener('submit', (event) => {
            event.preventDefault();

            if (inFlightForms.has(form)) {
                return;
            }

            inFlightForms.add(form);

            void submitOrderCancelForm(form, { ...options, root }).finally(() => {
                inFlightForms.delete(form);
            });
        });
    });
}
