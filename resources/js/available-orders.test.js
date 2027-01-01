import { describe, expect, it, vi } from 'vitest';
import {
    AVAILABLE_ORDERS_ENDPOINT,
    AVAILABLE_ORDERS_FORBIDDEN_MESSAGE,
    AVAILABLE_ORDERS_LOAD_ERROR_MESSAGE,
    AVAILABLE_ORDERS_NETWORK_ERROR_MESSAGE,
    AVAILABLE_ORDERS_POLL_BACKOFF_BASE_MS,
    AVAILABLE_ORDERS_POLL_FIRST_DELAY_MS,
    AVAILABLE_ORDERS_POLL_INTERVAL_MS,
    AVAILABLE_ORDERS_POLL_MAX_BACKOFF_MS,
    AVAILABLE_ORDERS_POLL_MAX_FIRST_DELAY_MS,
    AVAILABLE_ORDERS_POLL_MAX_INTERVAL_MS,
    AVAILABLE_ORDERS_POLL_MIN_INTERVAL_MS,
    AVAILABLE_ORDER_MARKER_PREFIX,
    applyAvailableOrderMarkers,
    clearAvailableOrderMarkers,
    clearAvailableOrders,
    computeAvailableOrdersBackoffDelay,
    createAvailableOrdersPoller,
    fetchAvailableOrders,
    initAvailableOrdersPolling,
    normalizeAvailableOrders,
    renderAvailableOrders,
    resolveAvailableOrdersPollingDelays,
    setAvailableOrdersState,
    showAvailableOrdersError,
    startAvailableOrdersPolling,
} from './available-orders.js';
import {
    DRIVER_ACTIVE_ORDER_EVENT,
    DRIVER_ONLINE_CHANGE_EVENT,
    DRIVER_ORDER_ACCEPTED_EVENT,
    DRIVER_ORDER_ACCEPT_FAILED_EVENT,
    dispatchDriverEvent,
} from './driver-events.js';
import { applyOnlineState } from './driver-online.js';
import { ORDER_ACCEPT_MESSAGES, submitOrderAcceptForm } from './order-accept.js';
import { createOrderPoller } from './order-polling.js';

function splitSelector(selector) {
    return selector.split(',').map((part) => part.trim()).filter(Boolean);
}

function matchesSimple(element, selector) {
    if (selector.includes(' ')) {
        const parts = selector.split(/\s+/);
        const last = parts[parts.length - 1];

        if (!matchesSimple(element, last)) {
            return false;
        }

        let parent = element.parent;

        for (let index = parts.length - 2; index >= 0; index -= 1) {
            let matched = false;

            while (parent) {
                if (matchesSimple(parent, parts[index])) {
                    matched = true;
                    parent = parent.parent;
                    break;
                }
                parent = parent.parent;
            }

            if (!matched) {
                return false;
            }
        }

        return true;
    }

    const attributeMatch = selector.match(/^\[([^\]]+)\]$/);

    if (attributeMatch) {
        return element.getAttribute(attributeMatch[1]) !== null;
    }

    return element.tagName.toLowerCase() === selector.toLowerCase();
}

function matchesSelector(element, selector) {
    return splitSelector(selector).some((part) => matchesSimple(element, part));
}

class FakeElement {
    constructor(tagName = 'div', options = {}) {
        this.tagName = tagName.toUpperCase();
        this.attributes = new Map(Object.entries(options.attributes || {}));
        this.children = [];
        this.parent = null;
        this.hidden = Boolean(options.hidden);
        this.textContent = options.textContent || '';
        this.listeners = new Map();
        this.ownerDocument = options.ownerDocument || null;
    }

    get firstChild() {
        return this.children[0] || null;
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
        child.parent = this;
        child.ownerDocument = this.ownerDocument || (this.tagName === 'DOCUMENT' ? this : null);
        this.children.push(child);
        return child;
    }

    removeChild(child) {
        const index = this.children.indexOf(child);

        if (index >= 0) {
            this.children.splice(index, 1);
            child.parent = null;
        }

        return child;
    }

    replaceChildren(...nodes) {
        this.children.forEach((child) => {
            child.parent = null;
        });
        this.children = [];
        nodes.forEach((node) => this.appendChild(node));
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

    dispatchEvent(event) {
        const type = typeof event === 'string' ? event : event.type;
        (this.listeners.get(type) || []).forEach((listener) => listener(event));
        return true;
    }
}

class FakeDocument extends FakeElement {
    constructor() {
        super('document');

        this.ownerDocument = this;
        this.body = new FakeElement('body', { ownerDocument: this });
        this.appendChild(this.body);
    }

    createElement(tagName) {
        return new FakeElement(tagName, { ownerDocument: this });
    }

    appendToBody(element) {
        this.body.appendChild(element);
        return element;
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

        existing.coords = descriptor.coords;
        existing.properties = { ...descriptor.properties };

        return true;
    }

    removeMarker(id) {
        this.calls.push({ method: 'remove', id });

        return this.markers.delete(id);
    }

