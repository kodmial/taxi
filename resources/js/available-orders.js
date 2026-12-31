import { redirectToLogin } from './driver-online.js';
import { initOrderAcceptForms, ORDER_ACCEPT_MESSAGES } from './order-accept.js';
import {
    DRIVER_ACTIVE_ORDER_EVENT,
    DRIVER_ONLINE_CHANGE_EVENT,
    DRIVER_ORDER_ACCEPTED_EVENT,
    DRIVER_ORDER_ACCEPT_FAILED_EVENT,
} from './driver-events.js';

export const AVAILABLE_ORDERS_ENDPOINT = '/api/orders/available';

export const AVAILABLE_ORDERS_POLL_FIRST_DELAY_MS = 250;
export const AVAILABLE_ORDERS_POLL_INTERVAL_MS = 3000;
export const AVAILABLE_ORDERS_POLL_MIN_INTERVAL_MS = 1000;
export const AVAILABLE_ORDERS_POLL_MAX_INTERVAL_MS = 15000;
export const AVAILABLE_ORDERS_POLL_MAX_FIRST_DELAY_MS = 1000;
export const AVAILABLE_ORDERS_POLL_BACKOFF_BASE_MS = 2000;
export const AVAILABLE_ORDERS_POLL_BACKOFF_FACTOR = 2;
export const AVAILABLE_ORDERS_POLL_MAX_BACKOFF_MS = 30000;
export const AVAILABLE_ORDERS_FETCH_TIMEOUT_MS = 10000;

export const AVAILABLE_ORDER_MARKER_PREFIX = 'available-order-';
export const AVAILABLE_ORDERS_NETWORK_ERROR_MESSAGE = 'Соединение потеряно. Пробуем снова скоро.';
export const AVAILABLE_ORDERS_LOAD_ERROR_MESSAGE = 'Не удалось обновить список доступных заказов. Пробуем снова.';
export const AVAILABLE_ORDERS_FORBIDDEN_MESSAGE = 'У вас нет доступа к доступным заказам.';

const AVAILABLE_ORDERS_STATE_LABELS = {
    idle: '',
    waiting: 'Загрузка доступных заказов...',
    loading: 'Загрузка доступных заказов...',
    active: 'Доступные заказы актуальны.',
    empty: 'Доступных заказов нет right now.',
    retrying: 'Попробуйте скоро...',
    stopped: '',
};

const markerRegistry = new WeakMap();
const orderItemRenderKeys = new WeakMap();

function isObject(value) {
    return value !== null && typeof value === 'object';
}

function finiteNumber(value) {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : null;
    }

    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value);

        return Number.isFinite(parsed) ? parsed : null;
    }

    return null;
}

