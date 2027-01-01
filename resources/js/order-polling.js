import { redirectOnActiveOrder as redirectDriverOnActiveOrder, redirectToDriverHome } from './driver-home.js';
import { DRIVER_ACTIVE_ORDER_EVENT, dispatchDriverEvent } from './driver-events.js';
import { redirectOnClientActiveOrder, redirectToClientHome } from './client-home.js';

export const ACTIVE_ORDER_ENDPOINT = '/api/orders/active';

export const ORDER_POLL_FIRST_DELAY_MS = 250;
export const ORDER_POLL_INTERVAL_MS = 3000;
export const ORDER_POLL_MIN_INTERVAL_MS = 1000;
export const ORDER_POLL_MAX_INTERVAL_MS = 15000;
export const ORDER_POLL_MAX_FIRST_DELAY_MS = 1000;
export const ORDER_POLL_BACKOFF_BASE_MS = 2000;
export const ORDER_POLL_BACKOFF_FACTOR = 2;
export const ORDER_POLL_MAX_BACKOFF_MS = 30000;

export const ORDER_MARKER_CLIENT_ID = 'order-client';
export const ORDER_MARKER_DRIVER_ID = 'order-driver';
export const ORDER_NETWORK_ERROR_MESSAGE = 'Соединение потеряно. Пробуем снова скоро.';
export const ORDER_LOAD_ERROR_MESSAGE = 'Не удалось обновить заказ. Попробуйте скоро.';

const TERMINAL_STATUSES = new Set(['completed', 'cancelled']);
const ACTIVE_STATUSES = new Set(['new', 'accepted', 'arrived', 'in_progress']);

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

function statusRussian(status) {
    return status === 'new' ? 'Новый'
        : status === 'accepted' ? 'Принят'
        : status === 'arrived' ? 'Водитель прибыл'
        : status === 'in_progress' ? 'Поездка идёт'
        : status === 'completed' ? 'Завершён'
        : status === 'cancelled' ? 'Отменён'
        : status;
}

function setText(root, selector, text) {
    queryAll(root, selector).forEach((element) => {
        element.textContent = text;
    });
}

function setHidden(root, selector, hidden) {
    queryAll(root, selector).forEach((element) => {
        element.hidden = Boolean(hidden);
    });
}

function setAttribute(root, selector, name, value) {
    queryAll(root, selector).forEach((element) => {
        if (typeof element.setAttribute === 'function') {
            element.setAttribute(name, value);
        }
    });
}

function setDisabled(root, selector, disabled) {
    queryAll(root, selector).forEach((element) => {
        element.disabled = Boolean(disabled);
    });
}