    getMarkers() {
        return Array.from(this.markers.values());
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

            for (let index = 0; index < 12; index += 1) {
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

function order(id, overrides = {}) {
    return {
        id,
        pickup_address: `Pickup ${id}`,
        pickup_lat: 55.75 + id / 100,
        pickup_lng: 37.61 + id / 100,
        destination_address: `Destination ${id}`,
        destination_lat: 55.8 + id / 100,
        destination_lng: 37.7 + id / 100,
        status: 'new',
        updated_at: '2026-01-02T12:34:56.000000Z',
        ...overrides,
    };
}

function createPage({ online = true, activeOrder = false } = {}) {
    const document = new FakeDocument();
    const meta = new FakeElement('meta', {
        ownerDocument: document,
        attributes: { name: 'csrf-token', content: 'csrf-token' },
    });
    const root = new FakeElement('div', {
        ownerDocument: document,
        attributes: {
            'data-driver-home': '',
            'data-available-orders-url': '/api/orders/available',
        },
    });
    const onlineState = new FakeElement('p', {
        ownerDocument: document,
        attributes: {
            'data-driver-online-state': online ? 'online' : 'offline',
            'data-online-label': 'Online',
            'data-offline-label': 'Offline',
        },
        textContent: online ? 'Online' : 'Offline',
    });
    const mapOuter = new FakeElement('div', {
        ownerDocument: document,
        attributes: { 'data-driver-map': '', 'data-available-orders-map': '' },
    });
    const mapInner = new FakeElement('div', {
        ownerDocument: document,
        attributes: { 'data-taxi-map': '' },
    });
    const controller = new FakeMapController();
    mapInner.__taxiMapController = controller;
    mapOuter.appendChild(mapInner);

    const orderPanel = new FakeElement('div', {
        ownerDocument: document,
        attributes: {
            'data-order-panel': '',
            'data-order-state': activeOrder ? 'active' : 'empty',
            'data-order-id': activeOrder ? '9' : '',
        },
    });
    const panel = new FakeElement('div', {
        ownerDocument: document,
        attributes: {
            'data-available-orders': '',
            'data-available-orders-panel': '',
            'data-available-orders-url': '/api/orders/available',
            'data-available-orders-state': online ? 'idle' : 'offline',
        },
    });
    const indicator = new FakeElement('p', {
        ownerDocument: document,
        attributes: { 'data-available-orders-indicator': '' },
        hidden: true,
    });
    const error = new FakeElement('p', {
        ownerDocument: document,
        attributes: { 'data-available-orders-error': '' },
        hidden: true,
    });
    const acceptError = new FakeElement('p', {
        ownerDocument: document,
        attributes: { 'data-available-orders-accept-error': '' },
        hidden: true,
    });
    const empty = new FakeElement('p', {
        ownerDocument: document,
        attributes: { 'data-available-orders-empty': '' },
        hidden: true,
    });
    const list = new FakeElement('ul', {
        ownerDocument: document,
        attributes: { 'data-available-orders-list': '' },
        hidden: true,
    });
    const orderMapOuter = new FakeElement('div', {
        ownerDocument: document,
    });
    const orderMapInner = new FakeElement('div', {
        ownerDocument: document,
        attributes: { 'data-taxi-map': '', 'data-order-map': '' },
    });
    const orderMapController = new FakeMapController();
    orderMapInner.__taxiMapController = orderMapController;
    orderMapOuter.appendChild(orderMapInner);

    panel.appendChild(indicator);
    panel.appendChild(error);
    panel.appendChild(acceptError);
    panel.appendChild(empty);
    panel.appendChild(list);
    root.appendChild(onlineState);
    root.appendChild(mapOuter);
    root.appendChild(orderPanel);
    root.appendChild(panel);
    root.appendChild(orderMapOuter);
    document.body.appendChild(meta);
    document.body.appendChild(root);

    return {
        document,
        meta,
        root,
        onlineState,
        mapOuter,
        mapInner,
        mapController: controller,
        orderMapOuter,
        orderMapInner,
        orderMapController,
        orderPanel,
        panel,
        indicator,
        error,
        acceptError,
        empty,
        list,
    };
}

function createHarness(responses, options = {}) {
    const page = createPage(options);
    const scheduler = createScheduler();
    const fetchMock = vi.fn();
    const location = { assign: vi.fn() };

    responses.forEach((response) => {
        if (response instanceof Error) {
            fetchMock.mockRejectedValueOnce(response);
        } else if (response && response.ok !== undefined) {
            fetchMock.mockResolvedValueOnce(response);
        } else {
            fetchMock.mockResolvedValueOnce(jsonResponse(200, response));
        }
    });

    const controller = initAvailableOrdersPolling(page.document, {
        fetch: fetchMock,
        location,
        window: null,
        setTimeout: scheduler.setTimeout,
        clearTimeout: scheduler.clearTimeout,
        ...options.initOptions,
    });

    return { ...page, scheduler, fetchMock, location, controller };
}

function renderedOrderIds(list) {
    return list.children.map((child) => child.getAttribute('data-available-order-id'));
}

describe('available orders polling constants and backoff', () => {
    it('exposes bounded polling constants and clamps settings', () => {
        expect(AVAILABLE_ORDERS_ENDPOINT).toBe('/api/orders/available');
        expect(AVAILABLE_ORDERS_POLL_FIRST_DELAY_MS).toBeGreaterThan(0);
        expect(AVAILABLE_ORDERS_POLL_FIRST_DELAY_MS).toBeLessThanOrEqual(AVAILABLE_ORDERS_POLL_MAX_FIRST_DELAY_MS);
        expect(AVAILABLE_ORDERS_POLL_INTERVAL_MS).toBeGreaterThanOrEqual(AVAILABLE_ORDERS_POLL_MIN_INTERVAL_MS);
        expect(AVAILABLE_ORDERS_POLL_INTERVAL_MS).toBeLessThanOrEqual(AVAILABLE_ORDERS_POLL_MAX_INTERVAL_MS);
        expect(AVAILABLE_ORDERS_POLL_MAX_BACKOFF_MS).toBeGreaterThanOrEqual(AVAILABLE_ORDERS_POLL_BACKOFF_BASE_MS);

        expect(resolveAvailableOrdersPollingDelays()).toEqual({
            firstDelay: AVAILABLE_ORDERS_POLL_FIRST_DELAY_MS,
            interval: AVAILABLE_ORDERS_POLL_INTERVAL_MS,
            backoffBase: AVAILABLE_ORDERS_POLL_BACKOFF_BASE_MS,
            maxBackoff: AVAILABLE_ORDERS_POLL_MAX_BACKOFF_MS,
        });
        expect(resolveAvailableOrdersPollingDelays({
            firstDelayMs: 999999,
            intervalMs: 5,
            backoffBaseMs: 999999,
            maxBackoffMs: 999999,
        })).toEqual({
            firstDelay: AVAILABLE_ORDERS_POLL_MAX_FIRST_DELAY_MS,
            interval: AVAILABLE_ORDERS_POLL_MIN_INTERVAL_MS,
            backoffBase: AVAILABLE_ORDERS_POLL_MAX_BACKOFF_MS,
            maxBackoff: AVAILABLE_ORDERS_POLL_MAX_BACKOFF_MS,
        });
        expect(resolveAvailableOrdersPollingDelays({
            firstDelayMs: 'invalid',
            intervalMs: 999999,
            backoffBaseMs: 100,
            maxBackoffMs: 100,
        })).toEqual({
            firstDelay: AVAILABLE_ORDERS_POLL_FIRST_DELAY_MS,
            interval: AVAILABLE_ORDERS_POLL_MAX_INTERVAL_MS,
            backoffBase: AVAILABLE_ORDERS_POLL_MIN_INTERVAL_MS,
            maxBackoff: AVAILABLE_ORDERS_POLL_MAX_INTERVAL_MS,
        });
    });

    it('computes bounded exponential backoff for failures', () => {
        expect(computeAvailableOrdersBackoffDelay(1)).toBe(2000);
        expect(computeAvailableOrdersBackoffDelay(2)).toBe(4000);
        expect(computeAvailableOrdersBackoffDelay(3)).toBe(8000);
        expect(computeAvailableOrdersBackoffDelay(4)).toBe(16000);
        expect(computeAvailableOrdersBackoffDelay(5)).toBe(30000);
        expect(computeAvailableOrdersBackoffDelay(20)).toBe(30000);
        expect(computeAvailableOrdersBackoffDelay('invalid')).toBe(2000);
    });
});

describe('available orders fetch and helpers', () => {
    it('requests AVAIL-01 as JSON and handles custom endpoints and malformed bodies', async () => {
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, [order(1)]));

        const result = await fetchAvailableOrders({ fetch: fetchMock });

        expect(fetchMock).toHaveBeenCalledWith('/api/orders/available', expect.objectContaining({
            method: 'GET',
            headers: { Accept: 'application/json' },
            credentials: 'same-origin',
            signal: expect.any(AbortSignal),
        }));
        expect(result).toEqual({
            ok: true,
            status: 200,
            data: [order(1)],
            networkError: false,
        });

        const custom = await fetchAvailableOrders({
            fetch: vi.fn().mockResolvedValue({ status: 204 }),
            endpoint: '/custom/available',
        });
        expect(custom).toEqual({ ok: true, status: 204, data: null, networkError: false });

        const invalidJson = await fetchAvailableOrders({
            fetch: vi.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: vi.fn().mockRejectedValue(new Error('bad json')),
            }),
        });
        expect(invalidJson.data).toBeNull();
    });