function clamp(value, min, max, fallback) {
    const number = finiteNumber(value);

    if (number === null) {
        return fallback;
    }

    return Math.min(max, Math.max(min, number));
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

function queryOne(root, selector) {
    if (!root || typeof root.querySelector !== 'function') {
        return null;
    }

    try {
        return root.querySelector(selector);
    } catch {
        return null;
    }
}

function resolveLocation() {
    return globalThis.window?.location ?? globalThis.location ?? null;
}

function resolveWindow(options) {
    if (Object.prototype.hasOwnProperty.call(options, 'window')) {
        return options.window;
    }

    return typeof globalThis.window !== 'undefined' ? globalThis.window : null;
}

function resolvePanel(root) {
    if (!root) {
        return null;
    }

    if (
        typeof root.getAttribute === 'function'
        && (
            root.getAttribute('data-available-orders') !== null
            || root.getAttribute('data-available-orders-panel') !== null
        )
    ) {
        return root;
    }

    return queryOne(root, '[data-available-orders], [data-available-orders-panel]');
}

function resolveMapController(options, root, panel) {
    if (typeof options.getMapController === 'function') {
        return options.getMapController() || null;
    }

    if (options.mapController) {
        return options.mapController;
    }

    if (options.mapElement?.__taxiMapController) {
        return options.mapElement.__taxiMapController;
    }

    const selectors = [
        '[data-available-orders-map]',
        '[data-driver-map]',
        '[data-order-map]',
        '[data-taxi-map]',
    ];
    const containers = [panel, root].filter(Boolean);
    const controllerFromElement = (element) => {
        if (!element) {
            return null;
        }

        if (element.__taxiMapController) {
            return element.__taxiMapController;
        }

        const nested = queryOne(element, '[data-taxi-map]');

        return nested?.__taxiMapController ?? null;
    };

    for (const selector of selectors) {
        for (const container of containers) {
            for (const element of queryAll(container, selector)) {
                const controller = controllerFromElement(element);

                if (controller) {
                    return controller;
                }
            }
        }
    }

    for (const container of containers) {
        const controller = controllerFromElement(container);

        if (controller) {
            return controller;
        }
    }

    return null;
}

function orderCoordinates(order) {
    if (!isObject(order)) {
        return null;
    }

    const latitude = finiteNumber(order.pickup_lat ?? order.pickup?.lat ?? order.pickup?.latitude);
    const longitude = finiteNumber(order.pickup_lng ?? order.pickup?.lng ?? order.pickup?.longitude);

    if (
        latitude === null
        || longitude === null
        || latitude < -90
        || latitude > 90
        || longitude < -180
        || longitude > 180
    ) {
        return null;
    }

    return [latitude, longitude];
}

function orderMarkerId(order) {
    const id = order?.id;

    if (id === null || id === undefined || String(id).trim() === '') {
        return null;
    }

    return `${AVAILABLE_ORDER_MARKER_PREFIX}${String(id).trim()}`;
}

function orderMarkerDescriptor(id, order) {
    const pickup = typeof order?.pickup_address === 'string' && order.pickup_address.trim() !== ''
        ? order.pickup_address.trim()
        : `Order #${order?.id ?? ''}`;
    const destination = typeof order?.destination_address === 'string' && order.destination_address.trim() !== ''
        ? order.destination_address.trim()
        : '';
    const balloon = destination === '' ? pickup : `${pickup} -> ${destination}`;

    return {
        id,
        coords: orderCoordinates(order),
        properties: {
            hintContent: pickup,
            balloonContent: balloon,
        },
    };
}

/**
 * Resolve available-orders polling delays into bounded values.
 */
export function resolveAvailableOrdersPollingDelays(options = {}) {
    const interval = Math.round(
        clamp(
            options.intervalMs,
            AVAILABLE_ORDERS_POLL_MIN_INTERVAL_MS,
            AVAILABLE_ORDERS_POLL_MAX_INTERVAL_MS,
            AVAILABLE_ORDERS_POLL_INTERVAL_MS,
        ),
    );
    const firstDelay = Math.round(
        clamp(
            options.firstDelayMs,
            0,
            AVAILABLE_ORDERS_POLL_MAX_FIRST_DELAY_MS,
            AVAILABLE_ORDERS_POLL_FIRST_DELAY_MS,
        ),
    );
    const backoffBase = Math.round(
        clamp(
            options.backoffBaseMs,
            AVAILABLE_ORDERS_POLL_MIN_INTERVAL_MS,
            AVAILABLE_ORDERS_POLL_MAX_BACKOFF_MS,
            AVAILABLE_ORDERS_POLL_BACKOFF_BASE_MS,
        ),
    );
    const maxBackoff = Math.round(
        clamp(
            options.maxBackoffMs,
            Math.max(interval, backoffBase),
            AVAILABLE_ORDERS_POLL_MAX_BACKOFF_MS,
            AVAILABLE_ORDERS_POLL_MAX_BACKOFF_MS,
        ),
    );

    return { firstDelay, interval, backoffBase, maxBackoff };
}

/**
 * Compute the bounded retry delay for a failed available-orders poll attempt.
 */
export function computeAvailableOrdersBackoffDelay(attempt, options = {}) {
    const delays = resolveAvailableOrdersPollingDelays(options);
    const normalizedAttempt = Number.isFinite(Number(attempt))
        ? Math.max(1, Math.floor(Number(attempt)))
        : 1;
    const exponent = Math.min(normalizedAttempt - 1, 10);
    const delay = delays.backoffBase * Math.pow(AVAILABLE_ORDERS_POLL_BACKOFF_FACTOR, exponent);

    return Math.min(delays.maxBackoff, Math.round(delay));
}

/**
 * Fetch available orders from AVAIL-01.
 */
export async function fetchAvailableOrders(options = {}) {
    const fetchImpl = options.fetch
        || options.fetchImpl
        || (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);

    if (typeof fetchImpl !== 'function') {
        return { ok: false, status: 0, data: null, networkError: true };
    }

    const endpoint = options.endpoint || AVAILABLE_ORDERS_ENDPOINT;
    const configuredTimeout = finiteNumber(options.timeoutMs ?? options.timeout);
    const timeoutMs = configuredTimeout !== null && configuredTimeout > 0
        ? configuredTimeout
        : AVAILABLE_ORDERS_FETCH_TIMEOUT_MS;
    const AbortControllerImpl = options.AbortController ?? globalThis.AbortController;
    const setTimer = options.setTimeout ?? ((callback, delay) => setTimeout(callback, delay));
    const clearTimer = options.clearTimeout ?? ((timer) => clearTimeout(timer));
    let abortController = null;

    if (typeof AbortControllerImpl === 'function') {
        try {
            abortController = new AbortControllerImpl();
        } catch {
            abortController = null;
        }
    }

    const request = {
        method: 'GET',
        headers: {
            Accept: 'application/json',
        },
        credentials: 'same-origin',
    };

    if (abortController?.signal) {
        request.signal = abortController.signal;
    }

    let timer = null;
    const timeout = new Promise((_, reject) => {
        timer = setTimer(() => {
            timer = null;
            try {
                abortController?.abort();
            } catch {
                // Ignore abort failures; the timeout still rejects the request.
            }
            reject(new Error('Request timed out'));
        }, timeoutMs);
    });
    const requestPromise = (async () => {
        const response = await fetchImpl(endpoint, request);
        let data = null;

        if (response && typeof response.json === 'function') {
            try {
                data = await response.json();
            } catch {
                data = null;
            }
        }

        const status = response && typeof response.status === 'number' ? response.status : 0;
        const ok = response && typeof response.ok === 'boolean'
            ? response.ok
            : status >= 200 && status < 300;

        return { ok: Boolean(ok), status, data, networkError: false };
    })();

    try {
        return await Promise.race([requestPromise, timeout]);
    } catch {
        return { ok: false, status: 0, data: null, networkError: true };
    } finally {
        if (timer !== null) {
            clearTimer(timer);
        }
    }
}

/**
 * Validate a list payload and return only well-formed available orders.
 */
function dedupeOrders(orders) {
    const seen = new Set();
    const unique = [];

    orders.forEach((order) => {
        const id = String(order.id).trim();

        if (seen.has(id)) {
            return;
        }

        seen.add(id);
        unique.push(order);
    });

    return unique;
}

export function normalizeAvailableOrders(data) {
    if (!Array.isArray(data)) {
        return null;
    }

    return dedupeOrders(data.filter((order) => (
        isObject(order)
        && order.id !== null
        && order.id !== undefined
        && String(order.id).trim() !== ''
    )));
}

/**
 * Remove all available-order markers from a map controller.
 */
export function clearAvailableOrderMarkers(controller, trackedIds = null) {
    const ids = new Set();

    if (trackedIds && typeof trackedIds.forEach === 'function') {
        trackedIds.forEach((id) => ids.add(String(id)));
        if (typeof trackedIds.clear === 'function') {
            trackedIds.clear();
        }
    }

    if (controller && typeof controller.getMarkers === 'function') {
        try {
            const markers = controller.getMarkers();

            if (Array.isArray(markers)) {
                markers.forEach((marker) => {
                    const id = typeof marker === 'string' ? marker : marker?.id;

                    if (typeof id === 'string' && id.startsWith(AVAILABLE_ORDER_MARKER_PREFIX)) {
                        ids.add(id);
                    }
                });
            }
        } catch {
            // Ignore map inspection failures.
        }
    }

    let removed = 0;

    if (controller && typeof controller.removeMarker === 'function') {
        ids.forEach((id) => {
            try {
                if (controller.removeMarker(id) !== false) {
                    removed += 1;
                }
            } catch {
                // A map failure must not break list cleanup.
            }
        });
    }

    if (controller && isObject(controller) && !(controller instanceof Map)) {
        markerRegistry.delete(controller);
    }

    return removed;
}

/**
 * Synchronize available-order pickup markers with the current list.
 */
export function applyAvailableOrderMarkers(controller, orders, trackedIds = null) {
    const list = Array.isArray(orders) ? orders : [];
    const tracked = trackedIds && typeof trackedIds.add === 'function'
        ? trackedIds
        : (() => {
            if (controller && typeof controller === 'object' && !markerRegistry.has(controller)) {
                markerRegistry.set(controller, new Set());
            }

            return controller ? markerRegistry.get(controller) : null;
        })();
    const previousIds = new Set();

    if (tracked) {
        tracked.forEach((id) => previousIds.add(String(id)));
    }

    if (controller && typeof controller.getMarkers === 'function') {
        try {
            const markers = controller.getMarkers();

            if (Array.isArray(markers)) {
                markers.forEach((marker) => {
                    const id = typeof marker === 'string' ? marker : marker?.id;

                    if (typeof id === 'string' && id.startsWith(AVAILABLE_ORDER_MARKER_PREFIX)) {
                        previousIds.add(id);
                    }
                });
            }
        } catch {
            // Ignore map inspection failures.
        }
    }

    const nextIds = new Set();
    const result = { added: 0, updated: 0, removed: 0, ids: [] };

    list.forEach((order) => {
        const id = orderMarkerId(order);
        const descriptor = id ? orderMarkerDescriptor(id, order) : null;

        if (!id || !descriptor || !descriptor.coords) {
            return;
        }

        nextIds.add(id);

        if (!controller) {
            return;
        }

        try {
            const hasMarker = typeof controller.hasMarker === 'function'
                ? controller.hasMarker(id)
                : (typeof controller.getMarker === 'function' && Boolean(controller.getMarker(id)));

            if (hasMarker && typeof controller.updateMarker === 'function') {
                if (controller.updateMarker(id, descriptor) !== false) {
                    result.updated += 1;
                    result.ids.push(id);
                }
            } else if (typeof controller.addMarker === 'function') {
                const added = controller.addMarker(id, descriptor);

                if (added !== null && added !== undefined && added !== false) {
                    result.added += 1;
                    result.ids.push(id);
                }
            } else if (typeof controller.updateMarker === 'function') {
                if (controller.updateMarker(id, descriptor) !== false) {
                    result.updated += 1;
                    result.ids.push(id);
                }
            }
        } catch {
            // Ignore marker failures so the list and map stay usable.
        }
    });

    previousIds.forEach((id) => {
        if (nextIds.has(id)) {
            return;
        }

        if (controller && typeof controller.removeMarker === 'function') {
            try {
                if (controller.removeMarker(id) !== false) {
                    result.removed += 1;
                }
            } catch {
                // Ignore marker failures so the list and map stay usable.
            }
        }
    });

    if (tracked && typeof tracked.clear === 'function') {
        tracked.clear();
        nextIds.forEach((id) => tracked.add(id));
    }

    return result;
}

function findList(root, panel) {
    return queryOne(panel, '[data-available-orders-list]')
        || queryOne(root, '[data-available-orders-list]');
}

function removeChildren(element) {
    if (!element) {
        return;
    }

    let cleared = false;

    if (typeof element.replaceChildren === 'function') {
        try {
            element.replaceChildren();
            cleared = true;
        } catch {
            // Fall back to explicit child removal.
        }
    }

    if (!cleared && typeof element.removeChild === 'function') {
        try {
            while (element.firstChild) {
                element.removeChild(element.firstChild);
            }
            cleared = true;
        } catch {
            // Fall through to array clearing.
        }
    }

    if (!cleared) {
        if (Array.isArray(element.children)) {
            element.children.length = 0;
        } else if ('innerHTML' in element) {
            element.innerHTML = '';
        }
    }

    if (typeof element.textContent === 'string' && element.textContent !== '') {
        element.textContent = '';
    }
}

function createElement(doc, tagName) {
    const element = doc.createElement(tagName);
    if (element && typeof element.setAttribute !== 'function') {
        element.setAttribute = (name, value) => {
            element[name] = value;
        };
    }

    return element;
}

function appendText(doc, parent, tagName, text, attributes = {}) {
    const element = createElement(doc, tagName);

    Object.entries(attributes).forEach(([name, value]) => {
        element.setAttribute(name, value);
    });
    element.textContent = text;
    parent.appendChild?.(element);

    return element;
}

function createAcceptForm(doc, order, options) {
    const orderId = String(order.id).trim();
    const form = createElement(doc, 'form');
    form.setAttribute('method', 'POST');
    form.setAttribute('action', `/api/orders/${encodeURIComponent(orderId)}/accept`);
    form.setAttribute('data-order-accept-form', '');
    form.setAttribute('data-order-id', orderId);
    form.setAttribute('data-network-error', ORDER_ACCEPT_MESSAGES.network);
    form.setAttribute('data-error-401', ORDER_ACCEPT_MESSAGES[401]);
    form.setAttribute('data-error-403', ORDER_ACCEPT_MESSAGES[403]);
    form.setAttribute('data-error-404', ORDER_ACCEPT_MESSAGES[404]);
    form.setAttribute('data-error-409', ORDER_ACCEPT_MESSAGES[409]);
    form.setAttribute('data-error-419', ORDER_ACCEPT_MESSAGES[419]);
    form.setAttribute('data-error-422', ORDER_ACCEPT_MESSAGES[422]);
    form.setAttribute('data-generic-error', ORDER_ACCEPT_MESSAGES.generic);

    const button = appendText(doc, form, 'button', options.acceptLabel || 'Accept order', {
        type: 'submit',
        class: 'inline-flex min-h-11 w-full items-center justify-center rounded-card bg-taxi-ink px-4 py-2 text-sm font-semibold text-white touch-target',
    });
    button.type = 'submit';

    const error = appendText(doc, form, 'p', '', {
        'data-order-accept-error': '',
        role: 'alert',
        class: 'mt-2 text-sm text-taxi-danger',
    });
    error.hidden = true;

    return form;
}

function buildOrderItem(doc, order, options) {
    const item = createElement(doc, 'li');
    item.setAttribute('data-available-order', '');
    item.setAttribute('data-available-order-id', String(order.id));
    item.setAttribute('class', 'rounded-card border border-taxi-border bg-taxi-surface p-3');

    const pickup = typeof order.pickup_address === 'string' && order.pickup_address.trim() !== ''
        ? order.pickup_address
        : `Order #${order.id}`;
    const destination = typeof order.destination_address === 'string' ? order.destination_address : '';
    const status = typeof order.status === 'string' ? order.status : '';

    appendText(doc, item, 'p', pickup, {
        'data-available-order-pickup': '',
        class: 'text-sm font-semibold',
    });

    if (destination !== '') {
        appendText(doc, item, 'p', destination, {
            'data-available-order-destination': '',
            class: 'mt-1 text-sm text-taxi-muted',
        });
    }

    if (status !== '') {
        appendText(doc, item, 'p', status, {
            'data-available-order-status': status,
            class: 'mt-1 text-xs text-taxi-muted',
        });
    }

    item.appendChild?.(createAcceptForm(doc, order, options));

    return item;
}

function orderRenderKey(order, options) {
    const id = String(order.id);
    const pickup = typeof order.pickup_address === 'string' && order.pickup_address.trim() !== ''
        ? order.pickup_address
        : `Order #${order.id}`;
    const destination = typeof order.destination_address === 'string' ? order.destination_address : '';
    const status = typeof order.status === 'string' ? order.status : '';

    return JSON.stringify([id, pickup, destination, status, options.acceptLabel || 'Accept order']);
}

function childNodesOf(element) {
    if (!element) {
        return [];
    }

    if (Array.isArray(element.children)) {
        return [...element.children];
    }

    if (typeof element.childNodes !== 'undefined' && element.childNodes !== null) {
        return Array.from(element.childNodes);
    }

    return [];
}

function placeChildBefore(parent, child, reference) {
    if (!parent) {
        return;
    }

    if (typeof parent.insertBefore === 'function') {
        try {
            parent.insertBefore(child, reference || null);
            return;
        } catch {
            // Fall through to the simple append fallback.
        }
    }

    if (Array.isArray(parent.children)) {
        if (child.parent && typeof child.parent.removeChild === 'function') {
            child.parent.removeChild(child);
        } else if (Array.isArray(child.parent?.children)) {
            const oldIndex = child.parent.children.indexOf(child);

            if (oldIndex >= 0) {
                child.parent.children.splice(oldIndex, 1);
            }
        }

        const index = reference ? parent.children.indexOf(reference) : -1;

        if (index >= 0) {
            child.parent = parent;
            child.ownerDocument = parent.ownerDocument || child.ownerDocument;
            parent.children.splice(index, 0, child);
            return;
        }
    }

    parent.appendChild?.(child);
}

function updateOrderItem(doc, item, order, options) {
    const form = queryOne(item, '[data-order-accept-form]');

    childNodesOf(item).forEach((child) => {
        if (child !== form) {
            item.removeChild?.(child);
        }
    });

    const pickup = typeof order.pickup_address === 'string' && order.pickup_address.trim() !== ''
        ? order.pickup_address
        : `Order #${order.id}`;
    const destination = typeof order.destination_address === 'string' ? order.destination_address : '';
    const status = typeof order.status === 'string' ? order.status : '';
    const nodes = [];
    const addNode = (tagName, text, attributes) => {
        const node = createElement(doc, tagName);
        Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, value));
        node.textContent = text;
        nodes.push(node);
    };

    addNode('p', pickup, {
        'data-available-order-pickup': '',
        class: 'text-sm font-semibold',
    });

    if (destination !== '') {
        addNode('p', destination, {
            'data-available-order-destination': '',
            class: 'mt-1 text-sm text-taxi-muted',
        });
    }

    if (status !== '') {
        addNode('p', status, {
            'data-available-order-status': status,
            class: 'mt-1 text-xs text-taxi-muted',
        });
    }

    nodes.forEach((node) => {
        placeChildBefore(item, node, form);
    });

    if (!form) {
        item.appendChild?.(createAcceptForm(doc, order, options));
    }
}

