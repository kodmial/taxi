import { redirectToActiveOrder } from './driver-home.js';
import {
    DRIVER_PROFILE_ERROR_CODE,
    appendProfileLink,
    readCsrfToken,
    redirectToLogin,
    refreshCsrfToken,
    resolveDriverProfileUrl,
} from './driver-online.js';
import {
    DRIVER_ORDER_ACCEPTED_EVENT,
    DRIVER_ORDER_ACCEPT_FAILED_EVENT,
    dispatchDriverEvent,
} from './driver-events.js';

export { refreshCsrfToken };

export const ORDER_ACCEPT_ENDPOINT_PREFIX = '/api/orders/';

export const ORDER_ACCEPT_MESSAGES = {
    401: 'Сессия истекла. Пожалуйста, перезагрузите страницу и попробуйте снова.',
    403: 'У вас нет доступа для принятия этого заказа.',
    404: 'Этот заказ не найден.',
    409: 'Заказ больше не доступен.',
    419: 'Сессия истекла. Пожалуйста, перезагрузите страницу и попробуйте снова.',
    422: 'Запрос на принятие заказа неверен. Пожалуйста, перезагрузите страницу и попробуйте снова.',
    generic: 'Не удалось принять заказ.',
    network: 'Сетевая ошибка. Пожалуйста, попробуйте снова.',
    profile: 'Профиль водителя неполный. Заполните модель, цвет и номер автомобиля.'};

/**
 * Determine whether a failed accept result is the profile-required conflict.
 */
export function isProfileRequiredAcceptError(result) {
    return result?.status === 409 && result?.payload?.code === DRIVER_PROFILE_ERROR_CODE;
}

const inFlightForms = new WeakSet();
const initializedAcceptForms = new WeakSet();

function safeQueryAll(root, selector) {
    if (!root || typeof root.querySelectorAll !== 'function') {
        return [];
    }

    try {
        return Array.from(root.querySelectorAll(selector));
    } catch {
        return [];
    }
}

function queryAllSelectors(root, selectors) {
    const found = [];
    const seen = new Set();

    selectors.forEach((selector) => {
        safeQueryAll(root, selector).forEach((element) => {
            if (element && !seen.has(element)) {
                seen.add(element);
                found.push(element);
            }
        });
    });

    return found;
}

function candidateRoots(root) {
    const candidates = [root, root?.ownerDocument];

    let parent = root?.parent ?? null;
    let depth = 0;

    while (parent && depth < 8) {
        candidates.push(parent);
        parent = parent.parent ?? null;
        depth += 1;
    }

    if (typeof globalThis.document !== 'undefined') {
        candidates.push(globalThis.document);
    }

    const roots = [];

    candidates.forEach((candidate) => {
        if (candidate && !roots.includes(candidate)) {
            roots.push(candidate);
        }
    });

    return roots;
}

function matchesAnySelector(element, selectors) {
    if (!element) {
        return false;
    }

    return selectors.some((selector) => {
        const attributeMatch = selector.match(/^\[([^\]]+)\]$/);

        if (attributeMatch) {
            return typeof element.getAttribute === 'function'
                && element.getAttribute(attributeMatch[1]) !== null;
        }

        if (typeof element.matches === 'function') {
            try {
                return element.matches(selector);
            } catch {
                return false;
            }
        }

        return false;
    });
}

function collectElements(root, selectors) {
    const found = [];
    const seen = new Set();
    const add = (element) => {
        if (element && !seen.has(element)) {
            seen.add(element);
            found.push(element);
        }
    };

    candidateRoots(root).forEach((candidate) => {
        if (matchesAnySelector(candidate, selectors)) {
            add(candidate);
        }

        queryAllSelectors(candidate, selectors).forEach(add);
    });

    return found;
}