    it('reports network failures and unavailable fetch implementations without throwing', async () => {
        expect(await fetchAvailableOrders({
            fetch: vi.fn().mockRejectedValue(new Error('offline')),
        })).toEqual({ ok: false, status: 0, data: null, networkError: true });

        expect(await fetchAvailableOrders({ fetch: 'not-a-function' })).toEqual({
            ok: false,
            status: 0,
            data: null,
            networkError: true,
        });
    });

    it('normalizes order arrays and rejects malformed payloads', () => {
        expect(normalizeAvailableOrders(null)).toBeNull();
        expect(normalizeAvailableOrders({})).toBeNull();
        expect(normalizeAvailableOrders([])).toEqual([]);
        expect(normalizeAvailableOrders([
            null,
            'bad',
            { id: null },
            { id: '' },
            { id: 1 },
        ])).toEqual([{ id: 1 }]);
    });

    it('adds, updates, and removes markers while preserving list synchronization', () => {
        const controller = new FakeMapController();
        const first = order(1);
        const second = order(2);

        expect(applyAvailableOrderMarkers(controller, [first, second])).toMatchObject({
            added: 2,
            updated: 0,
            removed: 0,
        });
        expect(controller.markers.has(`${AVAILABLE_ORDER_MARKER_PREFIX}1`)).toBe(true);
        expect(controller.markers.get(`${AVAILABLE_ORDER_MARKER_PREFIX}1`).coords).toEqual([55.76, 37.62]);
        expect(controller.markers.get(`${AVAILABLE_ORDER_MARKER_PREFIX}1`).properties.balloonContent)
            .toContain('Pickup 1');

        expect(applyAvailableOrderMarkers(controller, [order(1, {
            pickup_lat: 56.1,
            pickup_lng: 38.1,
        })])).toMatchObject({ added: 0, updated: 1, removed: 1 });
        expect(controller.markers.has(`${AVAILABLE_ORDER_MARKER_PREFIX}2`)).toBe(false);
        expect(controller.markers.get(`${AVAILABLE_ORDER_MARKER_PREFIX}1`).coords).toEqual([56.1, 38.1]);

        expect(applyAvailableOrderMarkers(controller, [order(1, {
            pickup_lat: 500,
            pickup_lng: 37,
        })])).toMatchObject({ added: 0, updated: 0, removed: 1 });
        expect(controller.markers.size).toBe(0);
    });