function resolveLocation(location) {
    if (!isObject(location)) {
        return null;
    }

    const latitude = finiteNumber(location.latitude ?? location.lat);
    const longitude = finiteNumber(location.longitude ?? location.lng ?? location.lon);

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

function vehicleSummary(order) {
    const vehicle = order?.vehicle;

    if (!isObject(vehicle)) {
        return '';
    }

    return [vehicle.car_color, vehicle.car_model, vehicle.car_number]
        .filter((part) => typeof part === 'string' && part.trim() !== '')
        .join(' · ');
}

/**
 * Resolve polling delays into bounded values.
 */
export function resolvePollingDelays(options = {}) {
    const interval = Math.round(
        clamp(
            options.intervalMs,
            ORDER_POLL_MIN_INTERVAL_MS,
            ORDER_POLL_MAX_INTERVAL_MS,
            ORDER_POLL_INTERVAL_MS,
        ),
    );
    const firstDelay = Math.round(
        clamp(
            options.firstDelayMs,
            0,
            ORDER_POLL_MAX_FIRST_DELAY_MS,
            ORDER_POLL_FIRST_DELAY_MS,
        ),
    );
    const backoffBase = Math.round(
        clamp(
            options.backoffBaseMs,
            ORDER_POLL_MIN_INTERVAL_MS,
            ORDER_POLL_MAX_BACKOFF_MS,
            ORDER_POLL_BACKOFF_BASE_MS,
        ),
    );
    const maxBackoff = Math.round(
        clamp(
            options.maxBackoffMs,
            Math.max(interval, backoffBase),
            ORDER_POLL_MAX_BACKOFF_MS,
            ORDER_POLL_MAX_BACKOFF_MS,
        ),
    );

    return { firstDelay, interval, backoffBase, maxBackoff };
}

/**
 * Compute the bounded retry delay for a failed poll attempt.
 */
export function computeBackoffDelay(attempt, options = {}) {
    const delays = resolvePollingDelays(options);
    const normalizedAttempt = Number.isFinite(Number(attempt))
        ? Math.max(1, Math.floor(Number(attempt)))
        : 1;
    const exponent = Math.min(normalizedAttempt - 1, 10);
    const delay = delays.backoffBase * Math.pow(ORDER_POLL_BACKOFF_FACTOR, exponent);

    return Math.min(delays.maxBackoff, Math.round(delay));
}

/**
 * Fetch the active order from ORDER-06.
 */
export async function fetchActiveOrder(options = {}) {
    const fetchImpl = options.fetch
        || (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);

    if (typeof fetchImpl !== 'function') {
        return { ok: false, status: 0, data: null, networkError: true };
    }

    const endpoint = options.endpoint || ACTIVE_ORDER_ENDPOINT;
    const request = {
        method: 'GET',
        headers: {
            Accept: 'application/json',
        },
        credentials: 'same-origin',
    };

    try {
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
    } catch {
        return { ok: false, status: 0, data: null, networkError: true };
    }
}

function markerProperties(id, order) {
    if (id === ORDER_MARKER_CLIENT_ID) {
        return {
            hintContent: 'Клиент',
            balloonContent: 'Место нахождения клиента',
        };
    }

    const driverName = typeof order?.driver?.name === 'string' ? order.driver.name.trim() : '';
    const vehicle = vehicleSummary(order);
    const summary = [driverName, vehicle].filter(Boolean).join(' · ');

    return {
        hintContent: 'Водитель',
        balloonContent: summary || 'Место нахождения водителя',
    };
}

function syncMarker(controller, id, coords, order) {
    if (!controller) {
        return false;
    }

    try {
        if (!coords) {
            if (typeof controller.removeMarker === 'function') {
                controller.removeMarker(id);
            }

            return false;
        }

        const descriptor = {
            id,
            coords,
            properties: markerProperties(id, order),
        };
        const hasMarker = typeof controller.hasMarker === 'function' && controller.hasMarker(id);

        if (hasMarker && typeof controller.updateMarker === 'function') {
            return controller.updateMarker(id, descriptor) !== false;
        }

        if (typeof controller.addMarker === 'function') {
            const result = controller.addMarker(id, descriptor);

            return result !== null && result !== undefined && result !== false;
        }

        if (typeof controller.updateMarker === 'function') {
            return controller.updateMarker(id, descriptor) !== false;
        }
    } catch {
        return false;
    }

    return false;
}

/**
 * Synchronize the client and driver markers with an active order payload.
 */
export function applyOrderMarkers(controller, order) {
    const activeOrder = isObject(order) ? order : null;
    const clientLocation = resolveLocation(activeOrder?.client_location);
    const driverLocation = resolveLocation(activeOrder?.driver_location);

    const client = syncMarker(controller, ORDER_MARKER_CLIENT_ID, clientLocation, activeOrder);
    const driver = syncMarker(controller, ORDER_MARKER_DRIVER_ID, driverLocation, activeOrder);

    return { client, driver };
}

/**
 * Render the active order state, driver, and vehicle into the page.
 */
export function renderOrderPanel(root, order) {
    if (!root) {
        return;
    }

    const activeOrder = isObject(order) ? order : null;
    const status = activeOrder && activeOrder.status !== undefined && activeOrder.status !== null
        ? String(activeOrder.status)
        : '';
    const statusRussian = status === 'new' ? 'Новый'
        : status === 'accepted' ? 'Принят'
        : status === 'arrived' ? 'Водитель прибыл'
        : status === 'in_progress' ? 'Поездка идёт'
        : status === 'completed' ? 'Завершён'
        : status === 'cancelled' ? 'Отменён'
        : status;
    const driverName = typeof activeOrder?.driver?.name === 'string' ? activeOrder.driver.name : '';
    const vehicle = isObject(activeOrder?.vehicle) ? activeOrder.vehicle : null;
    const vehicleModel = typeof vehicle?.car_model === 'string' ? vehicle.car_model : '';
    const vehicleColor = typeof vehicle?.car_color === 'string' ? vehicle.car_color : '';
    const vehicleNumber = typeof vehicle?.car_number === 'string' ? vehicle.car_number : '';
    const vehicleText = vehicleSummary(activeOrder);

    setText(root, '[data-order-status]', statusRussian);
    setAttribute(root, '[data-order-status]', 'data-order-status', status);

    setText(root, '[data-order-driver-name]', driverName);
    setHidden(root, '[data-order-driver]', driverName === '');

    setText(root, '[data-order-vehicle]', vehicleText);
    setHidden(root, '[data-order-vehicle-details]', vehicleText === '');
    setText(root, '[data-order-vehicle-model]', vehicleModel);
    setText(root, '[data-order-vehicle-color]', vehicleColor);
    setText(root, '[data-order-vehicle-number]', vehicleNumber);

    setText(
        root,
        '[data-order-pickup-address]',
        typeof activeOrder?.pickup_address === 'string' ? activeOrder.pickup_address : '',
    );
    setText(
        root,
        '[data-order-destination-address]',
        typeof activeOrder?.destination_address === 'string' ? activeOrder.destination_address : '',
    );

    setHidden(root, '[data-order-empty]', activeOrder !== null);
    setHidden(root, '[data-order-details]', activeOrder === null);
    setHidden(root, '[data-order-arrive-form]', activeOrder === null || status !== 'accepted');
    setHidden(root, '[data-order-start-form]', activeOrder === null || status !== 'arrived');
    setDisabled(root, '[data-order-start-button]', activeOrder === null || status !== 'arrived');
    setHidden(root, '[data-order-complete-form]', activeOrder === null || status !== 'in_progress');
    setDisabled(root, '[data-order-complete-button]', activeOrder === null || status !== 'in_progress');
    const canCancel = activeOrder !== null && ACTIVE_STATUSES.has(status);
    setHidden(root, '[data-order-cancel-form]', !canCancel);
    setDisabled(root, '[data-order-cancel-form] button[type="submit"]', !canCancel);
    setDisabled(root, '[data-order-cancel-button]', !canCancel);
    setAttribute(root, '[data-order-panel]', 'data-order-state', activeOrder ? 'active' : 'empty');

    if (activeOrder && activeOrder.id !== undefined && activeOrder.id !== null) {
        setAttribute(root, '[data-order-panel]', 'data-order-id', String(activeOrder.id));
    } else {
        setAttribute(root, '[data-order-panel]', 'data-order-id', '');
    }
}

/**
 * Show or clear the order polling error/status indicator.
 */
export function showOrderError(root, message) {
    if (!root) {
        return;
    }

    const text = typeof message === 'string' ? message : '';

    queryAll(root, '[data-order-error]').forEach((element) => {
        element.textContent = text;
        element.hidden = text === '';

        if (typeof element.setAttribute === 'function') {
            element.setAttribute('role', 'alert');
        }
    });
}

function resolveWindow(options) {
    if (Object.prototype.hasOwnProperty.call(options, 'window')) {
        return options.window;
    }

    return typeof globalThis.window !== 'undefined' ? globalThis.window : null;
}

function resolveMapController(options, root, panel) {
    if (typeof options.getMapController === 'function') {
        return options.getMapController() || null;
    }

    if (options.mapController) {
        return options.mapController;
    }

    if (options.mapElement && options.mapElement.__taxiMapController) {
        return options.mapElement.__taxiMapController;
    }

    const mapElement = queryOne(panel, '[data-order-map]')
        || queryOne(root, '[data-order-map]')
        || queryOne(panel, '[data-taxi-map]')
        || queryOne(root, '[data-taxi-map]');

    return mapElement?.__taxiMapController ?? null;
}

/**
 * Create a polling controller for the active order endpoint.
 */
export function createOrderPoller(options = {}) {
    const root = options.root
        ?? options.document
        ?? (typeof document !== 'undefined' ? document : null);
    const panel = options.panel
        ?? (root && typeof root.matches === 'function' && root.matches('[data-order-poll]')
            ? root
            : queryOne(root, '[data-order-poll]'))
        ?? root;
    const renderRoot = options.renderRoot ?? panel ?? root;
    const endpoint = options.endpoint
        || (typeof panel?.getAttribute === 'function' && panel.getAttribute('data-order-endpoint'))
        || ACTIVE_ORDER_ENDPOINT;
    const delays = resolvePollingDelays(options);
    const setTimer = options.setTimeout
        ?? ((callback, delay) => setTimeout(callback, delay));
    const clearTimer = options.clearTimeout
        ?? ((timer) => clearTimeout(timer));
    const win = resolveWindow(options);
    const doc = Object.prototype.hasOwnProperty.call(options, 'document')
        ? options.document
        : (root && typeof root.addEventListener === 'function' ? root : null);

    let timer = null;
    let stopped = true;
    let state = 'idle';
    let failureCount = 0;
    let generation = 0;
    let hasSnapshot = false;
    let lastOrder = null;
    let lifecycleBound = false;

    function setPollState(nextState) {
        state = nextState;

        if (panel && typeof panel.setAttribute === 'function') {
            panel.setAttribute('data-order-poll-state', nextState);
        }

        options.onStateChange?.(nextState);
    }

    function notifyOrderUpdated(order) {
        const target = doc ?? win;

        if (!target || typeof target.dispatchEvent !== 'function') {
            return;
        }

        try {
            const EventConstructor =
                typeof win?.CustomEvent === 'function'
                    ? win.CustomEvent
                    : typeof globalThis.CustomEvent === 'function'
                      ? globalThis.CustomEvent
                      : null;
            const event = EventConstructor
                ? new EventConstructor('taxi:order:updated', { detail: order })
                : { type: 'taxi:order:updated', detail: order };

            target.dispatchEvent(event);
        } catch {
            // DOM ordering must not depend on notification listeners.
        }
    }

    function updateOrder(order) {
        hasSnapshot = true;
        lastOrder = order;

        renderOrderPanel(renderRoot, order);
        const controller = resolveMapController(options, root, panel);
        applyOrderMarkers(controller, order);

        if (order !== null && order !== undefined) {
            dispatchDriverEvent(root, DRIVER_ACTIVE_ORDER_EVENT, { order });
        } else {
            dispatchDriverEvent(root, DRIVER_ACTIVE_ORDER_EVENT, { order: null });
        }

        options.onUpdate?.(order);
        notifyOrderUpdated(order);

        return { order, markers: controller !== null };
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
        if (stopped && timer === null && !lifecycleBound) {
            if (info.finalState && state !== info.finalState) {
                setPollState(info.finalState);
            }

            return poller;
        }

        stopped = true;
        generation += 1;

        if (timer !== null) {
            clearTimer(timer);
            timer = null;
        }

        detachLifecycle();

        if (info.finalState) {
            setPollState(info.finalState);
        } else {
            setPollState('stopped');
        }

        options.onStop?.(info);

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

    function scheduleFailure(message) {
        failureCount += 1;
        showOrderError(renderRoot, message);
        setPollState('retrying');
        options.onError?.({
            attempt: failureCount,
            message,
        });
        schedule(computeBackoffDelay(failureCount, options));
    }

    async function poll() {
        if (stopped) {
            return;
        }

        const runId = generation;
        setPollState('loading');

        const result = await fetchActiveOrder({
            fetch: options.fetch,
            endpoint,
        });

        if (stopped || runId !== generation) {
            return;
        }

        if (!result.ok) {
            if (result.status === 401 || result.status === 403) {
                showOrderError(renderRoot, '');
                stop({ reason: result.status === 401 ? 'unauthorized' : 'forbidden', finalState: 'stopped' });

                return;
            }

            scheduleFailure(result.networkError ? ORDER_NETWORK_ERROR_MESSAGE : ORDER_LOAD_ERROR_MESSAGE);

            return;
        }

        const payload = result.data;

        if (!isObject(payload) || !Object.prototype.hasOwnProperty.call(payload, 'order')) {
            scheduleFailure(ORDER_LOAD_ERROR_MESSAGE);

            return;
        }

        const order = payload.order;

        if (order === null) {
            failureCount = 0;
            showOrderError(renderRoot, '');
            updateOrder(null);
            stop({ reason: 'empty', finalState: 'empty' });

            return;
        }

        if (!isObject(order)) {
            scheduleFailure(ORDER_LOAD_ERROR_MESSAGE);

            return;
        }

        failureCount = 0;
        showOrderError(renderRoot, '');
        updateOrder(order);

        if (TERMINAL_STATUSES.has(String(order.status ?? ''))) {
            stop({ reason: 'terminal', finalState: 'stopped' });

            return;
        }

        setPollState('active');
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
            setPollState('waiting');
            schedule(delays.firstDelay);

            return poller;
        },
        stop,
        clear() {
            failureCount = 0;
            showOrderError(renderRoot, '');
            updateOrder(null);
            hasSnapshot = false;

            return poller;
        },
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

            const controller = resolveMapController(options, root, panel);
            applyOrderMarkers(controller, lastOrder);

            return { order: lastOrder, markers: controller !== null };
        },
        getState: () => state,
        isRunning: () => !stopped,
        getLastOrder: () => lastOrder,
        getSettings: () => ({ ...delays, endpoint }),
    };

    return poller;
}