function removeChildren(element) {
    if (!element) {
        return;
    }

    if (typeof element.replaceChildren === 'function') {
        try {
            element.replaceChildren();
            return;
        } catch {
            // Fall through to the generic removal path.
        }
    }

    if (Array.isArray(element.children)) {
        element.children.slice().forEach((child) => {
            if (typeof element.removeChild === 'function') {
                element.removeChild(child);
            } else if (Array.isArray(element.children)) {
                const index = element.children.indexOf(child);

                if (index >= 0) {
                    element.children.splice(index, 1);
                }
            }
        });
    }

    if (typeof element.textContent === 'string') {
        element.textContent = '';
    }
}

function findAvailableOrdersControllers(root) {
    const controllers = [];
    const seen = new Set();
    const add = (element) => {
        const controller = element?.__availableOrdersPoller;

        if (controller && !seen.has(controller)) {
            seen.add(controller);
            controllers.push(controller);
        }
    };

    candidateRoots(root).forEach(add);
    collectElements(root, ['[data-available-orders]', '[data-available-orders-panel]']).forEach(add);

    return controllers;
}

function findOrderPollers(root) {
    const pollers = [];
    const seen = new Set();
    const add = (element) => {
        const poller = element?.__orderPoller;

        if (poller && !seen.has(poller)) {
            seen.add(poller);
            pollers.push(poller);
        }
    };

    candidateRoots(root).forEach(add);
    collectElements(root, ['[data-order-poll]']).forEach(add);

    return pollers;
}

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

function applyAcceptError(container, text, options = {}) {
    if (!container || typeof container.querySelectorAll !== 'function') {
        return false;
    }

    let elements = [];

    try {
        elements = Array.from(container.querySelectorAll('[data-order-accept-error]'));
    } catch {
        elements = [];
    }

    if (!elements || elements.length === 0) {
        return false;
    }

    elements.forEach((element) => {
        element.textContent = text;
        element.hidden = text === '';

        if (typeof element.setAttribute === 'function') {
            element.setAttribute('role', 'alert');
        }

        if (text !== '' && options.profileUrl) {
            appendProfileLink(element, options.profileUrl);
        }
    });

    return true;
}

export function showAcceptError(root, message, fallbackRoot = null, options = {}) {
    const text = typeof message === 'string' ? message : '';

    if (applyAcceptError(root, text, options)) {
        return;
    }

    if (fallbackRoot && fallbackRoot !== root) {
        applyAcceptError(fallbackRoot, text, options);
    }
}

export function showAcceptPanelError(root, message, options = {}) {
    const text = typeof message === 'string' ? message : '';

    collectElements(root, [
        '[data-available-orders-accept-error]',
        '[data-order-accept-panel-error]',
    ]).forEach((element) => {
        if (typeof element.getAttribute === 'function' && element.getAttribute('data-order-accept-error') !== null) {
            return;
        }

        element.textContent = text;
        element.hidden = text === '';

        if (typeof element.setAttribute === 'function') {
            element.setAttribute('role', 'alert');
        }

        if (text !== '' && options.profileUrl) {
            appendProfileLink(element, options.profileUrl);
        }
    });
}

function clearAcceptErrors(root) {
    queryAllSelectors(root, ['[data-order-accept-error]']).forEach((element) => {
        element.textContent = '';
        element.hidden = true;

        if (typeof element.setAttribute === 'function') {
            element.setAttribute('role', 'alert');
        }
    });
    showAcceptPanelError(root, '');
}