    it('tolerates missing, add-only, update-only, and failing map controllers', () => {
        const addOnly = {
            addMarker: vi.fn().mockReturnValue('ok'),
            removeMarker: vi.fn().mockReturnValue(true),
        };
        expect(applyAvailableOrderMarkers(addOnly, [order(1)])).toMatchObject({ added: 1 });
        expect(clearAvailableOrderMarkers(addOnly, new Set([`${AVAILABLE_ORDER_MARKER_PREFIX}1`]))).toBe(1);

        const updateOnly = {
            updateMarker: vi.fn().mockReturnValue(true),
            getMarker: vi.fn().mockReturnValue({ id: `${AVAILABLE_ORDER_MARKER_PREFIX}1` }),
        };
        expect(applyAvailableOrderMarkers(updateOnly, [order(1)])).toMatchObject({ updated: 1 });

        const failing = {
            hasMarker: () => false,
            addMarker: () => {
                throw new Error('map failed');
            },
            removeMarker: () => {
                throw new Error('map failed');
            },
            getMarkers: () => {
                throw new Error('map failed');
            },
        };
        expect(applyAvailableOrderMarkers(failing, [order(1)])).toEqual({
            added: 0,
            updated: 0,
            removed: 0,
            ids: [],
        });
        expect(clearAvailableOrderMarkers(failing, new Set([`${AVAILABLE_ORDER_MARKER_PREFIX}1`]))).toBe(0);

        const withStale = {
            markers: new Set([`${AVAILABLE_ORDER_MARKER_PREFIX}9`, 'other-marker']),
            hasMarker(id) {
                return this.markers.has(id);
            },
            getMarkers() {
                return Array.from(this.markers.values()).map((id) => ({ id }));
            },
            removeMarker(id) {
                return this.markers.delete(id);
            },
        };
        expect(applyAvailableOrderMarkers(withStale, [])).toMatchObject({ removed: 1 });
        expect(withStale.markers.has('other-marker')).toBe(true);
        expect(applyAvailableOrderMarkers(null, [order(1)])).toMatchObject({ added: 0 });
    });

    it('renders safe fallback text when DOM creation is unavailable', () => {
        const list = new FakeElement('ul', {
            attributes: { 'data-available-orders-list': '' },
        });
        const panel = new FakeElement('div', {
            attributes: { 'data-available-orders': '' },
        });
        panel.appendChild(list);

        renderAvailableOrders(panel, [order(3)]);
        expect(list.textContent).toContain('Pickup 3');
        expect(list.textContent).toContain('Destination 3');
        expect(list.hidden).toBe(false);

        clearAvailableOrders(panel);
        expect(list.textContent).toBe('');
        expect(list.hidden).toBe(true);
    });

    it('handles missing and broken roots safely', () => {
        expect(() => showAvailableOrdersError(null, 'ignored')).not.toThrow();
        expect(() => setAvailableOrdersState(null, 'active')).not.toThrow();
        expect(() => clearAvailableOrders(null)).not.toThrow();

        const brokenRoot = {
            getAttribute: () => null,
            querySelectorAll() {
                throw new Error('broken');
            },
            querySelector() {
                throw new Error('broken');
            },
        };
        expect(() => renderAvailableOrders(brokenRoot, [])).not.toThrow();
        expect(() => showAvailableOrdersError(brokenRoot, 'ignored')).not.toThrow();
        expect(() => setAvailableOrdersState(brokenRoot, 'idle')).not.toThrow();
    });

    it('dispatches driver events safely across targets', () => {
        const doc = new FakeDocument();
        const listener = vi.fn();
        doc.addEventListener(DRIVER_ONLINE_CHANGE_EVENT, listener);

        expect(dispatchDriverEvent(doc, DRIVER_ONLINE_CHANGE_EVENT, { isOnline: true })).toBe(true);
        expect(listener).toHaveBeenCalledTimes(1);
        expect(dispatchDriverEvent(null, DRIVER_ACTIVE_ORDER_EVENT, {})).toBe(false);
    });
});