/**
 * Render the available orders list and empty state.
 */
export function renderAvailableOrders(root, orders, options = {}) {
    const panel = resolvePanel(root) || root;
    const list = findList(root, panel);
    const normalized = normalizeAvailableOrders(Array.isArray(orders) ? orders : []) ?? [];

    if (list) {
        const doc = list.ownerDocument
            || panel?.ownerDocument
            || root?.ownerDocument
            || (typeof globalThis.document !== 'undefined' ? globalThis.document : null);

        if (doc && typeof doc.createElement === 'function') {
            const existingById = new Map();

            childNodesOf(list).forEach((child) => {
                const id = child.getAttribute?.('data-available-order-id');

                if (id !== null && id !== undefined && String(id).trim() !== '' && !existingById.has(String(id))) {
                    existingById.set(String(id), child);
                }
            });

            const nodes = normalized.map((order) => {
                const id = String(order.id);
                const key = orderRenderKey(order, options);
                const existing = existingById.get(id);

                if (existing) {
                    existingById.delete(id);

                    if (orderItemRenderKeys.get(existing) !== key) {
                        updateOrderItem(doc, existing, order, options);
                        orderItemRenderKeys.set(existing, key);
                    }

                    return existing;
                }

                const item = buildOrderItem(doc, order, options);
                orderItemRenderKeys.set(item, key);

                return item;
            });

            existingById.forEach((child) => {
                list.removeChild?.(child);
            });
            childNodesOf(list).forEach((child) => {
                if (!nodes.includes(child)) {
                    list.removeChild?.(child);
                }
            });

            nodes.forEach((node, index) => {
                const current = childNodesOf(list)[index];

                if (current !== node) {
                    placeChildBefore(list, node, current);
                }
            });

            initOrderAcceptForms(doc, options.acceptOptions || {});
        } else {
            removeChildren(list);
            list.textContent = normalized
                .map((order) => `${order.pickup_address || `Order #${order.id}`} ${order.destination_address || ''}`.trim())
                .join('\n');
        }

        list.hidden = normalized.length === 0;
    }

    queryAll(panel, '[data-available-orders-empty]').forEach((element) => {
        element.hidden = normalized.length > 0;
    });

    if (panel && typeof panel.setAttribute === 'function') {
        panel.setAttribute('data-available-orders-count', String(normalized.length));
    }

    options.onRender?.(normalized);
}

/**
 * Clear the available orders list and empty state.
 */
export function clearAvailableOrders(root) {
    const panel = resolvePanel(root) || root;
    const list = findList(root, panel);

    if (list) {
        removeChildren(list);
        list.hidden = true;
    }

    queryAll(panel, '[data-available-orders-empty]').forEach((element) => {
        element.hidden = true;
    });

    if (panel && typeof panel.setAttribute === 'function') {
        panel.setAttribute('data-available-orders-count', '0');
    }
}

/**
 * Show or clear the available-orders error indicator.
 */
export function showAvailableOrdersError(root, message) {
    const panel = resolvePanel(root) || root;
    const text = typeof message === 'string' ? message : '';

    queryAll(panel, '[data-available-orders-error]').forEach((element) => {
        element.textContent = text;
        element.hidden = text === '';

        if (typeof element.setAttribute === 'function') {
            element.setAttribute('role', 'alert');
        }
    });
}

/**
 * Update the available-orders state attribute and visible indicator.
 */
export function setAvailableOrdersState(root, state) {
    const panel = resolvePanel(root) || root;
    const nextState = typeof state === 'string' && state !== '' ? state : 'idle';
    const label = AVAILABLE_ORDERS_STATE_LABELS[nextState] ?? '';

    if (panel && typeof panel.setAttribute === 'function') {
        panel.setAttribute('data-available-orders-state', nextState);
    }

    queryAll(panel, '[data-available-orders-indicator], [data-available-orders-status]').forEach((element) => {
        element.textContent = label;
        element.hidden = label === '';
    });
}

/**
 * Create a polling controller for AVAIL-01.
 */
export function createAvailableOrdersPoller(options = {}) {
    const root = options.root
        ?? options.document
        ?? (typeof globalThis.document !== 'undefined' ? globalThis.document : null);
    const panel = options.panel ?? resolvePanel(root) ?? root;
    const endpoint = options.endpoint
        || (typeof panel?.getAttribute === 'function' && panel.getAttribute('data-available-orders-url'))
        || (typeof root?.getAttribute === 'function' && root.getAttribute('data-available-orders-url'))
        || AVAILABLE_ORDERS_ENDPOINT;
    const delays = resolveAvailableOrdersPollingDelays(options);
    const setTimer = options.setTimeout ?? ((callback, delay) => setTimeout(callback, delay));
    const clearTimer = options.clearTimeout ?? ((timer) => clearTimeout(timer));
    const win = resolveWindow(options);
    const doc = Object.prototype.hasOwnProperty.call(options, 'document')
        ? options.document
        : (root && typeof root.addEventListener === 'function' ? root : null);
    const location = options.location ?? resolveLocation();
    const renderRoot = options.renderRoot ?? panel ?? root;
    const trackedMarkerIds = new Set();

    let timer = null;
    let stopped = true;
    let state = 'idle';
    let failureCount = 0;
    let generation = 0;
    let hasSnapshot = false;
    let lastOrders = [];
    let lifecycleBound = false;

    function setState(nextState) {
        state = nextState;
        setAvailableOrdersState(renderRoot, nextState);
        options.onStateChange?.(nextState);
    }

    function currentMapController() {
        return resolveMapController(options, root, panel);
    }

    function updateOrders(orders) {
        const nextOrders = Array.isArray(orders) ? orders : [];
        hasSnapshot = true;
        lastOrders = nextOrders;
        renderAvailableOrders(renderRoot, nextOrders, options);
        const controller = currentMapController();
        applyAvailableOrderMarkers(controller, nextOrders, trackedMarkerIds);
        options.onUpdate?.(nextOrders);

        return { orders: nextOrders, markers: controller !== null };
    }

    function clear() {
        hasSnapshot = false;
        lastOrders = [];
        clearAvailableOrders(renderRoot);
        clearAvailableOrderMarkers(currentMapController(), trackedMarkerIds);
        showAvailableOrdersError(renderRoot, '');
        options.onClear?.();
    }

    function schedule(delay) {
        if (stopped) {
            return;
        }

        if (timer !== null) {
            clearTimer(timer);
        }

        timer = setTimer(() => {
            timer = null;
            void poll();
        }, delay);
    }

    function stop(info = {}) {
        const wasActive = !stopped || timer !== null || lifecycleBound;

        stopped = true;
        generation += 1;

        if (timer !== null) {
            clearTimer(timer);
            timer = null;
        }

        detachLifecycle();

        if (info.clear !== false) {
            clear();
        }

        if (info.finalState) {
            setState(info.finalState);
        } else if (wasActive || state !== 'idle') {
            setState('stopped');
        }

        if (wasActive) {
            options.onStop?.(info);
        }

        return poller;
    }

    function onPageLeave() {
        stop({ reason: 'page-leave' });
    }

    function attachLifecycle() {
        if (lifecycleBound) {
            return;
        }

        lifecycleBound = true;

        if (win && typeof win.addEventListener === 'function') {
            win.addEventListener('pagehide', onPageLeave);
            win.addEventListener('beforeunload', onPageLeave);
        }

        if (doc && doc !== win && typeof doc.addEventListener === 'function') {
            doc.addEventListener('pagehide', onPageLeave);
            doc.addEventListener('beforeunload', onPageLeave);
        }
    }

    function detachLifecycle() {
        if (!lifecycleBound) {
            return;
        }

        lifecycleBound = false;

        if (win && typeof win.removeEventListener === 'function') {
            win.removeEventListener('pagehide', onPageLeave);
            win.removeEventListener('beforeunload', onPageLeave);
        }

        if (doc && doc !== win && typeof doc.removeEventListener === 'function') {
            doc.removeEventListener('pagehide', onPageLeave);
            doc.removeEventListener('beforeunload', onPageLeave);
        }
    }

    function showError(message) {
        const text = typeof message === 'string' ? message : '';

        if (text !== '') {
            const panelMessage = typeof panel?.getAttribute === 'function'
                ? panel.getAttribute(message === AVAILABLE_ORDERS_NETWORK_ERROR_MESSAGE
                    ? 'data-network-error'
                    : 'data-load-error')
                : null;

            showAvailableOrdersError(renderRoot, panelMessage || text);

            return;
        }

        showAvailableOrdersError(renderRoot, '');
    }

    function scheduleFailure(message) {
        failureCount += 1;
        showError(message);
        setState('retrying');
        options.onError?.({
            attempt: failureCount,
            message,
        });
        schedule(computeAvailableOrdersBackoffDelay(failureCount, options));
    }

    async function poll() {
        if (stopped) {
            return;
        }

        const runId = generation;

        if (!hasSnapshot && state !== 'retrying') {
            setState('loading');
        }

        const result = await fetchAvailableOrders({
            fetch: options.fetch,
            fetchImpl: options.fetchImpl,
            endpoint,
            timeoutMs: options.timeoutMs ?? options.timeout,
            setTimeout: options.setTimeout,
            clearTimeout: options.clearTimeout,
        });

        if (stopped || runId !== generation) {
            return;
        }

        if (!result.ok) {
            if (result.status === 401) {
                stop({ reason: 'unauthorized', finalState: 'stopped' });
                options.onUnauthorized?.();
                redirectToLogin(location);

                return;
            }

            if (result.status === 403) {
                stop({ reason: 'forbidden', finalState: 'stopped' });
                const forbiddenMessage = (
                    typeof panel?.getAttribute === 'function'
                    && panel.getAttribute('data-forbidden-error')
                ) || options.forbiddenMessage
                    || AVAILABLE_ORDERS_FORBIDDEN_MESSAGE;
                showAvailableOrdersError(renderRoot, forbiddenMessage);
                options.onForbidden?.();

                return;
            }

            scheduleFailure(result.networkError
                ? AVAILABLE_ORDERS_NETWORK_ERROR_MESSAGE
                : AVAILABLE_ORDERS_LOAD_ERROR_MESSAGE);

            return;
        }

        const orders = normalizeAvailableOrders(result.data);

        if (orders === null) {
            scheduleFailure(AVAILABLE_ORDERS_LOAD_ERROR_MESSAGE);

            return;
        }

        failureCount = 0;
        showError('');
        updateOrders(orders);
        setState(orders.length > 0 ? 'active' : 'empty');
        schedule(delays.interval);
    }

    const poller = {
        start() {
            if (!stopped) {
                return poller;
            }

            stopped = false;
            failureCount = 0;
            generation += 1;
            attachLifecycle();
            setState('waiting');
            schedule(delays.firstDelay);

            return poller;
        },
        stop,
        clear,
        pollNow() {
            if (stopped) {
                return Promise.resolve(null);
            }

            if (timer !== null) {
                clearTimer(timer);
                timer = null;
            }

            return poll();
        },
        refresh() {
            if (!hasSnapshot) {
                return null;
            }

            const controller = currentMapController();
            applyAvailableOrderMarkers(controller, lastOrders, trackedMarkerIds);

            return { orders: lastOrders, markers: controller !== null };
        },
        getState: () => state,
        isRunning: () => !stopped,
        getLastOrders: () => lastOrders,
        getLastOrder: () => lastOrders[0] ?? null,
        getSettings: () => ({ ...delays, endpoint }),
    };

    return poller;
}

/**
 * Create and start the available-orders poller.
 */
export function startAvailableOrdersPolling(options = {}) {
    return createAvailableOrdersPoller(options).start();
}

/**
 * Initialize available-orders polling for the driver home panel.
 */
export function initAvailableOrdersPolling(root = typeof globalThis.document !== 'undefined' ? globalThis.document : null, options = {}) {
    if (!root) {
        return null;
    }

    const panel = resolvePanel(root);

    if (!panel) {
        return null;
    }

    if (panel.__availableOrdersPoller) {
        return panel.__availableOrdersPoller;
    }

    const eventTargets = [];
    const addEventTarget = (target) => {
        if (target && typeof target.addEventListener === 'function' && !eventTargets.includes(target)) {
            eventTargets.push(target);
        }
    };

    addEventTarget(root);
    addEventTarget(root?.ownerDocument);
    addEventTarget(resolveWindow(options));

    const originalOnStop = options.onStop;
    const poller = createAvailableOrdersPoller({
        ...options,
        root,
        panel,
        document: Object.prototype.hasOwnProperty.call(options, 'document') ? options.document : root,
        renderRoot: options.renderRoot ?? panel,
        onStop: (info) => {
            originalOnStop?.(info);

            if (['page-leave', 'unauthorized', 'forbidden'].includes(info?.reason)) {
                detachEvents();
            }
        },
    });

    const readOnline = () => {
        if (typeof options.isOnline === 'function') {
            return Boolean(options.isOnline());
        }

        if (typeof options.online === 'boolean') {
            return options.online;
        }

        const stateElement = queryOne(root, '[data-driver-online-state]')
            || queryOne(panel, '[data-driver-online-state]');

        if (stateElement) {
            return stateElement.getAttribute('data-driver-online-state') === 'online';
        }

        return panel.getAttribute?.('data-available-orders-online') === 'true'
            || panel.getAttribute?.('data-online') === 'online';
    };

    const readActiveOrder = () => {
        if (typeof options.hasActiveOrder === 'function') {
            return Boolean(options.hasActiveOrder());
        }

        if (options.activeOrder) {
            return true;
        }

        const orderPanel = queryOne(root, '[data-order-panel]')
            || queryOne(panel, '[data-order-panel]');

        if (orderPanel) {
            const orderState = orderPanel.getAttribute?.('data-order-state');
            const orderId = orderPanel.getAttribute?.('data-order-id');

            if (orderState === 'active' || (orderId && String(orderId).trim() !== '')) {
                return true;
            }
        }

        return Boolean(queryOne(root, '[data-driver-active-order-page]'));
    };

    let online = readOnline();
    let activeOrder = readActiveOrder();

    const sync = (reason) => {
        if (online && !activeOrder) {
            if (!poller.isRunning()) {
                poller.start();
            }

            return;
        }

        poller.stop({
            reason: reason ?? (!online ? 'offline' : 'active-order'),
            finalState: 'stopped',
        });
    };

    const onOnlineChange = (event) => {
        const detail = event?.detail;
        let nextOnline = null;

        if (typeof detail?.isOnline === 'boolean') {
            nextOnline = detail.isOnline;
        } else if (typeof detail?.online === 'boolean') {
            nextOnline = detail.online;
        }

        online = nextOnline === null ? readOnline() : nextOnline;
        sync();
    };

    const onActiveOrder = (event) => {
        activeOrder = Boolean(event?.detail?.order);
        sync(activeOrder ? 'active-order' : 'no-active-order');
    };

    const onOrderAccepted = () => {
        activeOrder = true;
        sync('order-accepted');
    };

    const onOrderAcceptFailed = (event) => {
        if (event?.detail?.refreshed) {
            return;
        }

        if (!poller.isRunning()) {
            return;
        }

        try {
            Promise.resolve(poller.pollNow()).catch(() => {
                // The poller handles its own error state.
            });
        } catch {
            // The poller handles its own error state.
        }
    };

    const detachEvents = () => {
        eventTargets.forEach((target) => {
            try {
                target.removeEventListener?.(DRIVER_ONLINE_CHANGE_EVENT, onOnlineChange);
                target.removeEventListener?.(DRIVER_ACTIVE_ORDER_EVENT, onActiveOrder);
                target.removeEventListener?.(DRIVER_ORDER_ACCEPTED_EVENT, onOrderAccepted);
                target.removeEventListener?.(DRIVER_ORDER_ACCEPT_FAILED_EVENT, onOrderAcceptFailed);
            } catch {
                // Ignore listener cleanup failures.
            }
        });
    };

    eventTargets.forEach((target) => {
        try {
            target.addEventListener(DRIVER_ONLINE_CHANGE_EVENT, onOnlineChange);
            target.addEventListener(DRIVER_ACTIVE_ORDER_EVENT, onActiveOrder);
            target.addEventListener(DRIVER_ORDER_ACCEPTED_EVENT, onOrderAccepted);
            target.addEventListener(DRIVER_ORDER_ACCEPT_FAILED_EVENT, onOrderAcceptFailed);
        } catch {
            // Ignore listener registration failures.
        }
    });

    const controller = {
        poller,
        start() {
            online = true;
            activeOrder = false;
            sync();
            return controller;
        },
        stop(info) {
            poller.stop(info);
            return controller;
        },
        pollNow() {
            return poller.pollNow();
        },
        refresh() {
            return poller.refresh();
        },
        clear() {
            poller.clear();
            return controller;
        },
        setOnline(value) {
            online = Boolean(value);
            sync();
            return controller;
        },
        setActiveOrder(value) {
            activeOrder = Boolean(value);
            sync();
            return controller;
        },
        handleOnlineChange(value) {
            onOnlineChange({ detail: { isOnline: Boolean(value) } });
            return controller;
        },
        handleActiveOrder() {
            onActiveOrder({ detail: { order: true } });
            return controller;
        },
        dispose() {
            detachEvents();
            poller.stop({ reason: 'dispose' });
        },
        isRunning: () => poller.isRunning(),
        getState: () => poller.getState(),
        getLastOrders: () => poller.getLastOrders(),
        getSettings: () => poller.getSettings(),
    };

    panel.__availableOrdersPoller = controller;

    sync(!online ? 'offline' : undefined);

    return controller;
}