function resetOrderPanelState(root) {
    collectElements(root, ['[data-order-panel]']).forEach((panel) => {
        if (typeof panel.setAttribute === 'function') {
            panel.setAttribute('data-order-state', 'empty');
            panel.setAttribute('data-order-id', '');
        }

        queryAllSelectors(panel, ['[data-order-details]']).forEach((element) => {
            element.hidden = true;
        });
        queryAllSelectors(panel, ['[data-order-empty]']).forEach((element) => {
            element.hidden = false;
        });
        queryAllSelectors(panel, ['[data-order-status]']).forEach((element) => {
            element.textContent = '';
            element.setAttribute?.('data-order-status', 'empty');
        });
        queryAllSelectors(panel, [
            '[data-order-pickup-address]',
            '[data-order-destination-address]',
            '[data-order-driver-name]',
            '[data-order-vehicle]',
        ]).forEach((element) => {
            element.textContent = '';
        });
        queryAllSelectors(panel, ['[data-order-error]', '[data-order-arrive-error]']).forEach((element) => {
            element.textContent = '';
            element.hidden = true;
        });
        queryAllSelectors(panel, ['[data-order-arrive-form]']).forEach((element) => {
            element.hidden = true;
        });
    });
}

function resetAvailableOrdersDom(root) {
    collectElements(root, ['[data-available-orders]', '[data-available-orders-panel]'])
        .forEach((panel) => {
            if (typeof panel.setAttribute === 'function') {
                panel.setAttribute('data-available-orders-state', 'stopped');
                panel.setAttribute('data-available-orders-count', '0');
            }

            queryAllSelectors(panel, ['[data-available-orders-list]']).forEach((list) => {
                removeChildren(list);
                list.hidden = true;
            });
            queryAllSelectors(panel, ['[data-available-orders-empty]']).forEach((element) => {
                element.hidden = true;
            });
            queryAllSelectors(panel, ['[data-available-orders-error]']).forEach((element) => {
                element.textContent = '';
                element.hidden = true;
            });
        });
}

export function resetOrderAcceptSessionState(root = typeof document !== 'undefined' ? document : null) {
    findAvailableOrdersControllers(root).forEach((controller) => {
        try {
            controller.stop?.({ reason: 'unauthorized', finalState: 'stopped' });
        } catch {
            // Continue clearing local state even if stop reports an error.
        }

        try {
            controller.clear?.();
        } catch {
            // Ignore clear failures; the DOM fallback below still resets state.
        }
    });

    findOrderPollers(root).forEach((poller) => {
        try {
            poller.stop?.({ reason: 'unauthorized', finalState: 'stopped' });
        } catch {
            // Ignore stop failures while resetting the session state.
        }
    });

    resetAvailableOrdersDom(root);
    resetOrderPanelState(root);
    clearAcceptErrors(root);
}

export function requestAvailableOrdersRefresh(root = typeof document !== 'undefined' ? document : null) {
    for (const controller of findAvailableOrdersControllers(root)) {
        if (typeof controller.isRunning === 'function' && !controller.isRunning()) {
            continue;
        }

        if (typeof controller.pollNow !== 'function') {
            continue;
        }

        try {
            const result = controller.pollNow();

            if (result && typeof result.then === 'function') {
                return result;
            }
        } catch {
            // Fall through to the next controller.
        }
    }

    return null;
}

function messageFromPayload(payload) {
    if (typeof payload?.message === 'string' && payload.message.trim() !== '') {
        return payload.message;
    }

    if (payload?.errors && typeof payload.errors === 'object') {
        for (const value of Object.values(payload.errors)) {
            if (typeof value === 'string' && value.trim() !== '') {
                return value;
            }

            if (Array.isArray(value)) {
                const first = value.find((entry) => typeof entry === 'string' && entry.trim() !== '');

                if (first) {
                    return first;
                }
            }
        }
    }

    return null;
}