/**
 * Create and start the order poller for the first polling panel under root.
 */
export function startOrderPolling(options = {}) {
    return createOrderPoller(options).start();
}

/**
 * Initialize order polling for a polling panel in the document.
 */
export function initOrderPolling(root = typeof document !== 'undefined' ? document : null, options = {}) {
    if (!root) {
        return null;
    }

    const isPanel = (typeof root.matches === 'function' && root.matches('[data-order-poll]'))
        || (typeof root.getAttribute === 'function' && root.getAttribute('data-order-poll') !== null);
    const panel = isPanel ? root : queryOne(root, '[data-order-poll]');

    if (!panel) {
        return null;
    }

    if (panel.__orderPoller) {
        return panel.__orderPoller;
    }

    const driverHome =
        (typeof root.matches === 'function' && root.matches('[data-driver-home]') ? root : null)
        ?? root.closest?.('[data-driver-home]')
        ?? queryOne(root, '[data-driver-home]');
    const clientHome =
        (typeof root.matches === 'function' && root.matches('[data-client-home]') ? root : null)
        ?? root.closest?.('[data-client-home]')
        ?? queryOne(root, '[data-client-home]');
    const driverActivePage =
        (typeof root.matches === 'function' && root.matches('[data-driver-active-order-page]') ? root : null)
        ?? root.closest?.('[data-driver-active-order-page]')
        ?? panel.closest?.('[data-driver-active-order-page]')
        ?? queryOne(root, '[data-driver-active-order-page]');
    const clientActivePage =
        (typeof root.matches === 'function' && root.matches('[data-client-active-order-page]') ? root : null)
        ?? root.closest?.('[data-client-active-order-page]')
        ?? panel.closest?.('[data-client-active-order-page]')
        ?? queryOne(root, '[data-client-active-order-page]');
    const pageRoot = clientActivePage ?? driverActivePage ?? clientHome ?? driverHome ?? root;
    const originalOnUpdate = options.onUpdate;
    const originalOnStop = options.onStop;
    const pollerOptions = {
        ...options,
        root: options.root ?? pageRoot,
        panel,
        document: Object.prototype.hasOwnProperty.call(options, 'document') ? options.document : root,
        renderRoot: options.renderRoot ?? panel,
    };

    if (driverHome) {
        pollerOptions.onUpdate = (order) => {
            originalOnUpdate?.(order);
            redirectDriverOnActiveOrder(order, options.location);
        };
    } else if (clientHome) {
        pollerOptions.onUpdate = (order) => {
            originalOnUpdate?.(order);
            redirectOnClientActiveOrder(order, options.location);
        };
    }

    if (driverActivePage) {
        const homeUrl = typeof driverActivePage.getAttribute === 'function'
            ? driverActivePage.getAttribute('data-driver-home-url')
            : null;

        pollerOptions.onStop = (info) => {
            originalOnStop?.(info);

            if (info?.reason === 'empty' || info?.reason === 'terminal') {
                redirectToDriverHome(options.location, homeUrl || undefined);
            }
        };
    } else if (clientActivePage) {
        const homeUrl = typeof clientActivePage.getAttribute === 'function'
            ? clientActivePage.getAttribute('data-client-home-url')
            : null;

        pollerOptions.onStop = (info) => {
            originalOnStop?.(info);

            if (info?.reason === 'empty' || info?.reason === 'terminal') {
                redirectToClientHome(options.location, homeUrl || undefined);
            }
        };
    }

    const poller = createOrderPoller(pollerOptions);

    panel.__orderPoller = poller;
    poller.start();

    return poller;
}
