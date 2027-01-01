import { describe, expect, it, vi } from 'vitest';
import {
    ACTIVE_ORDER_ENDPOINT,
    ORDER_LOAD_ERROR_MESSAGE,
    ORDER_MARKER_CLIENT_ID,
    ORDER_MARKER_DRIVER_ID,
    ORDER_NETWORK_ERROR_MESSAGE,
    ORDER_POLL_BACKOFF_BASE_MS,
    ORDER_POLL_FIRST_DELAY_MS,
    ORDER_POLL_INTERVAL_MS,
    ORDER_POLL_MAX_BACKOFF_MS,
    ORDER_POLL_MAX_FIRST_DELAY_MS,
    ORDER_POLL_MAX_INTERVAL_MS,
    ORDER_POLL_MIN_INTERVAL_MS,
    applyOrderMarkers,
    computeBackoffDelay,
    createOrderPoller,
    fetchActiveOrder,
    initOrderPolling,
    renderOrderPanel,
    resolvePollingDelays,
    showOrderError,
    startOrderPolling,
} from './order-polling.js';

function matchesSelector(element, selector) {
    return selector.split(',').some((part) => {
        const attributeMatch = part.trim().match(/^\[([^\]]+)\]$/);

        if (!attributeMatch) {
            return false;
        }

        return element.getAttribute(attributeMatch[1]) !== null;
    });
}

class FakeElement {
    constructor(tagName = 'div', options = {}) {
        this.tagName = tagName.toUpperCase();
        this.attributes = new Map(Object.entries(options.attributes || {}));
        this.children = [];
        this.hidden = Boolean(options.hidden);
        this.textContent = options.textContent || '';
        this.listeners = new Map();
    }

    getAttribute(name) {
        return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
    }

    hasAttribute(name) {
        return this.attributes.has(name);
    }

    appendChild(child) {
        this.children.push(child);
        return child;
    }

    matches(selector) {
        return matchesSelector(this, selector);
    }

    querySelectorAll(selector) {
        const found = [];

        const visit = (node) => {
            node.children.forEach((child) => {
                if (matchesSelector(child, selector)) {
                    found.push(child);
                }

                visit(child);
            });
        };

        visit(this);

        return found;
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }

    addEventListener(type, listener) {
        const listeners = this.listeners.get(type) || [];
        listeners.push(listener);
        this.listeners.set(type, listeners);
    }

    removeEventListener(type, listener) {
        const listeners = this.listeners.get(type) || [];
        this.listeners.set(type, listeners.filter((entry) => entry !== listener));
    }

    listenerCount(type) {
        return (this.listeners.get(type) || []).length;
    }

    dispatch(type, event = {}) {
        (this.listeners.get(type) || []).forEach((listener) => listener(event));
    }

    dispatchEvent(event) {
        (this.listeners.get(event?.type) || []).forEach((listener) => listener(event));
        return true;
    }
}

class FakeDocument extends FakeElement {
    constructor() {
        super('document');
        this.body = new FakeElement('body', { attributes: { 'data-role': 'client' } });
        this.appendChild(this.body);
    }

    appendToBody(element) {
        this.body.appendChild(element);
        return element;
    }

    querySelectorAll(selector) {
        const found = super.querySelectorAll(selector);

        if (matchesSelector(this.body, selector)) {
            found.unshift(this.body);
        }

        return found;
    }
}

class FakeWindow {
    constructor() {
        this.listeners = new Map();
    }

    addEventListener(type, listener) {
        const listeners = this.listeners.get(type) || [];
        listeners.push(listener);
        this.listeners.set(type, listeners);
    }

    removeEventListener(type, listener) {
        const listeners = this.listeners.get(type) || [];
        this.listeners.set(type, listeners.filter((entry) => entry !== listener));
    }

    listenerCount(type) {
        return (this.listeners.get(type) || []).length;
    }

    dispatch(type, event = {}) {
        (this.listeners.get(type) || []).forEach((listener) => listener(event));
    }
}

class FakeMapController {
    constructor() {
        this.markers = new Map();
        this.calls = [];
    }

    hasMarker(id) {
        return this.markers.has(id);
    }

    addMarker(id, descriptor) {
        this.calls.push({ method: 'add', id, descriptor });
        this.markers.set(id, {
            id,
            coords: descriptor.coords,
            properties: { ...descriptor.properties },
        });

        return id;
    }

    updateMarker(id, descriptor) {
        this.calls.push({ method: 'update', id, descriptor });
        const existing = this.markers.get(id);

        if (!existing) {
            return false;
        }

        if (descriptor.coords) {
            existing.coords = descriptor.coords;
        }

        if (descriptor.properties) {
            existing.properties = { ...existing.properties, ...descriptor.properties };
        }

        return true;
    }

    removeMarker(id) {
        this.calls.push({ method: 'remove', id });
        return this.markers.delete(id);
    }
}

function createScheduler() {
    let nextId = 1;
    const timers = new Map();

    return {
        timers,
        setTimeout(callback, delay) {
            const id = nextId;
            nextId += 1;
            timers.set(id, { callback, delay });
            return id;
        },
        clearTimeout(id) {
            timers.delete(id);
        },
        pendingDelays() {
            return Array.from(timers.values()).map((timer) => timer.delay);
        },
        pendingCount() {
            return timers.size;
        },
        async runNext() {
            const first = timers.entries().next();

            if (first.done) {
                return null;
            }

            const [id, timer] = first.value;
            timers.delete(id);
            timer.callback();

            for (let i = 0; i < 12; i += 1) {
                await Promise.resolve();
            }

            return timer.delay;
        },
    };
}

function jsonResponse(status, payload) {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: vi.fn().mockResolvedValue(payload),
    };
}

function createPanel(options = {}) {
    const panel = new FakeElement('div', {
        attributes: {
            'data-order-poll': '',
            'data-order-poll-state': 'idle',
            'data-order-panel': '',
        },
    });
    const map = new FakeElement('div', { attributes: { 'data-taxi-map': '', 'data-order-map': '' } });
    const status = new FakeElement('dd', { attributes: { 'data-order-status': 'empty' } });
    const driver = new FakeElement('div', { attributes: { 'data-order-driver': '' }, hidden: true });
    const driverName = new FakeElement('dd', { attributes: { 'data-order-driver-name': '' } });
    const vehicle = new FakeElement('div', { attributes: { 'data-order-vehicle-details': '' }, hidden: true });
    const vehicleSummary = new FakeElement('span', { attributes: { 'data-order-vehicle': '' } });
    const vehicleModel = new FakeElement('span', { attributes: { 'data-order-vehicle-model': '' } });
    const vehicleColor = new FakeElement('span', { attributes: { 'data-order-vehicle-color': '' } });
    const vehicleNumber = new FakeElement('span', { attributes: { 'data-order-vehicle-number': '' } });
    const pickup = new FakeElement('dd', { attributes: { 'data-order-pickup-address': '' } });
    const destination = new FakeElement('dd', { attributes: { 'data-order-destination-address': '' } });
    const empty = new FakeElement('p', { attributes: { 'data-order-empty': '' } });
    const details = new FakeElement('dl', { attributes: { 'data-order-details': '' }, hidden: true });
    const arriveForm = new FakeElement('form', { attributes: { 'data-order-arrive-form': '' } });
    const startButton = new FakeElement('button', { attributes: { type: 'submit', 'data-order-start-button': '' } });
    const startForm = new FakeElement('form', { attributes: { 'data-order-start-form': '' } });
    startForm.appendChild(startButton);
    const completeButton = new FakeElement('button', { attributes: { type: 'submit', 'data-order-complete-button': '' } });
    const completeForm = new FakeElement('form', { attributes: { 'data-order-complete-form': '' } });
    completeForm.appendChild(completeButton);
    const cancelButton = new FakeElement('button', { attributes: { 'data-order-cancel-button': '' } });
    const cancelForm = new FakeElement('form', { attributes: { 'data-order-cancel-form': '' } });
    cancelForm.appendChild(cancelButton);
    const error = new FakeElement('p', { attributes: { 'data-order-error': '' }, hidden: true });
    const orderPanel = new FakeElement('div', { attributes: { 'data-order-panel': '' } });

    driver.appendChild(driverName);
    vehicle.appendChild(vehicleSummary);
    vehicle.appendChild(vehicleModel);
    vehicle.appendChild(vehicleColor);
    vehicle.appendChild(vehicleNumber);
    details.appendChild(status);
    details.appendChild(driver);
    details.appendChild(vehicle);
    details.appendChild(pickup);
    details.appendChild(destination);
    orderPanel.appendChild(empty);
    orderPanel.appendChild(details);
    orderPanel.appendChild(arriveForm);
    orderPanel.appendChild(startForm);
    orderPanel.appendChild(completeForm);
    orderPanel.appendChild(cancelForm);
    orderPanel.appendChild(error);
    if (!options.separateMap) {
        panel.appendChild(map);
    }
    panel.appendChild(orderPanel);

    return {
        panel,
        map,
        status,
        driver,
        driverName,
        vehicle,
        vehicleSummary,
        vehicleModel,
        vehicleColor,
        vehicleNumber,
        pickup,
        destination,
        empty,
        details,
        arriveForm,
        startForm,
        startButton,
        completeForm,
        completeButton,
        cancelForm,
        cancelButton,
        error,
        orderPanel,
    };
}