describe('available orders driver home auto polling', () => {
    it('automatically polls AVAIL-01 when the driver is online and free, syncing list and markers', async () => {
        const page = createHarness([
            [order(1), order(2)],
            [order(1, { pickup_address: 'Updated pickup' }), order(3)],
        ]);

        expect(page.controller).not.toBeNull();
        expect(page.controller.isRunning()).toBe(true);
        expect(page.controller.getState()).toBe('waiting');
        expect(page.panel.getAttribute('data-available-orders-state')).toBe('waiting');
        expect(page.scheduler.pendingDelays()).toEqual([AVAILABLE_ORDERS_POLL_FIRST_DELAY_MS]);
        expect(page.fetchMock).not.toHaveBeenCalled();

        await page.scheduler.runNext();

        expect(page.fetchMock).toHaveBeenCalledWith('/api/orders/available', expect.objectContaining({
            method: 'GET',
            headers: { Accept: 'application/json' },
            credentials: 'same-origin',
            signal: expect.any(AbortSignal),
        }));
        expect(renderedOrderIds(page.list)).toEqual(['1', '2']);
        expect(page.list.children[0].textContent).toBe('');
        expect(page.list.children[0].children[0].textContent).toBe('Pickup 1');
        expect(page.empty.hidden).toBe(true);
        expect(page.error.hidden).toBe(true);
        expect(page.controller.getState()).toBe('active');
        expect(page.scheduler.pendingDelays()).toEqual([AVAILABLE_ORDERS_POLL_INTERVAL_MS]);
        expect(page.mapController.markers.has('available-order-1')).toBe(true);
        expect(page.orderMapController.markers.size).toBe(0);
        expect(page.controller.getLastOrders()).toHaveLength(2);

        await page.scheduler.runNext();

        expect(page.fetchMock).toHaveBeenCalledTimes(2);
        expect(renderedOrderIds(page.list)).toEqual(['1', '3']);
        expect(page.list.children[0].children[0].textContent).toBe('Updated pickup');
        expect(page.mapController.markers.has('available-order-2')).toBe(false);
        expect(page.mapController.markers.has('available-order-3')).toBe(true);
        expect(page.orderMapController.markers.size).toBe(0);
        expect(page.scheduler.pendingDelays()).toEqual([AVAILABLE_ORDERS_POLL_INTERVAL_MS]);
        page.controller.dispose();
    });

    it('targets the available-orders map instead of the active-order map', async () => {
        const page = createHarness([[order(1)]]);

        await page.scheduler.runNext();

        expect(page.mapController.markers.has('available-order-1')).toBe(true);
        expect(page.orderMapController.markers.size).toBe(0);
        expect(page.orderMapController.calls).toHaveLength(0);

        dispatchDriverEvent(page.document, DRIVER_ONLINE_CHANGE_EVENT, { isOnline: false });

        expect(page.mapController.markers.size).toBe(0);
        expect(page.orderMapController.markers.size).toBe(0);
    });

    it('clears the list and markers when an order is accepted via the accept form', async () => {
        const page = createHarness([[order(1)]]);

        await page.scheduler.runNext();
        expect(renderedOrderIds(page.list)).toEqual(['1']);
        expect(page.mapController.markers.has('available-order-1')).toBe(true);

        const form = new FakeElement('form', {
            ownerDocument: page.document,
            attributes: {
                'data-order-accept-form': '',
                'data-order-id': '1',
                'data-generic-error': 'Could not accept order.',
            },
        });
        const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { id: 1, status: 'accepted' }));
        const location = { assign: vi.fn() };

        const result = await submitOrderAcceptForm(form, {
            root: page.document,
            fetchImpl,
            location,
            redirect: false,
        });

        expect(result.ok).toBe(true);
        expect(fetchImpl).toHaveBeenCalledWith('/api/orders/1/accept', expect.objectContaining({
            method: 'POST',
        }));
        expect(page.controller.isRunning()).toBe(false);
        expect(page.controller.getState()).toBe('stopped');
        expect(page.list.children).toHaveLength(0);
        expect(page.list.hidden).toBe(true);
        expect(page.mapController.markers.size).toBe(0);
        expect(page.scheduler.pendingCount()).toBe(0);
    });

    it('stops when active-order polling receives an active order', async () => {
        const page = createHarness([[order(1)]]);

        await page.scheduler.runNext();
        expect(page.controller.isRunning()).toBe(true);
        expect(page.mapController.markers.has('available-order-1')).toBe(true);

        const orderScheduler = createScheduler();
        const orderPoller = createOrderPoller({
            root: page.document,
            panel: page.orderPanel,
            renderRoot: page.orderPanel,
            fetch: vi.fn().mockResolvedValue(jsonResponse(200, {
                order: {
                    id: 9,
                    status: 'accepted',
                    pickup_address: 'Pickup 9',
                    destination_address: 'Destination 9',
                },
            })),
            window: null,
            document: null,
            setTimeout: orderScheduler.setTimeout,
            clearTimeout: orderScheduler.clearTimeout,
        });

        orderPoller.start();
        await orderScheduler.runNext();

        expect(orderPoller.getLastOrder()?.id).toBe(9);
        expect(page.controller.isRunning()).toBe(false);
        expect(page.list.children).toHaveLength(0);
        expect(page.mapController.markers.size).toBe(0);
        expect(page.scheduler.pendingCount()).toBe(0);
        orderPoller.stop();
    });

    it('does not start polling when offline or when an active order is present', () => {
        const offline = createHarness([], { online: false });
        expect(offline.controller.isRunning()).toBe(false);
        expect(offline.scheduler.pendingCount()).toBe(0);
        expect(offline.panel.getAttribute('data-available-orders-state')).toBe('stopped');

        const active = createHarness([], { activeOrder: true });
        expect(active.controller.isRunning()).toBe(false);
        expect(active.scheduler.pendingCount()).toBe(0);
        expect(active.fetchMock).not.toHaveBeenCalled();
    });

    it('stops and clears list and markers on going offline and resumes when going online', async () => {
        const page = createHarness([
            [order(1)],
            [order(2)],
        ]);

        await page.scheduler.runNext();
        expect(renderedOrderIds(page.list)).toEqual(['1']);
        expect(page.mapController.markers.size).toBe(1);

        applyOnlineState(page.document, false);

        expect(page.controller.isRunning()).toBe(false);
        expect(page.controller.getState()).toBe('stopped');
        expect(page.list.children).toHaveLength(0);
        expect(page.list.hidden).toBe(true);
        expect(page.controller.poller.getLastOrders()).toEqual([]);
        expect(page.mapController.markers.size).toBe(0);
        expect(page.scheduler.pendingCount()).toBe(0);
        expect(page.panel.getAttribute('data-available-orders-state')).toBe('stopped');

        applyOnlineState(page.document, true);

        expect(page.controller.isRunning()).toBe(true);
        await page.scheduler.runNext();
        expect(renderedOrderIds(page.list)).toEqual(['2']);
        expect(page.mapController.markers.size).toBe(1);
        page.controller.dispose();
    });

    it('stops and clears on active order or accepted order events', async () => {
        const page = createHarness([
            [order(1)],
            [order(2)],
        ]);

        await page.scheduler.runNext();
        expect(page.mapController.markers.size).toBe(1);

        dispatchDriverEvent(page.document, DRIVER_ACTIVE_ORDER_EVENT, { order: order(9) });

        expect(page.controller.isRunning()).toBe(false);
        expect(page.list.children).toHaveLength(0);
        expect(page.mapController.markers.size).toBe(0);
        expect(page.scheduler.pendingCount()).toBe(0);

        page.controller.setActiveOrder(false);
        await page.scheduler.runNext();
        expect(renderedOrderIds(page.list)).toEqual(['2']);
        expect(page.mapController.markers.size).toBe(1);

        dispatchDriverEvent(page.document, DRIVER_ORDER_ACCEPTED_EVENT, { orderId: 2 });

        expect(page.controller.isRunning()).toBe(false);
        expect(page.list.children).toHaveLength(0);
        expect(page.mapController.markers.size).toBe(0);
        expect(page.scheduler.pendingCount()).toBe(0);
    });

    it('stops polling and clears everything on page leave', async () => {
        const page = createHarness([[order(1)]]);
        await page.scheduler.runNext();
        expect(page.mapController.markers.size).toBe(1);

        page.document.dispatchEvent({ type: 'pagehide' });

        expect(page.controller.isRunning()).toBe(false);
        expect(page.controller.getState()).toBe('stopped');
        expect(page.list.children).toHaveLength(0);
        expect(page.mapController.markers.size).toBe(0);
        expect(page.scheduler.pendingCount()).toBe(0);
        expect(page.document.listenerCount('pagehide')).toBe(0);
        expect(page.document.listenerCount('beforeunload')).toBe(0);
    });

    it('retries network and server errors with bounded backoff without breaking the map and recovers', async () => {
        const page = createHarness([
            [order(1)],
            new Error('offline'),
            new Error('offline'),
            jsonResponse(500, { message: 'Server error' }),
            { unexpected: true },
            [order(2)],
        ]);
        page.controller.poller.getSettings();
        await page.scheduler.runNext();
        expect(page.mapController.markers.has('available-order-1')).toBe(true);

        await page.scheduler.runNext();
        expect(page.error.hidden).toBe(false);
        expect(page.error.textContent).toBe(AVAILABLE_ORDERS_NETWORK_ERROR_MESSAGE);
        expect(page.controller.getState()).toBe('retrying');
        expect(page.scheduler.pendingDelays()).toEqual([2000]);
        expect(page.mapController.markers.has('available-order-1')).toBe(true);
        expect(renderedOrderIds(page.list)).toEqual(['1']);

        await page.scheduler.runNext();
        expect(page.scheduler.pendingDelays()).toEqual([4000]);
        expect(page.mapController.markers.has('available-order-1')).toBe(true);

        await page.scheduler.runNext();
        expect(page.error.textContent).toBe(AVAILABLE_ORDERS_LOAD_ERROR_MESSAGE);
        expect(page.scheduler.pendingDelays()).toEqual([8000]);

        await page.scheduler.runNext();
        expect(page.error.textContent).toBe(AVAILABLE_ORDERS_LOAD_ERROR_MESSAGE);
        expect(page.scheduler.pendingDelays()).toEqual([16000]);
        expect(page.mapController.markers.has('available-order-1')).toBe(true);

        await page.scheduler.runNext();
        expect(page.error.hidden).toBe(true);
        expect(page.error.textContent).toBe('');
        expect(page.controller.getState()).toBe('active');
        expect(page.list.children).toHaveLength(1);
        expect(renderedOrderIds(page.list)).toEqual(['2']);
        expect(page.mapController.markers.has('available-order-1')).toBe(false);
        expect(page.mapController.markers.has('available-order-2')).toBe(true);
        expect(page.scheduler.pendingDelays()).toEqual([AVAILABLE_ORDERS_POLL_INTERVAL_MS]);
        page.controller.dispose();
    });

    it('redirects to /login on 401, stops polling, and clears list, markers, and local state', async () => {
        const onUnauthorized = vi.fn();
        const page = createHarness([[order(1)], jsonResponse(401, { message: 'Unauthenticated.' })], {
            initOptions: { onUnauthorized },
        });

        await page.scheduler.runNext();
        expect(page.mapController.markers.size).toBe(1);

        await page.scheduler.runNext();

        expect(page.location.assign).toHaveBeenCalledWith('/login');
        expect(onUnauthorized).toHaveBeenCalledTimes(1);
        expect(page.controller.isRunning()).toBe(false);
        expect(page.controller.getState()).toBe('stopped');
        expect(page.list.children).toHaveLength(0);
        expect(page.list.hidden).toBe(true);
        expect(page.controller.poller.getLastOrders()).toEqual([]);
        expect(page.mapController.markers.size).toBe(0);
        expect(page.error.hidden).toBe(true);
        expect(page.scheduler.pendingCount()).toBe(0);
        expect(await page.scheduler.runNext()).toBeNull();
    });

    it('stops polling and shows a no-access message on 403', async () => {
        const onForbidden = vi.fn();
        const page = createHarness([jsonResponse(403, { message: 'Forbidden' })], {
            initOptions: { onForbidden },
        });
        page.panel.setAttribute('data-forbidden-error', 'Available orders are not available for this role.');

        await page.scheduler.runNext();

        expect(onForbidden).toHaveBeenCalledTimes(1);
        expect(page.location.assign).not.toHaveBeenCalled();
        expect(page.controller.isRunning()).toBe(false);
        expect(page.controller.getState()).toBe('stopped');
        expect(page.list.children).toHaveLength(0);
        expect(page.mapController.markers.size).toBe(0);
        expect(page.error.hidden).toBe(false);
        expect(page.error.textContent).toBe('Available orders are not available for this role.');
        expect(page.scheduler.pendingCount()).toBe(0);
    });

    it('shows the default 403 message when the panel has no custom text', async () => {
        const page = createHarness([jsonResponse(403, { message: 'Forbidden' })]);
        page.panel.attributes.delete('data-forbidden-error');

        await page.scheduler.runNext();

        expect(page.error.hidden).toBe(false);
        expect(page.error.textContent).toBe(AVAILABLE_ORDERS_FORBIDDEN_MESSAGE);
        expect(page.controller.isRunning()).toBe(false);
    });

    it('clears markers and list on an empty 200 response and keeps polling', async () => {
        const page = createHarness([
            [order(1)],
            [],
            [order(2)],
        ]);

        await page.scheduler.runNext();
        expect(page.mapController.markers.size).toBe(1);

        await page.scheduler.runNext();

        expect(page.list.children).toHaveLength(0);
        expect(page.list.hidden).toBe(true);
        expect(page.empty.hidden).toBe(false);
        expect(page.mapController.markers.size).toBe(0);
        expect(page.controller.getState()).toBe('empty');
        expect(page.controller.isRunning()).toBe(true);
        expect(page.scheduler.pendingDelays()).toEqual([AVAILABLE_ORDERS_POLL_INTERVAL_MS]);

        await page.scheduler.runNext();
        expect(renderedOrderIds(page.list)).toEqual(['2']);
        expect(page.empty.hidden).toBe(true);
        expect(page.mapController.markers.has('available-order-2')).toBe(true);
        page.controller.dispose();
    });

    it('does not draw markers for an empty first response', async () => {
        const page = createHarness([[]]);

        await page.scheduler.runNext();

        expect(page.list.children).toHaveLength(0);
        expect(page.empty.hidden).toBe(false);
        expect(page.mapController.markers.size).toBe(0);
        expect(page.controller.isRunning()).toBe(true);
        page.controller.dispose();
    });

    it('supports direct poller controls, refresh after map initialization, and start helper', async () => {
        const page = createPage();
        page.mapInner.__taxiMapController = null;
        const scheduler = createScheduler();
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, [order(1)]));

        const poller = startAvailableOrdersPolling({
            root: page.panel,
            panel: page.panel,
            mapElement: page.mapInner,
            fetch: fetchMock,
            window: null,
            document: null,
            setTimeout: scheduler.setTimeout,
            clearTimeout: scheduler.clearTimeout,
        });

        expect(poller.isRunning()).toBe(true);
        expect(poller.getLastOrder()).toBeNull();
        expect(poller.refresh()).toBeNull();

        await scheduler.runNext();
        expect(page.list.children).toHaveLength(1);
        expect(page.mapController.markers.size).toBe(0);

        page.mapInner.__taxiMapController = page.mapController;
        const refreshed = poller.refresh();
        expect(refreshed.markers).toBe(true);
        expect(refreshed.orders).toHaveLength(1);
        expect(page.mapController.markers.has('available-order-1')).toBe(true);

        await poller.pollNow();
        expect(poller.isRunning()).toBe(true);
        poller.stop();
        expect(poller.isRunning()).toBe(false);
        expect(await poller.pollNow()).toBeNull();
        expect(page.mapController.markers.size).toBe(0);
    });

    it('initializes only once per panel and tolerates documents without a panel', () => {
        const page = createHarness([]);
        expect(initAvailableOrdersPolling(page.document)).toBe(page.controller);
        expect(page.panel.__availableOrdersPoller).toBe(page.controller);
        expect(initAvailableOrdersPolling(new FakeDocument())).toBeNull();
        expect(initAvailableOrdersPolling(null)).toBeNull();
        page.controller.dispose();
    });

    it('handles save-state events, custom online callbacks, active order DOM state, and disposed listeners', async () => {
        const page = createHarness([[order(1)]], {
            initOptions: {
                isOnline: () => true,
                hasActiveOrder: () => false,
            },
        });
        const onlineChange = vi.fn();

        page.panel.setAttribute('data-available-orders-label', 'ignored');
        page.document.addEventListener(DRIVER_ONLINE_CHANGE_EVENT, onlineChange);
        page.controller.handleOnlineChange(false);
        expect(page.controller.isRunning()).toBe(false);

        page.controller.handleOnlineChange(true);
        expect(page.controller.isRunning()).toBe(true);
        page.controller.handleActiveOrder();
        expect(page.controller.isRunning()).toBe(false);

        page.controller.start();
        expect(page.controller.isRunning()).toBe(true);
        page.controller.setOnline(false);
        expect(page.controller.isRunning()).toBe(false);
        page.controller.setOnline(true);
        page.controller.setActiveOrder(true);
        expect(page.controller.isRunning()).toBe(false);
        page.controller.setActiveOrder(false);
        expect(page.controller.isRunning()).toBe(true);
        page.controller.clear();
        expect(page.list.children).toHaveLength(0);
        page.controller.dispose();
        expect(page.document.listenerCount(DRIVER_ONLINE_CHANGE_EVENT)).toBe(1);
        expect(page.controller.start()).toBe(page.controller);
        page.controller.dispose();
    });
});