export async function acceptOrder(orderId, options = {}) {
    const root = options.root ?? (typeof document !== 'undefined' ? document : null);
    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    const location = options.location ?? resolveLocation();
    const token = options.token ?? (readCsrfToken(root) || readCsrfToken(null));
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
        resetOrderAcceptSessionState(root);
        redirectToLogin(location);
    } else if (status === 419) {
        refreshCsrfToken(root);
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

function setFormBusy(form, busy) {
    if (!form || typeof form.setAttribute !== 'function') {
        return;
    }

    form.setAttribute('aria-busy', busy ? 'true' : 'false');

    queryAllSelectors(form, ['button[type="submit"]', 'button']).forEach((button) => {
        button.disabled = Boolean(busy);
    });
}

function resolveFormError(form, status, result) {
    const fallback = form && typeof form.getAttribute === 'function'
        ? form.getAttribute(`data-error-${status}`)
            || form.getAttribute('data-generic-error')
            || ORDER_ACCEPT_MESSAGES[status]
            || ORDER_ACCEPT_MESSAGES.generic
        : (ORDER_ACCEPT_MESSAGES[status] || ORDER_ACCEPT_MESSAGES.generic);
    const networkFallback = form && typeof form.getAttribute === 'function'
        ? form.getAttribute('data-network-error') || fallback
        : fallback;

    if (result.networkError) {
        return networkFallback;
    }

    if (result.status === 419) {
        return fallback;
    }

    const payloadMessage = messageFromPayload(result.payload);

    if (payloadMessage) {
        return payloadMessage;
    }

    if (isProfileRequiredAcceptError(result)) {
        return ORDER_ACCEPT_MESSAGES.profile;
    }

    return fallback;
}

export async function submitOrderAcceptForm(form, options = {}) {
    const root = options.root
        ?? form?.ownerDocument
        ?? (typeof document !== 'undefined' ? document : null);
    const url = resolveFormUrl(form, options.orderId);

    if (form && inFlightForms.has(form)) {
        return { ok: false, status: 0, payload: null, networkError: false };
    }

    if (form) {
        inFlightForms.add(form);
        setFormBusy(form, true);
    }

    let result = null;

    try {
        showAcceptPanelError(root, '');
        result = await acceptOrder(options.orderId, { ...options, root, url });

        if (!result.ok && result.status !== 401) {
            if (result.status === 419) {
                refreshCsrfToken(root);
                refreshCsrfToken(form);
            }

            const message = resolveFormError(form, result.status, result);
            const errorOptions = isProfileRequiredAcceptError(result)
                ? { profileUrl: resolveDriverProfileUrl(root) }
                : {};

            showAcceptError(form, message, root, errorOptions);
            showAcceptPanelError(root, message, errorOptions);

            const detail = {
                orderId: options.orderId ?? form?.getAttribute?.('data-order-id') ?? null,
                status: result.status,
                payload: result.payload,
                networkError: result.networkError,
                refreshed: false,
            };
            const refresh = requestAvailableOrdersRefresh(root);

            if (refresh) {
                detail.refreshed = true;

                try {
                    await refresh;
                } catch {
                    // The poller handles its own error state.
                }
            }

            dispatchDriverEvent(root, DRIVER_ORDER_ACCEPT_FAILED_EVENT, detail);

            return result;
        }

        if (result.status === 401) {
            clearAcceptErrors(root);
            showAcceptPanelError(root, '');

            return result;
        }

        showAcceptError(form, '', root);
        showAcceptPanelError(root, '');
        dispatchDriverEvent(root, DRIVER_ORDER_ACCEPTED_EVENT, {
            orderId: options.orderId,
            payload: result.payload,
        });

        if (options.redirect !== false) {
            redirectToActiveOrder(options.location ?? resolveLocation());
        }

        options.onAccepted?.(result.payload, result);

        return result;
    } finally {
        if (form) {
            inFlightForms.delete(form);

            if (!result?.ok) {
                setFormBusy(form, false);
            }
        }
    }
}

export function initOrderAcceptForms(root = typeof document !== 'undefined' ? document : null, options = {}) {
    if (!root || typeof root.querySelectorAll !== 'function') {
        return;
    }

    safeQueryAll(root, '[data-order-accept-form]').forEach((form) => {
        if (initializedAcceptForms.has(form)) {
            return;
        }

        initializedAcceptForms.add(form);

        form.addEventListener('submit', (event) => {
            event.preventDefault();

            if (inFlightForms.has(form)) {
                return;
            }

            void submitOrderAcceptForm(form, { ...options, root });
        });
    });
}