function fullOrder(overrides = {}) {
    return {
        id: 7,
        status: 'accepted',
        pickup_address: 'Pickup Street, 1',
        pickup_lat: 55.75,
        pickup_lng: 37.61,
        destination_address: 'Destination Avenue, 2',
        destination_lat: 55.8,
        destination_lng: 37.7,
        created_at: '2026-01-01T09:00:00.000000Z',
        updated_at: '2026-01-01T10:00:00.000000Z',
        driver: { id: 3, name: 'Ivan Driver' },
        vehicle: { car_model: 'Lada Vesta', car_color: 'White', car_number: 'A123BC' },
        driver_location: { latitude: 55.76, longitude: 37.62, updated_at: '2026-01-01T10:05:00.000000Z' },
        client_location: null,
        ...overrides,
    };
}

describe('order polling constants and backoff', () => {
    it('exposes bounded polling constants for the first delay, interval and backoff', () => {
        expect(ACTIVE_ORDER_ENDPOINT).toBe('/api/orders/active');
        expect(ORDER_POLL_FIRST_DELAY_MS).toBeGreaterThan(0);
        expect(ORDER_POLL_FIRST_DELAY_MS).toBeLessThanOrEqual(ORDER_POLL_MAX_FIRST_DELAY_MS);
        expect(ORDER_POLL_MAX_FIRST_DELAY_MS).toBeLessThanOrEqual(1000);
        expect(ORDER_POLL_INTERVAL_MS).toBeGreaterThanOrEqual(ORDER_POLL_MIN_INTERVAL_MS);
        expect(ORDER_POLL_INTERVAL_MS).toBeLessThanOrEqual(ORDER_POLL_MAX_INTERVAL_MS);
        expect(ORDER_POLL_MIN_INTERVAL_MS).toBeGreaterThanOrEqual(1000);
        expect(ORDER_POLL_INTERVAL_MS).toBeGreaterThanOrEqual(2000);
        expect(ORDER_POLL_MAX_INTERVAL_MS).toBeLessThanOrEqual(15000);
        expect(ORDER_POLL_MAX_BACKOFF_MS).toBeGreaterThanOrEqual(ORDER_POLL_BACKOFF_BASE_MS);
        expect(ORDER_POLL_MAX_BACKOFF_MS).toBeLessThanOrEqual(60000);
    });

    it('clamps configured delays to the bounded polling schedule', () => {
        expect(resolvePollingDelays()).toEqual({
            firstDelay: ORDER_POLL_FIRST_DELAY_MS,
            interval: ORDER_POLL_INTERVAL_MS,
            backoffBase: ORDER_POLL_BACKOFF_BASE_MS,
            maxBackoff: ORDER_POLL_MAX_BACKOFF_MS,
        });

        expect(resolvePollingDelays({
            firstDelayMs: 999999,
            intervalMs: 5,
            backoffBaseMs: 999999,
            maxBackoffMs: 999999,
        })).toEqual({
            firstDelay: ORDER_POLL_MAX_FIRST_DELAY_MS,
            interval: ORDER_POLL_MIN_INTERVAL_MS,
            backoffBase: ORDER_POLL_MAX_BACKOFF_MS,
            maxBackoff: ORDER_POLL_MAX_BACKOFF_MS,
        });

        expect(resolvePollingDelays({
            firstDelayMs: 'invalid',
            intervalMs: 999999,
            backoffBaseMs: 100,
            maxBackoffMs: 100,
        })).toEqual({
            firstDelay: ORDER_POLL_FIRST_DELAY_MS,
            interval: ORDER_POLL_MAX_INTERVAL_MS,
            backoffBase: ORDER_POLL_MIN_INTERVAL_MS,
            maxBackoff: ORDER_POLL_MAX_INTERVAL_MS,
        });

        expect(resolvePollingDelays({ firstDelayMs: -50, intervalMs: '3000' })).toEqual({
            firstDelay: 0,
            interval: 3000,
            backoffBase: ORDER_POLL_BACKOFF_BASE_MS,
            maxBackoff: ORDER_POLL_MAX_BACKOFF_MS,
        });
    });

    it('computes bounded exponential backoff for repeated failures', () => {
        expect(computeBackoffDelay(1)).toBe(2000);
        expect(computeBackoffDelay(2)).toBe(4000);
        expect(computeBackoffDelay(3)).toBe(8000);
        expect(computeBackoffDelay(4)).toBe(16000);
        expect(computeBackoffDelay(5)).toBe(30000);
        expect(computeBackoffDelay(20)).toBe(30000);
        expect(computeBackoffDelay('invalid')).toBe(2000);
        expect(computeBackoffDelay(0, { maxBackoffMs: 5000 })).toBe(2000);
    });
});

describe('fetchActiveOrder', () => {
    it('requests ORDER-06 as JSON and returns the parsed payload', async () => {
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { order: { id: 5 } }));

        const result = await fetchActiveOrder({ fetch: fetchMock });

        expect(fetchMock).toHaveBeenCalledWith('/api/orders/active', {
            method: 'GET',
            headers: { Accept: 'application/json' },
            credentials: 'same-origin',
        });
        expect(result).toEqual({
            ok: true,
            status: 200,
            data: { order: { id: 5 } },
            networkError: false,
        });
    });

    it('supports custom endpoints, missing bodies and fallback status checks', async () => {
        const fetchMock = vi.fn().mockResolvedValue({ status: 204 });

        const result = await fetchActiveOrder({ fetch: fetchMock, endpoint: '/custom/active' });

        expect(fetchMock).toHaveBeenCalledWith('/custom/active', expect.any(Object));
        expect(result).toEqual({ ok: true, status: 204, data: null, networkError: false });

        const invalidJson = await fetchActiveOrder({
            fetch: vi.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: vi.fn().mockRejectedValue(new Error('bad json')),
            }),
        });
        expect(invalidJson).toEqual({ ok: true, status: 200, data: null, networkError: false });
    });

    it('reports network failures and unavailable fetch implementations without throwing', async () => {
        const network = await fetchActiveOrder({
            fetch: vi.fn().mockRejectedValue(new Error('offline')),
        });

        expect(network).toEqual({ ok: false, status: 0, data: null, networkError: true });

        const unavailable = await fetchActiveOrder({ fetch: 'not-a-function' });

        expect(unavailable).toEqual({ ok: false, status: 0, data: null, networkError: true });
    });
});