describe('available orders accept action integration', () => {
    it('refreshes AVAIL-01 after a 409 conflict, removes the taken order, and avoids duplicates', async () => {
        const page = createHarness([
            [order(1), order(2)],
            [order(2), order(2)],
        ]);

        await page.scheduler.runNext();
        expect(renderedOrderIds(page.list)).toEqual(['1', '2']);
        expect(page.mapController.markers.size).toBe(2);

        const form = page.list.querySelector('[data-order-accept-form]');
        const location = { assign: vi.fn() };
        const acceptFetch = vi.fn().mockResolvedValue(jsonResponse(409, { message: 'Order is not available for acceptance.' }));

        const result = await submitOrderAcceptForm(form, {
            root: page.document,
            fetchImpl: acceptFetch,
            location,
            redirect: false,
        });

        expect(result.status).toBe(409);
        expect(acceptFetch).toHaveBeenCalledTimes(1);
        expect(page.fetchMock).toHaveBeenCalledTimes(2);
        expect(page.fetchMock).toHaveBeenLastCalledWith('/api/orders/available', expect.objectContaining({
            method: 'GET',
        }));
        expect(renderedOrderIds(page.list)).toEqual(['2']);
        expect(page.list.children).toHaveLength(1);
        expect(page.mapController.markers.has('available-order-1')).toBe(false);
        expect(page.mapController.markers.has('available-order-2')).toBe(true);
        expect(page.acceptError.hidden).toBe(false);
        expect(page.acceptError.textContent).toBe('Order is not available for acceptance.');
        expect(page.controller.isRunning()).toBe(true);
        expect(page.controller.getState()).toBe('active');
        page.controller.dispose();
    });

    it('handles a rejected fallback refresh after a 409 conflict without an unhandled rejection', async () => {
        const page = createHarness([[order(1), order(2)]]);
        await page.scheduler.runNext();

        const form = page.list.querySelector('[data-order-accept-form]');
        const originalControllerPollNow = page.controller.pollNow;
        const pollNowSpy = vi.spyOn(page.controller.poller, 'pollNow')
            .mockRejectedValue(new Error('Refresh failed'));
        const unhandled = vi.fn();
        process.on('unhandledRejection', unhandled);

        try {
            page.controller.pollNow = undefined;

            const result = await submitOrderAcceptForm(form, {
                root: page.document,
                fetchImpl: vi.fn().mockResolvedValue(jsonResponse(409, { message: 'Taken.' })),
                location: { assign: vi.fn() },
                redirect: false,
            });

            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(result.status).toBe(409);
            expect(pollNowSpy).toHaveBeenCalledTimes(1);
            expect(unhandled).not.toHaveBeenCalled();
        } finally {
            process.off('unhandledRejection', unhandled);
            page.controller.pollNow = originalControllerPollNow;
            pollNowSpy.mockRestore();
            page.controller.dispose();
        }
    });

    it('shows clear 403 and 422 messages and refreshes the list without duplicates', async () => {
        for (const [status, expectedMessage] of [
            [403, ORDER_ACCEPT_MESSAGES[403]],
            [422, ORDER_ACCEPT_MESSAGES[422]],
        ]) {
            const page = createHarness([
                [order(1), order(2)],
                [order(1), order(2)],
            ]);

            await page.scheduler.runNext();
            const form = page.list.querySelector('[data-order-accept-form]');

            const result = await submitOrderAcceptForm(form, {
                root: page.document,
                fetchImpl: vi.fn().mockResolvedValue(jsonResponse(status, null)),
                location: { assign: vi.fn() },
                redirect: false,
            });

            expect(result.status).toBe(status);
            expect(page.fetchMock).toHaveBeenCalledTimes(2);
            expect(page.acceptError.hidden).toBe(false);
            expect(page.acceptError.textContent).toBe(expectedMessage);
            expect(renderedOrderIds(page.list)).toEqual(['1', '2']);
            expect(new Set(renderedOrderIds(page.list)).size).toBe(2);
            page.controller.dispose();
        }
    });

    it('clears the list and markers on successful acceptance and redirects to the active order page', async () => {
        const page = createHarness([[order(1)]]);
        await page.scheduler.runNext();
        const form = page.list.querySelector('[data-order-accept-form]');
        const location = { assign: vi.fn() };

        const result = await submitOrderAcceptForm(form, {
            root: page.document,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(200, { id: 1, status: 'accepted' })),
            location,
            redirect: true,
        });

        expect(result.ok).toBe(true);
        expect(location.assign).toHaveBeenCalledWith('/driver/orders/active');
        expect(page.controller.isRunning()).toBe(false);
        expect(page.list.children).toHaveLength(0);
        expect(page.list.hidden).toBe(true);
        expect(page.mapController.markers.size).toBe(0);
        expect(page.scheduler.pendingCount()).toBe(0);
        expect(page.acceptError.hidden).toBe(true);
    });

    it('stops polling and resets local state when accepting returns 401', async () => {
        const page = createHarness([[order(1)]]);
        await page.scheduler.runNext();
        const form = page.list.querySelector('[data-order-accept-form]');
        const location = { assign: vi.fn() };

        const result = await submitOrderAcceptForm(form, {
            root: page.document,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(401, { message: 'Unauthenticated.' })),
            location,
            redirect: false,
        });

        expect(result.status).toBe(401);
        expect(location.assign).toHaveBeenCalledWith('/login');
        expect(page.controller.isRunning()).toBe(false);
        expect(page.controller.getState()).toBe('stopped');
        expect(page.list.children).toHaveLength(0);
        expect(page.list.hidden).toBe(true);
        expect(page.mapController.markers.size).toBe(0);
        expect(page.controller.poller.getLastOrders()).toEqual([]);
        expect(page.scheduler.pendingCount()).toBe(0);
        expect(page.acceptError.hidden).toBe(true);
        expect(page.error.hidden).toBe(true);
    });

    it('renders the accept button with status messages only while online and free', async () => {
        const page = createHarness([
            [order(1)],
            [order(2)],
        ]);

        await page.scheduler.runNext();
        const form = page.list.querySelector('[data-order-accept-form]');
        expect(form).not.toBeNull();
        expect(form.getAttribute('action')).toBe('/api/orders/1/accept');
        expect(form.getAttribute('data-error-409')).toBe(ORDER_ACCEPT_MESSAGES[409]);
        expect(form.getAttribute('data-error-419')).toBe(ORDER_ACCEPT_MESSAGES[419]);
        expect(form.getAttribute('data-error-422')).toBe(ORDER_ACCEPT_MESSAGES[422]);
        expect(form.querySelector('button').textContent).toContain('Принять заказ');

        applyOnlineState(page.document, false);
        expect(page.document.querySelectorAll('[data-order-accept-form]')).toHaveLength(0);
        expect(page.controller.isRunning()).toBe(false);

        applyOnlineState(page.document, true);
        await page.scheduler.runNext();
        expect(page.list.querySelector('[data-order-accept-form]')).not.toBeNull();

        dispatchDriverEvent(page.document, DRIVER_ACTIVE_ORDER_EVENT, { order: order(9) });
        expect(page.document.querySelectorAll('[data-order-accept-form]')).toHaveLength(0);
        expect(page.controller.isRunning()).toBe(false);

        const offline = createHarness([], { online: false });
        expect(offline.document.querySelectorAll('[data-order-accept-form]')).toHaveLength(0);
        const busy = createHarness([], { activeOrder: true });
        expect(busy.document.querySelectorAll('[data-order-accept-form]')).toHaveLength(0);
    });
});