describe('order markers and panel rendering', () => {
    it('adds, updates, and removes client and driver markers from the order payload', () => {
        const controller = new FakeMapController();
        const order = fullOrder({
            client_location: { latitude: 55.7, longitude: 37.6 },
            driver_location: { latitude: 55.8, longitude: 37.7 },
        });

        expect(applyOrderMarkers(controller, order)).toEqual({ client: true, driver: true });
        expect(controller.markers.get(ORDER_MARKER_CLIENT_ID).coords).toEqual([55.7, 37.6]);
        expect(controller.markers.get(ORDER_MARKER_DRIVER_ID).coords).toEqual([55.8, 37.7]);
        expect(controller.markers.get(ORDER_MARKER_DRIVER_ID).properties.balloonContent)
            .toContain('Ivan Driver');
        expect(controller.markers.get(ORDER_MARKER_DRIVER_ID).properties.balloonContent)
            .toContain('White');

        const moved = fullOrder({
            driver: { id: 3, name: 'Petr' },
            vehicle: null,
            client_location: { latitude: 55.71, longitude: 37.61 },
            driver_location: { latitude: 55.81, longitude: 37.71 },
        });

        expect(applyOrderMarkers(controller, moved)).toEqual({ client: true, driver: true });
        expect(controller.calls.filter((call) => call.method === 'update')).toHaveLength(2);
        expect(controller.markers.get(ORDER_MARKER_DRIVER_ID).coords).toEqual([55.81, 37.71]);
        expect(controller.markers.get(ORDER_MARKER_DRIVER_ID).properties.balloonContent)
            .toBe('Petr');

        expect(applyOrderMarkers(controller, null)).toEqual({ client: false, driver: false });
        expect(controller.markers.size).toBe(0);
        expect(controller.calls.filter((call) => call.method === 'remove')).toHaveLength(2);
    });

    it('skips invalid coordinates and tolerates missing or failing map controllers', () => {
        const controller = new FakeMapController();

        applyOrderMarkers(controller, fullOrder({
            client_location: { latitude: 120, longitude: 37 },
            driver_location: null,
        }));
        expect(controller.markers.size).toBe(0);

        expect(() => applyOrderMarkers(null, fullOrder())).not.toThrow();
        expect(applyOrderMarkers(null, fullOrder())).toEqual({ client: false, driver: false });

        const addOnly = {
            addMarker: vi.fn().mockReturnValue('driver'),
            removeMarker: vi.fn(),
        };
        expect(applyOrderMarkers(addOnly, fullOrder({
            driver_location: { latitude: 1, longitude: 2 },
        })).driver).toBe(true);

        const failing = {
            hasMarker: () => false,
            addMarker: () => {
                throw new Error('map failed');
            },
            removeMarker: () => {
                throw new Error('map failed');
            },
        };

        expect(applyOrderMarkers(failing, fullOrder({
            driver_location: { latitude: 1, longitude: 2 },
        }))).toEqual({ client: false, driver: false });
    });

    it('renders order status, driver, vehicle, addresses and empty state', () => {
        const page = createPanel();

        renderOrderPanel(page.panel, fullOrder());

        expect(page.status.textContent).toBe('Принят');
        expect(page.status.getAttribute('data-order-status')).toBe('accepted');
        expect(page.driver.hidden).toBe(false);
        expect(page.driverName.textContent).toBe('Ivan Driver');
        expect(page.vehicle.hidden).toBe(false);
        expect(page.vehicleSummary.textContent).toBe('White · Lada Vesta · A123BC');
        expect(page.vehicleModel.textContent).toBe('Lada Vesta');
        expect(page.vehicleColor.textContent).toBe('White');
        expect(page.vehicleNumber.textContent).toBe('A123BC');
        expect(page.pickup.textContent).toBe('Pickup Street, 1');
        expect(page.destination.textContent).toBe('Destination Avenue, 2');
        expect(page.empty.hidden).toBe(true);
        expect(page.details.hidden).toBe(false);
        expect(page.arriveForm.hidden).toBe(false);
        expect(page.startForm.hidden).toBe(true);
        expect(page.startButton.disabled).toBe(true);
        expect(page.completeForm.hidden).toBe(true);
        expect(page.completeButton.disabled).toBe(true);
        expect(page.cancelForm.hidden).toBe(false);
        expect(page.cancelButton.disabled).toBe(false);
        expect(page.orderPanel.getAttribute('data-order-state')).toBe('active');
        expect(page.orderPanel.getAttribute('data-order-id')).toBe('7');

        renderOrderPanel(page.panel, fullOrder({ status: 'arrived' }));

        expect(page.status.textContent).toBe('Водитель прибыл');
        expect(page.arriveForm.hidden).toBe(true);
        expect(page.startForm.hidden).toBe(false);
        expect(page.startButton.disabled).toBe(false);
        expect(page.completeForm.hidden).toBe(true);
        expect(page.completeButton.disabled).toBe(true);
        expect(page.cancelForm.hidden).toBe(false);
        expect(page.cancelButton.disabled).toBe(false);

        renderOrderPanel(page.panel, fullOrder({ status: 'in_progress' }));

        expect(page.status.textContent).toBe('Поездка идёт');
        expect(page.startForm.hidden).toBe(true);
        expect(page.startButton.disabled).toBe(true);
        expect(page.completeForm.hidden).toBe(false);
        expect(page.completeButton.disabled).toBe(false);

        for (const terminalStatus of ['completed', 'cancelled']) {
            renderOrderPanel(page.panel, fullOrder({ status: terminalStatus }));
            expect(page.cancelForm.hidden).toBe(true);
            expect(page.cancelButton.disabled).toBe(true);
            expect(page.startForm.hidden).toBe(true);
            expect(page.startButton.disabled).toBe(true);
            expect(page.completeForm.hidden).toBe(true);
            expect(page.completeButton.disabled).toBe(true);
        }

        renderOrderPanel(page.panel, fullOrder());

        expect(page.arriveForm.hidden).toBe(false);
        expect(page.startForm.hidden).toBe(true);
        expect(page.completeForm.hidden).toBe(true);
        expect(page.completeButton.disabled).toBe(true);
        expect(page.cancelForm.hidden).toBe(false);
        expect(page.cancelButton.disabled).toBe(false);

        renderOrderPanel(page.panel, null);

        expect(page.status.textContent).toBe('');
        expect(page.driver.hidden).toBe(true);
        expect(page.driverName.textContent).toBe('');
        expect(page.vehicle.hidden).toBe(true);
        expect(page.vehicleSummary.textContent).toBe('');
        expect(page.pickup.textContent).toBe('');
        expect(page.destination.textContent).toBe('');
        expect(page.empty.hidden).toBe(false);
        expect(page.details.hidden).toBe(true);
        expect(page.arriveForm.hidden).toBe(true);
        expect(page.startForm.hidden).toBe(true);
        expect(page.startButton.disabled).toBe(true);
        expect(page.completeForm.hidden).toBe(true);
        expect(page.completeButton.disabled).toBe(true);
        expect(page.cancelForm.hidden).toBe(true);
        expect(page.cancelButton.disabled).toBe(true);
        expect(page.orderPanel.getAttribute('data-order-state')).toBe('empty');
        expect(page.orderPanel.getAttribute('data-order-id')).toBe('');

        expect(() => renderOrderPanel(null, fullOrder())).not.toThrow();
    });

    it('shows and clears the polling error indicator safely', () => {
        const page = createPanel();

        showOrderError(page.panel, ORDER_NETWORK_ERROR_MESSAGE);

        expect(page.error.hidden).toBe(false);
        expect(page.error.textContent).toBe(ORDER_NETWORK_ERROR_MESSAGE);
        expect(page.error.getAttribute('role')).toBe('alert');

        showOrderError(page.panel, '');

        expect(page.error.hidden).toBe(true);
        expect(page.error.textContent).toBe('');

        expect(() => showOrderError(null, 'message')).not.toThrow();

        const brokenRoot = {
            querySelectorAll() {
                throw new Error('broken selectors');
            },
            querySelector() {
                throw new Error('broken selectors');
            },
        };
        expect(() => renderOrderPanel(brokenRoot, null)).not.toThrow();
        expect(() => showOrderError(brokenRoot, 'ignored')).not.toThrow();
    });
});

describe('order polling lifecycle', () => {
    function createPollerHarness(responses, options = {}) {
        const page = createPanel();
        const controller = new FakeMapController();
        page.map.__taxiMapController = controller;
        const scheduler = createScheduler();
        const fetchMock = vi.fn();

        responses.forEach((response) => {
            if (response instanceof Error) {
                fetchMock.mockRejectedValueOnce(response);
            } else if (response && response.ok !== undefined) {
                fetchMock.mockResolvedValueOnce(response);
            } else {
                fetchMock.mockResolvedValueOnce(jsonResponse(200, response));
            }
        });

        const poller = createOrderPoller({
            root: page.panel,
            panel: page.panel,
            fetch: fetchMock,
            setTimeout: scheduler.setTimeout,
            clearTimeout: scheduler.clearTimeout,
            ...options,
        });

        return { page, controller, scheduler, fetchMock, poller };
    }

    it('uses the bounded first delay, then polls at the fixed interval and applies updates', async () => {
        const { page, controller, scheduler, fetchMock, poller } = createPollerHarness([
            { order: fullOrder({ status: 'new', driver: null, vehicle: null }) },
            { order: fullOrder({ status: 'accepted' }) },
        ]);

        poller.start();

        expect(poller.isRunning()).toBe(true);
        expect(poller.getState()).toBe('waiting');
        expect(page.panel.getAttribute('data-order-poll-state')).toBe('waiting');
        expect(scheduler.pendingDelays()).toEqual([ORDER_POLL_FIRST_DELAY_MS]);
        expect(fetchMock).not.toHaveBeenCalled();

        await scheduler.runNext();

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(page.status.textContent).toBe('Новый');
        expect(page.driver.hidden).toBe(true);
        expect(page.vehicle.hidden).toBe(true);
        expect(controller.markers.has(ORDER_MARKER_DRIVER_ID)).toBe(true);
        expect(controller.markers.get(ORDER_MARKER_DRIVER_ID).coords).toEqual([55.76, 37.62]);
        expect(page.panel.getAttribute('data-order-poll-state')).toBe('active');
        expect(scheduler.pendingDelays()).toEqual([ORDER_POLL_INTERVAL_MS]);

        await scheduler.runNext();

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(page.status.textContent).toBe('Принят');
        expect(page.driver.hidden).toBe(false);
        expect(page.driverName.textContent).toBe('Ivan Driver');
        expect(page.vehicle.hidden).toBe(false);
        expect(page.vehicleSummary.textContent).toBe('White · Lada Vesta · A123BC');
        expect(controller.markers.get(ORDER_MARKER_DRIVER_ID).coords).toEqual([55.76, 37.62]);
        expect(scheduler.pendingDelays()).toEqual([ORDER_POLL_INTERVAL_MS]);
        expect(page.panel.getAttribute('data-order-poll-state')).toBe('active');

        poller.stop();
        expect(scheduler.pendingCount()).toBe(0);
    });

    it('clears the rendered state and markers without stopping the poller', async () => {
        const { page, controller, scheduler, poller } = createPollerHarness([
            { order: fullOrder({ client_location: { latitude: 55.7, longitude: 37.6 } }) },
        ]);

        poller.start();
        await scheduler.runNext();

        expect(page.status.textContent).toBe('Принят');
        expect(page.details.hidden).toBe(false);
        expect(page.cancelForm.hidden).toBe(false);
        expect(page.orderPanel.getAttribute('data-order-state')).toBe('active');
        expect(controller.markers.has(ORDER_MARKER_CLIENT_ID)).toBe(true);
        expect(controller.markers.has(ORDER_MARKER_DRIVER_ID)).toBe(true);

        expect(poller.clear()).toBe(poller);

        expect(page.status.textContent).toBe('');
        expect(page.details.hidden).toBe(true);
        expect(page.empty.hidden).toBe(false);
        expect(page.cancelForm.hidden).toBe(true);
        expect(page.cancelButton.disabled).toBe(true);
        expect(page.orderPanel.getAttribute('data-order-state')).toBe('empty');
        expect(page.orderPanel.getAttribute('data-order-id')).toBe('');
        expect(controller.markers.has(ORDER_MARKER_CLIENT_ID)).toBe(false);
        expect(controller.markers.has(ORDER_MARKER_DRIVER_ID)).toBe(false);
        expect(poller.refresh()).toBeNull();

        // clear() itself leaves the polling loop alone; stop() ends it.
        expect(poller.isRunning()).toBe(true);
        expect(poller.getState()).toBe('active');

        poller.stop({ reason: 'cancelled', finalState: 'stopped' });

        expect(poller.isRunning()).toBe(false);
        expect(page.panel.getAttribute('data-order-poll-state')).toBe('stopped');
        expect(scheduler.pendingCount()).toBe(0);
    });

    it('updates markers when the driver and client locations change between responses', async () => {
        const { controller, scheduler, poller } = createPollerHarness([
            {
                order: fullOrder({
                    client_location: { latitude: 55.7, longitude: 37.6 },
                    driver_location: { latitude: 55.8, longitude: 37.7 },
                }),
            },
            {
                order: fullOrder({
                    client_location: { latitude: 55.71, longitude: 37.61 },
                    driver_location: { latitude: 55.79, longitude: 37.69 },
                }),
            },
        ]);

        poller.start();
        await scheduler.runNext();

        expect(controller.markers.get(ORDER_MARKER_CLIENT_ID).coords).toEqual([55.7, 37.6]);
        expect(controller.markers.get(ORDER_MARKER_DRIVER_ID).coords).toEqual([55.8, 37.7]);

        await scheduler.runNext();

        expect(controller.markers.get(ORDER_MARKER_CLIENT_ID).coords).toEqual([55.71, 37.61]);
        expect(controller.markers.get(ORDER_MARKER_DRIVER_ID).coords).toEqual([55.79, 37.69]);
        expect(controller.calls.filter((call) => call.method === 'update')).toHaveLength(2);
    });

    it('stops on {"order": null}, clears markers, and clears state on an empty response', async () => {
        const updates = [];
        const stops = [];
        const { page, controller, scheduler, fetchMock, poller } = createPollerHarness([
            { order: fullOrder() },
            { order: null },
        ], {
            onUpdate: (order) => updates.push(order),
            onStop: (info) => stops.push(info),
        });

        poller.start();
        await scheduler.runNext();
        expect(controller.markers.size).toBe(1);

        await scheduler.runNext();

        expect(updates).toHaveLength(2);
        expect(updates[1]).toBeNull();
        expect(controller.markers.size).toBe(0);
        expect(page.status.textContent).toBe('');
        expect(page.driver.hidden).toBe(true);
        expect(page.vehicle.hidden).toBe(true);
        expect(page.empty.hidden).toBe(false);
        expect(page.details.hidden).toBe(true);
        expect(page.panel.getAttribute('data-order-poll-state')).toBe('empty');
        expect(poller.isRunning()).toBe(false);
        expect(poller.getState()).toBe('empty');
        expect(scheduler.pendingCount()).toBe(0);
        expect(stops).toHaveLength(1);
        expect(stops[0].reason).toBe('empty');

        expect(await scheduler.runNext()).toBeNull();
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('does not draw or keep markers when the first response has no order', async () => {
        const { page, controller, scheduler, fetchMock, poller } = createPollerHarness([
            { order: null },
        ]);
        controller.markers.set(ORDER_MARKER_CLIENT_ID, { id: ORDER_MARKER_CLIENT_ID });
        controller.markers.set(ORDER_MARKER_DRIVER_ID, { id: ORDER_MARKER_DRIVER_ID });

        poller.start();
        await scheduler.runNext();

        expect(controller.markers.size).toBe(0);
        expect(page.status.textContent).toBe('');
        expect(page.empty.hidden).toBe(false);
        expect(poller.isRunning()).toBe(false);
        expect(scheduler.pendingCount()).toBe(0);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it.each([401, 403])('stops polling on HTTP %i responses', async (status) => {
        const stops = [];
        const { page, scheduler, fetchMock, poller } = createPollerHarness([
            jsonResponse(status, { message: 'Forbidden' }),
        ], {
            onStop: (info) => stops.push(info),
        });

        poller.start();
        await scheduler.runNext();

        expect(poller.isRunning()).toBe(false);
        expect(poller.getState()).toBe('stopped');
        expect(page.panel.getAttribute('data-order-poll-state')).toBe('stopped');
        expect(page.error.hidden).toBe(true);
        expect(scheduler.pendingCount()).toBe(0);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(stops).toHaveLength(1);
        expect(stops[0].reason).toBe(status === 401 ? 'unauthorized' : 'forbidden');

        expect(await scheduler.runNext()).toBeNull();
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('clears a previous retry error when a later response stops polling on 401', async () => {
        const { page, scheduler, poller } = createPollerHarness([
            new Error('offline'),
            jsonResponse(401, { message: 'Unauthenticated.' }),
        ]);

        poller.start();
        await scheduler.runNext();
        expect(page.error.hidden).toBe(false);
        expect(page.panel.getAttribute('data-order-poll-state')).toBe('retrying');

        await scheduler.runNext();

        expect(page.error.hidden).toBe(true);
        expect(page.error.textContent).toBe('');
        expect(page.panel.getAttribute('data-order-poll-state')).toBe('stopped');
        expect(poller.isRunning()).toBe(false);
        expect(scheduler.pendingCount()).toBe(0);
    });

    it('stops polling and removes page listeners when the user leaves the page', async () => {
        const win = new FakeWindow();
        const { scheduler, fetchMock, poller } = createPollerHarness([
            { order: fullOrder() },
        ], { window: win, document: null });

        poller.start();

        expect(win.listenerCount('pagehide')).toBe(1);
        expect(win.listenerCount('beforeunload')).toBe(1);

        win.dispatch('pagehide');

        expect(poller.isRunning()).toBe(false);
        expect(poller.getState()).toBe('stopped');
        expect(scheduler.pendingCount()).toBe(0);
        expect(win.listenerCount('pagehide')).toBe(0);
        expect(win.listenerCount('beforeunload')).toBe(0);
        expect(fetchMock).not.toHaveBeenCalled();

        win.dispatch('beforeunload');
        expect(poller.isRunning()).toBe(false);
    });

    it('stops when the document fires pagehide or beforeunload', async () => {
        const document = new FakeDocument();
        const page = createPanel();
        document.appendToBody(page.panel);
        const scheduler = createScheduler();

        const poller = createOrderPoller({
            root: document,
            window: null,
            fetch: vi.fn(),
            setTimeout: scheduler.setTimeout,
            clearTimeout: scheduler.clearTimeout,
        });

        poller.start();
        expect(document.listenerCount('pagehide')).toBe(1);
        expect(document.listenerCount('beforeunload')).toBe(1);

        document.dispatch('beforeunload');
        expect(poller.isRunning()).toBe(false);
        expect(scheduler.pendingCount()).toBe(0);
        expect(document.listenerCount('pagehide')).toBe(0);
        expect(document.listenerCount('beforeunload')).toBe(0);
    });

    it('shows an error indicator and retries with bounded backoff without breaking the map', async () => {
        const errors = [];
        const states = [];
        const { page, controller, scheduler, fetchMock, poller } = createPollerHarness([
            { order: fullOrder() },
            new Error('offline'),
            new Error('offline'),
            new Error('offline'),
            new Error('offline'),
            new Error('offline'),
            new Error('offline'),
            { order: fullOrder({ status: 'arrived' }) },
        ], {
            onError: (info) => errors.push(info),
            onStateChange: (state) => states.push(state),
        });

        poller.start();
        await scheduler.runNext();
        expect(controller.markers.has(ORDER_MARKER_DRIVER_ID)).toBe(true);

        const expectedDelays = [2000, 4000, 8000, 16000, 30000, 30000];

        for (const expectedDelay of expectedDelays) {
            await scheduler.runNext();
            expect(page.error.hidden).toBe(false);
            expect(page.error.textContent).toBe(ORDER_NETWORK_ERROR_MESSAGE);
            expect(page.panel.getAttribute('data-order-poll-state')).toBe('retrying');
            expect(scheduler.pendingDelays()).toEqual([expectedDelay]);
            expect(controller.markers.has(ORDER_MARKER_DRIVER_ID)).toBe(true);
            expect(page.status.textContent).toBe('Принят');
        }

        expect(errors).toHaveLength(6);
        expect(errors[5].attempt).toBe(6);
        expect(states).toContain('retrying');

        await scheduler.runNext();

        expect(page.error.hidden).toBe(true);
        expect(page.error.textContent).toBe('');
        expect(page.status.textContent).toBe('Водитель прибыл');
        expect(page.panel.getAttribute('data-order-poll-state')).toBe('active');
        expect(scheduler.pendingDelays()).toEqual([ORDER_POLL_INTERVAL_MS]);
        expect(fetchMock).toHaveBeenCalledTimes(8);

        await scheduler.runNext();
        expect(scheduler.pendingDelays()).toEqual([2000]);
    });

    it('treats HTTP errors and malformed payloads as retryable errors', async () => {
        const { page, scheduler, poller } = createPollerHarness([
            jsonResponse(500, { message: 'Server error' }),
            { unexpected: true },
            { order: 'invalid' },
            { order: fullOrder() },
        ]);

        poller.start();

        for (const expectedDelay of [2000, 4000, 8000]) {
            await scheduler.runNext();
            expect(page.error.hidden).toBe(false);
            expect(page.error.textContent).toBe(ORDER_LOAD_ERROR_MESSAGE);
            expect(scheduler.pendingDelays()).toEqual([expectedDelay]);
        }

        await scheduler.runNext();
        expect(page.error.hidden).toBe(true);
        expect(page.status.textContent).toBe('Принят');
        expect(scheduler.pendingDelays()).toEqual([ORDER_POLL_INTERVAL_MS]);
    });

    it('supports defensive stopping for terminal statuses returned in the order field', async () => {
        const { page, scheduler, poller } = createPollerHarness([
            { order: fullOrder({ status: 'completed' }) },
        ]);

        poller.start();
        await scheduler.runNext();

        expect(page.status.textContent).toBe('Завершён');
        expect(poller.isRunning()).toBe(false);
        expect(poller.getState()).toBe('stopped');
        expect(scheduler.pendingCount()).toBe(0);
    });

    it('ignores in-flight responses that arrive after stop and supports pollNow/refresh', async () => {
        let resolveFetch;
        const page = createPanel();
        const controller = new FakeMapController();
        const scheduler = createScheduler();
        const fetchMock = vi.fn().mockImplementation(() => new Promise((resolve) => {
            resolveFetch = resolve;
        }));

        const poller = createOrderPoller({
            root: page.panel,
            fetch: fetchMock,
            setTimeout: scheduler.setTimeout,
            clearTimeout: scheduler.clearTimeout,
            onStop: vi.fn(),
        });

        expect(poller.refresh()).toBeNull();
        await expect(poller.pollNow()).resolves.toBeNull();

        poller.start();
        const [firstTimerId, firstTimer] = scheduler.timers.entries().next().value;
        scheduler.timers.delete(firstTimerId);
        firstTimer.callback();
        await Promise.resolve();
        expect(fetchMock).toHaveBeenCalledTimes(1);

        const firstRun = poller.pollNow();
        expect(fetchMock).toHaveBeenCalledTimes(2);
        poller.stop();
        resolveFetch({ ok: true, status: 200, json: async () => ({ order: fullOrder() }) });
        await firstRun;

        expect(page.status.textContent).toBe('');
        expect(poller.getLastOrder()).toBeNull();
        expect(poller.getSettings().endpoint).toBe(ACTIVE_ORDER_ENDPOINT);
        expect(poller.getSettings().interval).toBe(ORDER_POLL_INTERVAL_MS);
        expect(scheduler.pendingCount()).toBe(0);

        const refreshPoller = createPollerHarness([{ order: fullOrder() }]);
        refreshPoller.scheduler.timers.clear();
        refreshPoller.page.map.__taxiMapController = null;

        refreshPoller.poller.start();
        await refreshPoller.scheduler.runNext();
        expect(refreshPoller.controller.markers.has(ORDER_MARKER_DRIVER_ID)).toBe(false);

        refreshPoller.page.map.__taxiMapController = refreshPoller.controller;
        const refreshed = refreshPoller.poller.refresh();
        expect(refreshed.order.status).toBe('accepted');
        expect(refreshed.markers).toBe(true);
        expect(refreshPoller.controller.markers.has(ORDER_MARKER_DRIVER_ID)).toBe(true);
    });

    it('supports explicit map controllers, onPageLeave through custom windows, and idempotent starts/stops', async () => {
        const page = createPanel();
        const controller = new FakeMapController();
        const scheduler = createScheduler();
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { order: fullOrder() }));
        const stops = [];
        const poller = createOrderPoller({
            root: page.panel,
            fetch: fetchMock,
            mapController: controller,
            window: null,
            document: null,
            setTimeout: scheduler.setTimeout,
            clearTimeout: scheduler.clearTimeout,
            onStop: (info) => stops.push(info),
        });

        expect(poller.start()).toBe(poller);
        expect(poller.start()).toBe(poller);
        expect(scheduler.pendingCount()).toBe(1);

        await scheduler.runNext();
        expect(controller.markers.has(ORDER_MARKER_DRIVER_ID)).toBe(true);

        poller.stop({ reason: 'manual' });
        poller.stop({ reason: 'manual-again' });
        expect(stops).toHaveLength(1);
        expect(stops[0].reason).toBe('manual');

        poller.stop({ finalState: 'empty' });
        expect(poller.getState()).toBe('empty');
    });
});

describe('order polling initialization', () => {
    it('initializes a single poller per panel and starts it with the endpoint from the panel', async () => {
        const document = new FakeDocument();
        const page = createPanel();
        page.panel.setAttribute('data-order-endpoint', '/api/custom-active');
        document.appendToBody(page.panel);
        const scheduler = createScheduler();
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { order: fullOrder() }));

        const poller = initOrderPolling(document, {
            fetch: fetchMock,
            window: null,
            setTimeout: scheduler.setTimeout,
            clearTimeout: scheduler.clearTimeout,
        });

        expect(poller).not.toBeNull();
        expect(initOrderPolling(document)).toBe(poller);
        expect(scheduler.pendingDelays()).toEqual([ORDER_POLL_FIRST_DELAY_MS]);

        await scheduler.runNext();

        expect(fetchMock).toHaveBeenCalledWith('/api/custom-active', expect.any(Object));
        expect(page.status.textContent).toBe('Принят');
        expect(poller.getSettings().endpoint).toBe('/api/custom-active');
        poller.stop();
    });

    it('redirects the driver home when polling returns an active order', async () => {
        const document = new FakeDocument();
        const driverHome = new FakeElement('div', { attributes: { 'data-driver-home': '' } });
        const page = createPanel();
        const scheduler = createScheduler();
        const location = { assign: vi.fn() };
        const updates = [];
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { order: fullOrder() }));

        driverHome.appendChild(page.panel);
        document.appendToBody(driverHome);

        const poller = initOrderPolling(document, {
            location,
            fetch: fetchMock,
            window: null,
            setTimeout: scheduler.setTimeout,
            clearTimeout: scheduler.clearTimeout,
            onUpdate: (order) => updates.push(order),
        });

        expect(poller).not.toBeNull();
        await scheduler.runNext();

        expect(location.assign).toHaveBeenCalledWith('/driver/orders/active');
        expect(updates).toHaveLength(1);
        expect(page.status.textContent).toBe('Принят');
        poller.stop();
    });

    it('redirects the client home when polling returns an active order', async () => {
        const document = new FakeDocument();
        const clientHome = new FakeElement('div', { attributes: { 'data-client-home': '' } });
        const page = createPanel();
        const scheduler = createScheduler();
        const location = { assign: vi.fn() };
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { order: fullOrder() }));

        clientHome.appendChild(page.panel);
        document.appendToBody(clientHome);

        const poller = initOrderPolling(document, {
            location,
            fetch: fetchMock,
            window: null,
            setTimeout: scheduler.setTimeout,
            clearTimeout: scheduler.clearTimeout,
        });

        expect(poller).not.toBeNull();
        await scheduler.runNext();

        expect(location.assign).toHaveBeenCalledWith('/client/orders/active');
        expect(page.status.textContent).toBe('Принят');
        poller.stop();
    });

    it('supports a panel passed directly and skips documents without a polling panel', () => {
        const page = createPanel();
        const scheduler = createScheduler();
        const poller = initOrderPolling(page.panel, {
            fetch: vi.fn(),
            window: null,
            setTimeout: scheduler.setTimeout,
            clearTimeout: scheduler.clearTimeout,
        });

        expect(poller).not.toBeNull();
        expect(poller.isRunning()).toBe(true);
        poller.stop();

        expect(initOrderPolling(new FakeDocument())).toBeNull();
        expect(initOrderPolling(null)).toBeNull();

        const noMatchRoot = {
            getAttribute: () => null,
            querySelector: () => null,
        };
        expect(initOrderPolling(noMatchRoot)).toBeNull();
    });

    it('starts polling directly with startOrderPolling', async () => {
        const page = createPanel();
        const scheduler = createScheduler();
        const controller = new FakeMapController();
        page.map.__taxiMapController = controller;
        const poller = startOrderPolling({
            panel: page.panel,
            root: page.panel,
            fetch: vi.fn().mockResolvedValue(jsonResponse(200, { order: fullOrder() })),
            window: null,
            document: null,
            setTimeout: scheduler.setTimeout,
            clearTimeout: scheduler.clearTimeout,
        });

        expect(poller.isRunning()).toBe(true);
        await scheduler.runNext();
        expect(controller.markers.has(ORDER_MARKER_DRIVER_ID)).toBe(true);
        poller.stop();
    });

    it('resolves a map controller lazily through getMapController', async () => {
        const page = createPanel();
        const controller = new FakeMapController();
        const scheduler = createScheduler();
        const getMapController = vi.fn(() => controller);
        const poller = createOrderPoller({
            root: page.panel,
            fetch: vi.fn().mockResolvedValue(jsonResponse(200, { order: fullOrder() })),
            getMapController,
            window: null,
            document: null,
            setTimeout: scheduler.setTimeout,
            clearTimeout: scheduler.clearTimeout,
        });

        poller.start();
        await scheduler.runNext();

        expect(getMapController).toHaveBeenCalled();
        expect(controller.markers.has(ORDER_MARKER_DRIVER_ID)).toBe(true);
        poller.stop();
    });
});

describe('driver active order page polling', () => {
    function createActiveHarness(responses, options = {}) {
        const document = new FakeDocument();
        const page = createPanel({ separateMap: true });
        const controller = new FakeMapController();
        page.map.__taxiMapController = controller;
        const activePage = new FakeElement('div', {
            attributes: {
                'data-driver-active-order-page': '',
                'data-driver-home-url': '/driver',
                'data-order-poll': '',
                'data-order-poll-state': 'idle',
            },
        });
        activePage.appendChild(page.map);
        activePage.appendChild(page.panel);
        document.appendToBody(activePage);
        const scheduler = createScheduler();
        const fetchMock = vi.fn();

        responses.forEach((response) => {
            if (response instanceof Error) {
                fetchMock.mockRejectedValueOnce(response);
            } else if (response && response.ok !== undefined) {
                fetchMock.mockResolvedValueOnce(response);
            } else {
                fetchMock.mockResolvedValueOnce(jsonResponse(200, response));
            }
        });

        const location = { assign: vi.fn() };
        const poller = initOrderPolling(document, {
            location,
            fetch: fetchMock,
            window: null,
            document,
            setTimeout: scheduler.setTimeout,
            clearTimeout: scheduler.clearTimeout,
            ...options,
        });

        return { document, page, controller, activePage, scheduler, fetchMock, location, poller };
    }

    it('updates status, addresses and the client marker while the driver stays on the page', async () => {
        const { page, controller, scheduler, location, poller } = createActiveHarness([
            {
                order: fullOrder({
                    status: 'accepted',
                    pickup_address: 'Pickup A',
                    destination_address: 'Destination A',
                    client_location: { latitude: 55.7, longitude: 37.6 },
                }),
            },
            {
                order: fullOrder({
                    status: 'arrived',
                    pickup_address: 'Pickup B',
                    destination_address: 'Destination B',
                    client_location: { latitude: 55.71, longitude: 37.61 },
                }),
            },
        ]);

        await scheduler.runNext();

        expect(page.status.textContent).toBe('Принят');
        expect(page.pickup.textContent).toBe('Pickup A');
        expect(page.destination.textContent).toBe('Destination A');
        expect(controller.markers.get(ORDER_MARKER_CLIENT_ID).coords).toEqual([55.7, 37.6]);
        expect(location.assign).not.toHaveBeenCalled();
        expect(poller.isRunning()).toBe(true);

        await scheduler.runNext();

        expect(page.status.textContent).toBe('Водитель прибыл');
        expect(page.pickup.textContent).toBe('Pickup B');
        expect(page.destination.textContent).toBe('Destination B');
        expect(controller.markers.get(ORDER_MARKER_CLIENT_ID).coords).toEqual([55.71, 37.61]);
        expect(location.assign).not.toHaveBeenCalled();
        expect(poller.isRunning()).toBe(true);

        poller.stop();
    });

    it('emits taxi:order:updated on the document so dependent controllers stay in sync', async () => {
        const { document, scheduler, poller } = createActiveHarness([
            { order: fullOrder({ status: 'accepted' }) },
            { order: fullOrder({ status: 'in_progress' }) },
        ]);
        const updates = [];
        document.addEventListener('taxi:order:updated', (event) => {
            updates.push(event.detail);
        });

        await scheduler.runNext();
        await scheduler.runNext();

        expect(updates).toHaveLength(2);
        expect(updates[0].status).toBe('accepted');
        expect(updates[1].status).toBe('in_progress');

        poller.stop();
    });

    it('stops polling, clears markers and redirects home when the server returns {"order": null}', async () => {
        const stops = [];
        const updates = [];
        const { page, controller, activePage, scheduler, fetchMock, location, poller } = createActiveHarness([
            { order: fullOrder({ client_location: { latitude: 55.7, longitude: 37.6 } }) },
            { order: null },
        ], {
            onUpdate: (order) => updates.push(order),
            onStop: (info) => stops.push(info),
        });

        await scheduler.runNext();
        expect(controller.markers.size).toBeGreaterThan(0);
        expect(location.assign).not.toHaveBeenCalled();

        await scheduler.runNext();

        expect(updates).toHaveLength(2);
        expect(updates[1]).toBeNull();
        expect(controller.markers.size).toBe(0);
        expect(page.status.textContent).toBe('');
        expect(page.pickup.textContent).toBe('');
        expect(page.destination.textContent).toBe('');
        expect(page.details.hidden).toBe(true);
        expect(page.empty.hidden).toBe(false);
        expect(poller.isRunning()).toBe(false);
        expect(poller.getState()).toBe('empty');
        expect(activePage.getAttribute('data-order-poll-state')).toBe('empty');
        expect(scheduler.pendingCount()).toBe(0);
        expect(stops).toHaveLength(1);
        expect(stops[0].reason).toBe('empty');
        expect(location.assign).toHaveBeenCalledTimes(1);
        expect(location.assign).toHaveBeenCalledWith('/driver');
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(await scheduler.runNext()).toBeNull();
    });

    it('clears existing markers, stops polling and redirects home when there is no active order', async () => {
        const { page, controller, scheduler, fetchMock, location, poller } = createActiveHarness([
            { order: null },
        ]);
        controller.markers.set(ORDER_MARKER_CLIENT_ID, { id: ORDER_MARKER_CLIENT_ID });
        controller.markers.set(ORDER_MARKER_DRIVER_ID, { id: ORDER_MARKER_DRIVER_ID });

        await scheduler.runNext();

        expect(controller.markers.size).toBe(0);
        expect(poller.isRunning()).toBe(false);
        expect(poller.getState()).toBe('empty');
        expect(scheduler.pendingCount()).toBe(0);
        expect(page.empty.hidden).toBe(false);
        expect(location.assign).toHaveBeenCalledWith('/driver');
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it.each([401, 403])('stops polling on HTTP %i without redirecting or breaking the map', async (status) => {
        const { page, controller, activePage, scheduler, fetchMock, location, poller } = createActiveHarness([
            jsonResponse(status, { message: 'Forbidden' }),
        ]);
        controller.markers.set('existing', { id: 'existing' });

        await scheduler.runNext();

        expect(poller.isRunning()).toBe(false);
        expect(poller.getState()).toBe('stopped');
        expect(activePage.getAttribute('data-order-poll-state')).toBe('stopped');
        expect(page.error.hidden).toBe(true);
        expect(scheduler.pendingCount()).toBe(0);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(location.assign).not.toHaveBeenCalled();
        expect(controller.markers.size).toBe(1);
        expect(await scheduler.runNext()).toBeNull();
    });

    it('keeps the map and markers working and retries when polling fails', async () => {
        const { page, controller, scheduler, location, poller } = createActiveHarness([
            { order: fullOrder({ client_location: { latitude: 55.7, longitude: 37.6 } }) },
            new Error('offline'),
            { order: fullOrder({ status: 'in_progress', client_location: { latitude: 55.72, longitude: 37.62 } }) },
        ]);

        await scheduler.runNext();
        expect(controller.markers.get(ORDER_MARKER_CLIENT_ID).coords).toEqual([55.7, 37.6]);

        await scheduler.runNext();

        expect(page.error.hidden).toBe(false);
        expect(page.error.textContent).toBe(ORDER_NETWORK_ERROR_MESSAGE);
        expect(poller.isRunning()).toBe(true);
        expect(poller.getState()).toBe('retrying');
        expect(controller.markers.get(ORDER_MARKER_CLIENT_ID).coords).toEqual([55.7, 37.6]);
        expect(location.assign).not.toHaveBeenCalled();
        expect(scheduler.pendingDelays()).toEqual([2000]);

        await scheduler.runNext();

        expect(page.error.hidden).toBe(true);
        expect(page.status.textContent).toBe('Поездка идёт');
        expect(controller.markers.get(ORDER_MARKER_CLIENT_ID).coords).toEqual([55.72, 37.62]);
        expect(poller.isRunning()).toBe(true);
        expect(location.assign).not.toHaveBeenCalled();

        poller.stop();
    });
});

describe('client active order page polling', () => {
    function createClientActiveHarness(responses, options = {}) {
        const document = new FakeDocument();
        const page = createPanel({ separateMap: true });
        const controller = new FakeMapController();
        page.map.__taxiMapController = controller;
        const activePage = new FakeElement('div', {
            attributes: {
                'data-client-active-order-page': '',
                'data-client-home-url': '/client',
                'data-order-poll': '',
                'data-order-poll-state': 'idle',
            },
        });
        activePage.appendChild(page.map);
        activePage.appendChild(page.panel);
        document.appendToBody(activePage);
        const scheduler = createScheduler();
        const fetchMock = vi.fn();

        responses.forEach((response) => {
            if (response instanceof Error) {
                fetchMock.mockRejectedValueOnce(response);
            } else if (response && response.ok !== undefined) {
                fetchMock.mockResolvedValueOnce(response);
            } else {
                fetchMock.mockResolvedValueOnce(jsonResponse(200, response));
            }
        });

        const location = { assign: vi.fn() };
        const poller = initOrderPolling(document, {
            location,
            fetch: fetchMock,
            window: null,
            document,
            setTimeout: scheduler.setTimeout,
            clearTimeout: scheduler.clearTimeout,
            ...options,
        });

        return { document, page, controller, activePage, scheduler, fetchMock, location, poller };
    }

    it('updates status, driver, vehicle and the driver marker while the client stays on the page', async () => {
        const { page, controller, scheduler, location, poller } = createClientActiveHarness([
            {
                order: fullOrder({
                    status: 'new',
                    driver: null,
                    vehicle: null,
                    driver_location: null,
                }),
            },
            {
                order: fullOrder({
                    status: 'accepted',
                    driver: { id: 3, name: 'Ivan Driver' },
                    vehicle: { car_model: 'Lada Vesta', car_color: 'White', car_number: 'A123BC' },
                    driver_location: { latitude: 55.76, longitude: 37.62 },
                }),
            },
            {
                order: fullOrder({
                    status: 'arrived',
                    driver_location: { latitude: 55.761, longitude: 37.621 },
                }),
            },
        ]);

        await scheduler.runNext();

        expect(page.status.textContent).toBe('Новый');
        expect(page.driver.hidden).toBe(true);
        expect(page.vehicle.hidden).toBe(true);
        expect(controller.markers.has(ORDER_MARKER_DRIVER_ID)).toBe(false);
        expect(location.assign).not.toHaveBeenCalled();
        expect(poller.isRunning()).toBe(true);

        await scheduler.runNext();

        expect(page.status.textContent).toBe('Принят');
        expect(page.driver.hidden).toBe(false);
        expect(page.driverName.textContent).toBe('Ivan Driver');
        expect(page.vehicle.hidden).toBe(false);
        expect(page.vehicleModel.textContent).toBe('Lada Vesta');
        expect(page.vehicleColor.textContent).toBe('White');
        expect(page.vehicleNumber.textContent).toBe('A123BC');
        expect(controller.markers.get(ORDER_MARKER_DRIVER_ID).coords).toEqual([55.76, 37.62]);
        expect(controller.markers.get(ORDER_MARKER_DRIVER_ID).properties.balloonContent)
            .toContain('Ivan Driver');
        expect(location.assign).not.toHaveBeenCalled();
        expect(poller.isRunning()).toBe(true);

        await scheduler.runNext();

        expect(page.status.textContent).toBe('Водитель прибыл');
        expect(controller.markers.get(ORDER_MARKER_DRIVER_ID).coords).toEqual([55.761, 37.621]);
        expect(location.assign).not.toHaveBeenCalled();
        expect(poller.isRunning()).toBe(true);

        poller.stop();
    });

    it.each(['cancelled', 'completed'])(
        'stops polling, clears the driver marker and order data, and redirects to /client when %s orders return {"order": null}',
        async () => {
            const stops = [];
            const updates = [];
            const { page, controller, activePage, scheduler, fetchMock, location, poller } =
                createClientActiveHarness([
                    { order: fullOrder({ status: 'accepted', driver_location: { latitude: 55.76, longitude: 37.62 } }) },
                    { order: null },
                ], {
                    onUpdate: (order) => updates.push(order),
                    onStop: (info) => stops.push(info),
                });

            await scheduler.runNext();
            expect(controller.markers.size).toBe(1);
            expect(page.status.textContent).toBe('Принят');
            expect(location.assign).not.toHaveBeenCalled();

            await scheduler.runNext();

            expect(updates).toHaveLength(2);
            expect(updates[1]).toBeNull();
            expect(controller.markers.size).toBe(0);
            expect(page.status.textContent).toBe('');
            expect(page.driver.hidden).toBe(true);
            expect(page.driverName.textContent).toBe('');
            expect(page.vehicle.hidden).toBe(true);
            expect(page.vehicleSummary.textContent).toBe('');
            expect(page.pickup.textContent).toBe('');
            expect(page.destination.textContent).toBe('');
            expect(page.details.hidden).toBe(true);
            expect(page.empty.hidden).toBe(false);
            expect(poller.isRunning()).toBe(false);
            expect(poller.getState()).toBe('empty');
            expect(activePage.getAttribute('data-order-poll-state')).toBe('empty');
            expect(scheduler.pendingCount()).toBe(0);
            expect(stops).toHaveLength(1);
            expect(stops[0].reason).toBe('empty');
            expect(location.assign).toHaveBeenCalledTimes(1);
            expect(location.assign).toHaveBeenCalledWith('/client');
            expect(fetchMock).toHaveBeenCalledTimes(2);
            expect(await scheduler.runNext()).toBeNull();
        },
    );

    it('clears existing markers, stops polling and redirects home when there is no active order', async () => {
        const { page, controller, scheduler, fetchMock, location, poller } = createClientActiveHarness([
            { order: null },
        ]);
        controller.markers.set(ORDER_MARKER_CLIENT_ID, { id: ORDER_MARKER_CLIENT_ID });
        controller.markers.set(ORDER_MARKER_DRIVER_ID, { id: ORDER_MARKER_DRIVER_ID });

        await scheduler.runNext();

        expect(controller.markers.size).toBe(0);
        expect(poller.isRunning()).toBe(false);
        expect(poller.getState()).toBe('empty');
        expect(scheduler.pendingCount()).toBe(0);
        expect(page.empty.hidden).toBe(false);
        expect(location.assign).toHaveBeenCalledWith('/client');
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it.each([401, 403])('stops polling on HTTP %i without redirecting or clearing the map', async (status) => {
        const { page, controller, activePage, scheduler, fetchMock, location, poller } =
            createClientActiveHarness([
                jsonResponse(status, { message: 'Forbidden' }),
            ]);
        controller.markers.set('existing', { id: 'existing' });

        await scheduler.runNext();

        expect(poller.isRunning()).toBe(false);
        expect(poller.getState()).toBe('stopped');
        expect(activePage.getAttribute('data-order-poll-state')).toBe('stopped');
        expect(page.error.hidden).toBe(true);
        expect(scheduler.pendingCount()).toBe(0);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(location.assign).not.toHaveBeenCalled();
        expect(controller.markers.size).toBe(1);
        expect(await scheduler.runNext()).toBeNull();
    });

    it('keeps the map and driver marker working and retries when polling fails', async () => {
        const { page, controller, scheduler, location, poller } = createClientActiveHarness([
            { order: fullOrder({ driver_location: { latitude: 55.76, longitude: 37.62 } }) },
            new Error('offline'),
            { order: fullOrder({ status: 'in_progress', driver_location: { latitude: 55.77, longitude: 37.63 } }) },
        ]);

        await scheduler.runNext();
        expect(controller.markers.get(ORDER_MARKER_DRIVER_ID).coords).toEqual([55.76, 37.62]);

        await scheduler.runNext();

        expect(page.error.hidden).toBe(false);
        expect(page.error.textContent).toBe(ORDER_NETWORK_ERROR_MESSAGE);
        expect(poller.isRunning()).toBe(true);
        expect(poller.getState()).toBe('retrying');
        expect(controller.markers.get(ORDER_MARKER_DRIVER_ID).coords).toEqual([55.76, 37.62]);
        expect(location.assign).not.toHaveBeenCalled();
        expect(scheduler.pendingDelays()).toEqual([2000]);

        await scheduler.runNext();

        expect(page.error.hidden).toBe(true);
        expect(page.status.textContent).toBe('Поездка идёт');
        expect(controller.markers.get(ORDER_MARKER_DRIVER_ID).coords).toEqual([55.77, 37.63]);
        expect(poller.isRunning()).toBe(true);
        expect(location.assign).not.toHaveBeenCalled();

        poller.stop();
    });
});
