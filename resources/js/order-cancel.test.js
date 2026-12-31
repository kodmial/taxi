import { describe, expect, it, vi } from 'vitest';
import { initAvailableOrdersPolling } from './available-orders.js';
import { createOrderPoller } from './order-polling.js';
import {
    DRIVER_ACTIVE_ORDER_PAGE_SELECTOR,
    ORDER_CANCEL_DEFAULT_HOME_PATH,
    ORDER_CANCEL_DRIVER_ENDPOINT_PREFIX,
    ORDER_CANCEL_DRIVER_HOME_PATH,
    ORDER_CANCEL_ENDPOINT_PREFIX,
    ORDER_CANCEL_GENERIC_ERROR,
    ORDER_CANCEL_NETWORK_ERROR,
    applyCancelledStatus,
    cancelHeaders,
    cancelOrder,
    cancelOrderHeaders,
    clearDriverActiveOrderState,
    driverOrderCancelUrl,
    initOrderCancelForms,
    isDriverCancelContext,
    orderCancelUrl,
    showCancelError,
    submitOrderCancelForm,
} from './order-cancel.js';

class FakeElement {
    constructor(options = {}) {
        this.tagName = options.tagName || 'form';
        this.attributes = new Map(Object.entries(options.attributes || {}));
        this.hidden = Boolean(options.hidden);
        this.disabled = Boolean(options.disabled);
        this.textContent = '';
        this.action = options.action || '';
        this.parent = null;
        this.children = options.children || [];
        this.listeners = new Map();
        this.ownerDocument = options.ownerDocument || null;
        this.children.forEach((child) => {
            child.parent = this;
        });
    }

    getAttribute(name) {
        return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
    }

    matches(selector) {
        return matchesSelector(this, selector);
    }

    closest(selector) {
        let node = this;

        while (node) {
            if (matchesSelector(node, selector)) {
                return node;
            }

            node = node.parent;
        }

        return null;
    }

    addEventListener(type, listener) {
        const listeners = this.listeners.get(type) || [];
        listeners.push(listener);
        this.listeners.set(type, listeners);
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }

    querySelectorAll(selector) {
        const found = [];

        const visit = (node) => {
            (node.children || []).forEach((child) => {
                if (matchesSelector(child, selector)) {
                    found.push(child);
                }

                visit(child);
            });
        };

        if (matchesSelector(this, selector)) {
            found.push(this);
        }

        visit(this);

        return found;
    }

    dispatchSubmit() {
        const event = {
            prevented: false,
            preventDefault() {
                this.prevented = true;
            },
        };
        (this.listeners.get('submit') || []).forEach((listener) => listener(event));
        return event;
    }
}

function matchesSingleSelector(element, rawSelector) {
    const selector = rawSelector.trim();

    if (selector.includes(' ')) {
        const parts = selector.split(/\s+/);
        const last = parts.pop();

        return matchesSingleSelector(element, last) && element.parent?.closest(parts.join(' ')) !== null;
    }

    if (selector === 'button[type="submit"], button, [data-order-cancel-button]') {
        return element.tagName === 'button'
            || element.getAttribute('data-order-cancel-button') !== null;
    }

    if (selector === 'button[type="submit"], button') {
        return element.tagName === 'button';
    }

    if (selector === 'meta[name="csrf-token"]') {
        return element.tagName === 'meta' && element.getAttribute('name') === 'csrf-token';
    }

    if (selector.startsWith('button')) {
        return element.tagName === 'button';
    }

    const attributeMatch = selector.match(/^\[([^\]]+)\]$/);

    if (attributeMatch) {
        return element.getAttribute(attributeMatch[1]) !== null;
    }

    return false;
}

function matchesSelector(element, selector) {
    return selector.split(',').some((part) => matchesSingleSelector(element, part));
}

function createPage(attributes = {}, options = {}) {
    const meta = new FakeElement({
        tagName: 'meta',
        attributes: { name: 'csrf-token', content: 'meta-csrf-token' },
    });
    const status = new FakeElement({
        tagName: 'span',
        attributes: { 'data-order-status': 'accepted' },
    });
    status.textContent = 'accepted';
    const cancelError = new FakeElement({
        attributes: { 'data-order-cancel-error': '' },
        hidden: true,
    });
    const orderError = new FakeElement({
        attributes: { 'data-order-error': '' },
        hidden: true,
    });
    const button = new FakeElement({
        tagName: 'button',
        attributes: { type: 'submit', 'data-order-cancel-button': '' },
    });
    const form = new FakeElement({
        action: '/client/orders/42/cancel',
        attributes: {
            'data-order-cancel-form': '',
            'data-order-id': '42',
            'data-home-url': '/client',
            'data-confirm': 'Cancel this order?',
            'data-error-403': 'Вы не можете отменить этот заказ.',
            'data-error-404': 'Заказ не найден.',
            'data-error-409': 'Статус заказа изменился. Перезагрузите страницу.',
            'data-error-419': 'Сессия истекла. Пожалуйста, перезагрузите страницу и попробуйте снова.',
            'data-error-422': 'Запрос на отмену неверен.',
            'data-generic-error': 'Не удалось отменить заказ.',
            'data-network-error': 'Соединение потеряно. Пробуем снова скоро.',
            ...attributes,
        },
        children: [button],
    });
    const panel = new FakeElement({
        tagName: 'section',
        attributes: { 'data-client-active-order-page': '', 'data-client-home-url': '/client' },
        children: [status, form, cancelError, orderError],
    });
    const root = new FakeElement({
        tagName: 'div',
        attributes: { 'data-client-active-order-page': '', 'data-client-home-url': '/client' },
        children: [meta, panel],
    });

    if (options.metaAtRoot) {
        root.children.unshift(meta);
    }

    return { meta, status, cancelError, orderError, button, form, panel, root };
}

function jsonResponse(status, payload) {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: vi.fn().mockResolvedValue(payload),
    };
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

function createMapController() {
    const markers = new Map();

    return {
        markers,
        addMarker(id, descriptor) {
            markers.set(id, descriptor);
            return true;
        },
        updateMarker(id, descriptor) {
            markers.set(id, descriptor);
            return true;
        },
        removeMarker(id) {
            markers.delete(id);
            return true;
        },
        hasMarker(id) {
            return markers.has(id);
        },
    };
}

function createDriverPage(attributes = {}) {
    const meta = new FakeElement({
        tagName: 'meta',
        attributes: { name: 'csrf-token', content: 'driver-meta-token' },
    });
    const status = new FakeElement({
        tagName: 'span',
        attributes: { 'data-order-status': 'accepted' },
    });
    status.textContent = 'accepted';
    const empty = new FakeElement({
        attributes: { 'data-order-empty': '' },
        hidden: true,
    });
    const details = new FakeElement({ attributes: { 'data-order-details': '' } });
    const cancelError = new FakeElement({
        attributes: { 'data-order-cancel-error': '' },
        hidden: true,
    });
    const orderError = new FakeElement({
        attributes: { 'data-order-error': '' },
        hidden: true,
    });
    const button = new FakeElement({
        tagName: 'button',
        attributes: { type: 'submit', 'data-order-cancel-button': '' },
    });
    const form = new FakeElement({
        action: '/driver/orders/42/cancel',
        attributes: {
            'data-order-cancel-form': '',
            'data-order-id': '42',
            'data-home-url': '/driver',
            'data-confirm': 'Cancel this order?',
            'data-error-401': 'Session gone.',
            'data-error-403': 'Вы не можете отменить этот заказ.',
            'data-error-404': 'Заказ не найден.',
            'data-error-409': 'Статус заказа изменился. Перезагрузите страницу.',
            'data-error-419': 'Сессия истекла. Пожалуйста, перезагрузите страницу и попробуйте снова.',
            'data-error-422': 'Запрос на отмену неверен.',
            'data-generic-error': 'Не удалось отменить заказ.',
            'data-network-error': 'Соединение потеряно. Пробуем снова скоро.',
            ...attributes,
        },
        children: [button],
    });
    const map = new FakeElement({ attributes: { 'data-order-map': '' } });
    const panel = new FakeElement({
        tagName: 'section',
        attributes: {
            'data-order-panel': '',
            'data-order-state': 'active',
            'data-order-id': '42',
        },
        children: [status, empty, details, form],
    });
    const root = new FakeElement({
        tagName: 'div',
        attributes: {
            'data-driver-active-order-page': '',
            'data-driver-home-url': '/driver',
            'data-order-poll': '',
            'data-order-poll-state': 'idle',
        },
        children: [meta, map, panel, cancelError, orderError],
    });

    return { meta, status, empty, details, cancelError, orderError, button, form, map, panel, root };
}

function attachDriverPoller(page) {
    const scheduler = createScheduler();
    const controller = createMapController();
    controller.markers.set('order-client', {
        id: 'order-client',
        coords: [55.7, 37.6],
    });
    page.map.__taxiMapController = controller;

    const poller = createOrderPoller({
        root: page.root,
        panel: page.root,
        document: page.root,
        window: null,
        fetch: vi.fn(),
        setTimeout: scheduler.setTimeout,
        clearTimeout: scheduler.clearTimeout,
    });
    page.root.__orderPoller = poller;
    poller.start();

    return { poller, scheduler, controller };
}

function createDriverHomePage() {
    const onlineState = new FakeElement({
        tagName: 'p',
        attributes: { 'data-driver-online-state': 'online' },
    });
    onlineState.textContent = 'Online';
    const indicator = new FakeElement({
        attributes: { 'data-available-orders-indicator': '' },
        hidden: true,
    });
    const empty = new FakeElement({
        attributes: { 'data-available-orders-empty': '' },
        hidden: true,
    });
    const list = new FakeElement({
        tagName: 'ul',
        attributes: { 'data-available-orders-list': '' },
        hidden: true,
    });
    const panel = new FakeElement({
        attributes: {
            'data-available-orders': '',
            'data-available-orders-panel': '',
            'data-available-orders-url': '/api/orders/available',
            'data-available-orders-state': 'idle',
        },
        children: [indicator, empty, list],
    });
    const root = new FakeElement({
        attributes: {
            'data-driver-home': '',
            'data-available-orders-url': '/api/orders/available',
        },
        children: [onlineState, panel],
    });

    return { root, panel, list, empty, onlineState };
}

function availableOrder(id) {
    return {
        id,
        pickup_address: `Pickup ${id}`,
        pickup_lat: 55.75,
        pickup_lng: 37.61,
        destination_address: `Destination ${id}`,
        destination_lat: 55.8,
        destination_lng: 37.7,
        status: 'new',
        updated_at: '2026-01-02T12:34:56.000000Z',
    };
}

describe('order cancellation request helpers', () => {
    it('builds cancel URLs and JSON CSRF headers', () => {
        expect(ORDER_CANCEL_ENDPOINT_PREFIX).toBe('/client/orders/');
        expect(orderCancelUrl(42)).toBe('/client/orders/42/cancel');
        expect(orderCancelUrl(' a/b ')).toBe('/client/orders/a%2Fb/cancel');
        expect(orderCancelUrl(null)).toBe('/client/orders//cancel');

        expect(cancelHeaders('token')).toEqual({
            Accept: 'application/json',
            'X-CSRF-TOKEN': 'token',
        });
        expect(cancelOrderHeaders).toBe(cancelHeaders);
        expect(cancelHeaders('')).toEqual({ Accept: 'application/json' });
        expect(cancelHeaders(undefined)).toEqual({ Accept: 'application/json' });
    });

    it('posts JSON to ORDER-07 with the meta CSRF token and parses the contract payload', async () => {
        const page = createPage();
        const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, {
            order: { id: 42, status: 'cancelled' },
            status: 'cancelled',
        }));

        const result = await cancelOrder(42, {
            root: page.root,
            fetchImpl,
            location: { assign: vi.fn() },
        });

        expect(fetchImpl).toHaveBeenCalledWith('/client/orders/42/cancel', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                Accept: 'application/json',
                'X-CSRF-TOKEN': 'meta-csrf-token',
            },
            body: '{}',
        });
        expect(result).toEqual({
            ok: true,
            status: 200,
            payload: { order: { id: 42, status: 'cancelled' }, status: 'cancelled' },
            networkError: false,
        });
    });

    it('supports custom options, missing tokens, empty bodies, network failures and parse failures', async () => {
        const fetchImpl = vi.fn().mockResolvedValue({ status: 204 });

        const result = await cancelOrder(null, {
            root: null,
            fetchImpl,
            token: '',
            url: '/custom/cancel',
            body: '{"reason":"test"}',
            location: null,
        });

        expect(fetchImpl).toHaveBeenCalledWith('/custom/cancel', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { Accept: 'application/json' },
            body: '{"reason":"test"}',
        });
        expect(result).toEqual({ ok: true, status: 204, payload: null, networkError: false });

        const invalidJson = await cancelOrder(1, {
            root: new FakeElement(),
            fetchImpl: vi.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: vi.fn().mockRejectedValue(new Error('bad json')),
            }),
        });
        expect(invalidJson.payload).toBeNull();
        expect(invalidJson.ok).toBe(true);

        const networkError = await cancelOrder(1, {
            root: null,
            fetchImpl: vi.fn().mockRejectedValue(new Error('offline')),
        });
        expect(networkError).toEqual({ ok: false, status: 0, payload: null, networkError: true });

        const noFetch = await cancelOrder(1, { root: null, fetchImpl: null });
        expect(noFetch.networkError).toBe(true);
    });

    it('redirects to login on 401 and reports the error status', async () => {
        const location = { assign: vi.fn() };

        const result = await cancelOrder(42, {
            root: createPage().root,
            location,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(401, { message: 'Unauthenticated.' })),
        });

        expect(location.assign).toHaveBeenCalledWith('/login');
        expect(result.ok).toBe(false);
        expect(result.status).toBe(401);
    });
});

describe('order cancellation form submission', () => {
    it('confirms first and sends nothing when the user declines', async () => {
        const { form, root, status, cancelError } = createPage();
        const fetchImpl = vi.fn();
        const confirm = vi.fn(() => false);

        const result = await submitOrderCancelForm(form, {
            root,
            fetchImpl,
            confirm,
            location: { assign: vi.fn() },
        });

        expect(confirm).toHaveBeenCalledWith('Cancel this order?');
        expect(fetchImpl).not.toHaveBeenCalled();
        expect(result).toEqual({
            ok: false,
            status: 0,
            payload: null,
            networkError: false,
            cancelled: false,
            confirmationDeclined: true,
        });
        expect(status.textContent).toBe('accepted');
        expect(status.getAttribute('data-order-status')).toBe('accepted');
        expect(cancelError.hidden).toBe(true);
        expect(form.hidden).toBe(false);
    });

    it('refuses to proceed when confirmation throws and uses a custom confirmation message', async () => {
        const { form, root } = createPage({ 'data-confirm': 'Really cancel?' });
        const fetchImpl = vi.fn();

        const declined = await submitOrderCancelForm(form, {
            root,
            fetchImpl,
            confirm() {
                throw new Error('blocked');
            },
        });
        expect(declined.confirmationDeclined).toBe(true);

        const customFetch = vi.fn().mockResolvedValue(jsonResponse(200, { status: 'cancelled' }));
        const accepted = await submitOrderCancelForm(form, {
            root,
            fetchImpl: customFetch,
            confirmMessage: 'Custom prompt',
            confirm: vi.fn(() => true),
            redirect: false,
        });
        expect(accepted.cancelled).toBe(true);
        expect(customFetch).toHaveBeenCalledTimes(1);
    });

    it('uses the global confirm implementation when available and proceeds when none exists', async () => {
        const { form, root } = createPage();
        const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { status: 'cancelled' }));
        const globalConfirm = vi.fn(() => false);
        vi.stubGlobal('confirm', globalConfirm);

        const declined = await submitOrderCancelForm(form, {
            root,
            fetchImpl,
            confirm: undefined,
            location: { assign: vi.fn() },
        });
        expect(globalConfirm).toHaveBeenCalledWith('Cancel this order?');
        expect(declined.confirmationDeclined).toBe(true);

        vi.stubGlobal('confirm', undefined);
        const noConfirm = await submitOrderCancelForm(form, {
            root,
            fetchImpl,
            redirect: false,
        });
        expect(noConfirm.cancelled).toBe(true);
        vi.unstubAllGlobals();
    });

    it('clears errors, updates the status and redirects home after success', async () => {
        const { form, root, status, cancelError, orderError, button } = createPage();
        cancelError.textContent = 'old error';
        cancelError.hidden = false;
        orderError.textContent = 'old poll error';
        orderError.hidden = false;
        const location = { assign: vi.fn() };
        const onCancelled = vi.fn();

        const result = await submitOrderCancelForm(form, {
            root,
            location,
            confirm: () => true,
            onCancelled,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(200, {
                order: { id: 42, status: 'cancelled' },
                status: 'cancelled',
            })),
        });

        expect(result.cancelled).toBe(true);
        expect(result.ok).toBe(true);
        expect(onCancelled).toHaveBeenCalledWith(
            { order: { id: 42, status: 'cancelled' }, status: 'cancelled' },
            expect.objectContaining({ status: 200 }),
        );
        expect(cancelError.hidden).toBe(true);
        expect(cancelError.textContent).toBe('');
        expect(orderError.hidden).toBe(true);
        expect(status.textContent).toBe('cancelled');
        expect(status.getAttribute('data-order-status')).toBe('cancelled');
        expect(form.hidden).toBe(true);
        expect(button.disabled).toBe(true);
        expect(location.assign).toHaveBeenCalledWith('/client');
    });

    it('uses a custom home URL and falls back to the default client home path', async () => {
        const page = createPage({ 'data-home-url': '/custom-client' });
        const location = { assign: vi.fn() };

        await submitOrderCancelForm(page.form, {
            root: page.root,
            location,
            confirm: true,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(200, { status: 'cancelled' })),
        });

        expect(location.assign).toHaveBeenCalledWith('/custom-client');

        const pageWithoutHome = createPage();
        pageWithoutHome.root.children[0].setAttribute('data-client-home-url', '');
        pageWithoutHome.form.setAttribute('data-home-url', '');
        pageWithoutHome.root.setAttribute('data-client-home-url', '');
        pageWithoutHome.panel.setAttribute('data-client-home-url', '');
        const hrefLocation = { assign: undefined };
        await submitOrderCancelForm(pageWithoutHome.form, {
            root: pageWithoutHome.root,
            location: hrefLocation,
            confirm: true,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(200, { status: 'cancelled' })),
        });

        expect(ORDER_CANCEL_DEFAULT_HOME_PATH).toBe('/client');
        expect(hrefLocation.href).toBe('/client');

        const directResult = await submitOrderCancelForm(pageWithoutHome.form, {
            root: null,
            homeUrl: '/explicit-home',
            redirect: false,
            confirm: true,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(200, { status: 'cancelled' })),
        });
        expect(directResult.cancelled).toBe(true);
    });

    it.each([
        [403, 'Вы не можете отменить этот заказ.', null, 'Вы не можете отменить этот заказ.'],
        [404, 'Заказ не найден.', null, 'Заказ не найден.'],
        [409, 'Статус заказа изменился. Перезагрузите страницу.', null, 'Статус заказа изменился. Перезагрузите страницу.'],
        [419, 'Сессия истекла. Пожалуйста, перезагрузите страницу и попробуйте снова.', null, 'Сессия истекла. Пожалуйста, перезагрузите страницу и попробуйте снова.'],
        [422, 'Запрос на отмену неверен.', null, 'Запрос на отмену неверен.'],
    ])('shows a clear error for HTTP %i without faking cancellation', async (status, defaultMessage, payload, formFallback) => {
        const page = createPage();
        const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(status, payload));
        const location = { assign: vi.fn() };

        const result = await submitOrderCancelForm(page.form, {
            root: page.root,
            location,
            confirm: true,
            fetchImpl,
        });

        expect(result.ok).toBe(false);
        expect(result.cancelled).toBe(false);
        expect(result.status).toBe(status);
        expect(page.cancelError.hidden).toBe(false);
        expect(page.cancelError.textContent).toBe(formFallback);
        expect(page.orderError.textContent).toBe(formFallback);
        expect(page.status.textContent).toBe('accepted');
        expect(page.form.hidden).toBe(false);
        expect(page.button.disabled).toBe(false);
        expect(location.assign).not.toHaveBeenCalled();

        const pageWithoutFallback = createPage({
            'data-error-403': '',
            'data-error-404': '',
            'data-error-409': '',
            'data-error-419': '',
            'data-error-422': '',
        });
        await submitOrderCancelForm(pageWithoutFallback.form, {
            root: pageWithoutFallback.root,
            location,
            confirm: true,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(status, null)),
        });
        expect(pageWithoutFallback.cancelError.textContent).toBe(defaultMessage);
    });

    it('prefers the server message on error and falls back to generic or network messages', async () => {
        const page = createPage();

        await submitOrderCancelForm(page.form, {
            root: page.root,
            confirm: true,
            redirect: false,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(409, { message: 'Server conflict details.' })),
        });
        expect(page.cancelError.textContent).toBe('Server conflict details.');

        await submitOrderCancelForm(page.form, {
            root: page.root,
            confirm: true,
            redirect: false,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(422, {
                message: '   ',
            })),
        });
        expect(page.cancelError.textContent).toBe('Запрос на отмену неверен.');

        const genericPage = createPage({
            'data-error-500': '',
            'data-generic-error': '',
            'data-network-error': '',
        });
        await submitOrderCancelForm(genericPage.form, {
            root: genericPage.root,
            confirm: true,
            redirect: false,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(500, null)),
        });
        expect(genericPage.cancelError.textContent).toBe(ORDER_CANCEL_GENERIC_ERROR);

        await submitOrderCancelForm(genericPage.form, {
            root: genericPage.root,
            confirm: true,
            redirect: false,
            fetchImpl: vi.fn().mockRejectedValue(new Error('offline')),
        });
        expect(genericPage.cancelError.textContent).toBe(ORDER_CANCEL_NETWORK_ERROR);

        const networkMessagePage = createPage({ 'data-network-error': 'No connection.' });
        await submitOrderCancelForm(networkMessagePage.form, {
            root: networkMessagePage.root,
            confirm: true,
            redirect: false,
            fetchImpl: vi.fn().mockRejectedValue(new Error('offline')),
        });
        expect(networkMessagePage.cancelError.textContent).toBe('No connection.');
    });

    it('redirects to login on 401 and leaves the order active', async () => {
        const page = createPage();
        const location = { assign: vi.fn() };

        const result = await submitOrderCancelForm(page.form, {
            root: page.root,
            location,
            confirm: true,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(401, { message: 'Unauthenticated.' })),
        });

        expect(location.assign).toHaveBeenCalledWith('/login');
        expect(result.cancelled).toBe(false);
        expect(result.status).toBe(401);
        expect(page.status.textContent).toBe('accepted');
        expect(page.form.hidden).toBe(false);
    });

    it('resolves form URLs from order id, action and fallback safely', async () => {
        const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { status: 'cancelled' }));

        await submitOrderCancelForm({
            action: '',
            getAttribute: (name) => (name === 'action' ? '/from/action' : null),
        }, {
            root: null,
            fetchImpl,
            confirm: true,
            redirect: false,
        });
        expect(fetchImpl.mock.calls[0][0]).toBe('/from/action');

        await submitOrderCancelForm({
            action: '/from/property',
            getAttribute: () => null,
        }, {
            root: null,
            fetchImpl,
            confirm: true,
            redirect: false,
        });
        expect(fetchImpl.mock.calls[1][0]).toBe('/from/property');

        await submitOrderCancelForm({
            action: '',
            getAttribute: (name) => (name === 'data-order-id' ? '7' : null),
        }, {
            root: null,
            fetchImpl,
            confirm: true,
            redirect: false,
        });
        expect(fetchImpl.mock.calls[2][0]).toBe('/client/orders/7/cancel');

        await submitOrderCancelForm({
            action: '',
            getAttribute: () => {
                throw new Error('broken');
            },
        }, {
            root: null,
            fetchImpl,
            orderId: 9,
            confirm: true,
            redirect: false,
        });
        expect(fetchImpl.mock.calls[3][0]).toBe('/client/orders/9/cancel');
    });

    it('shows scoped and fallback errors and exposes safe status updates', () => {
        const page = createPage();
        showCancelError(page.form, 'Scoped error', page.root);
        expect(page.cancelError.textContent).toBe('Scoped error');
        expect(page.cancelError.hidden).toBe(false);

        const bareRoot = new FakeElement({
            children: [
                new FakeElement({
                    tagName: 'p',
                    attributes: { 'data-order-error': '' },
                    hidden: true,
                }),
            ],
        });
        showCancelError(new FakeElement(), 'Fallback error', bareRoot);
        expect(bareRoot.children[0].textContent).toBe('Fallback error');
        expect(bareRoot.children[0].hidden).toBe(false);

        expect(applyCancelledStatus(page.root)).toBe('cancelled');
        expect(applyCancelledStatus(page.root, '   ')).toBe('cancelled');
        expect(applyCancelledStatus(null, 'completed')).toBe('completed');
        expect(() => showCancelError(null, 'ignored')).not.toThrow();
    });
});

describe('order cancellation initialization', () => {
    it('wires submit listeners with confirmation, preventDefault and duplicate-submit protection', async () => {
        const page = createPage();
        let resolveFetch;
        const fetchImpl = vi.fn().mockReturnValue(new Promise((resolve) => {
            resolveFetch = resolve;
        }));
        const confirm = vi.fn(() => true);
        const location = { assign: vi.fn() };

        initOrderCancelForms(page.root, { fetchImpl, confirm, location });
        initOrderCancelForms(page.root, { fetchImpl, confirm, location });

        const event = page.form.dispatchSubmit();
        expect(event.prevented).toBe(true);
        page.form.dispatchSubmit();

        expect(confirm).toHaveBeenCalledTimes(1);
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(fetchImpl.mock.calls[0][1].headers).toEqual({
            Accept: 'application/json',
            'X-CSRF-TOKEN': 'meta-csrf-token',
        });
        expect(fetchImpl.mock.calls[0][1].body).toBe('{}');

        resolveFetch(jsonResponse(200, { status: 'cancelled' }));
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(page.status.textContent).toBe('cancelled');
        expect(location.assign).toHaveBeenCalledWith('/client');

        expect(() => initOrderCancelForms(null)).not.toThrow();
        expect(() => initOrderCancelForms({})).not.toThrow();
    });

    it('does not call fetch when initialization confirmation is declined', async () => {
        const page = createPage();
        const fetchImpl = vi.fn();
        const confirm = vi.fn(() => false);

        initOrderCancelForms(page.root, { fetchImpl, confirm });
        page.form.dispatchSubmit();
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(confirm).toHaveBeenCalledWith('Cancel this order?');
        expect(fetchImpl).not.toHaveBeenCalled();
        expect(page.cancelError.hidden).toBe(true);
    });
});

describe('driver active order cancellation (CANCEL-01)', () => {
    it('detects the driver context and builds ORDER-07 driver URLs', () => {
        const page = createDriverPage();
        const clientPage = createPage();

        expect(DRIVER_ACTIVE_ORDER_PAGE_SELECTOR).toBe('[data-driver-active-order-page]');
        expect(ORDER_CANCEL_DRIVER_ENDPOINT_PREFIX).toBe('/driver/orders/');
        expect(ORDER_CANCEL_DRIVER_HOME_PATH).toBe('/driver');
        expect(driverOrderCancelUrl(42)).toBe('/driver/orders/42/cancel');
        expect(driverOrderCancelUrl(null)).toBe('/driver/orders//cancel');
        expect(orderCancelUrl(42)).toBe('/client/orders/42/cancel');

        expect(isDriverCancelContext(page.form, page.root)).toBe(true);
        expect(isDriverCancelContext(page.form, page.root, { driver: true })).toBe(true);
        expect(isDriverCancelContext(clientPage.form, clientPage.root)).toBe(false);
        expect(isDriverCancelContext(null, null)).toBe(false);

        expect(clearDriverActiveOrderState(clientPage.form, clientPage.root)).toBe(false);
        expect(() => clearDriverActiveOrderState(null, null)).not.toThrow();
    });

    it('sends no request when the driver declines the confirmation', async () => {
        const page = createDriverPage();
        const { poller } = attachDriverPoller(page);
        const fetchImpl = vi.fn();
        const confirm = vi.fn(() => false);
        const location = { assign: vi.fn() };

        const result = await submitOrderCancelForm(page.form, {
            root: page.root,
            fetchImpl,
            confirm,
            location,
        });

        expect(confirm).toHaveBeenCalledWith('Cancel this order?');
        expect(fetchImpl).not.toHaveBeenCalled();
        expect(result.confirmationDeclined).toBe(true);
        expect(result.cancelled).toBe(false);
        expect(poller.isRunning()).toBe(true);
        expect(poller.getState()).toBe('waiting');
        expect(page.status.textContent).toBe('accepted');
        expect(page.form.hidden).toBe(false);
        expect(location.assign).not.toHaveBeenCalled();
    });

    it('cancels the assigned order, stops polling, clears active state and returns home', async () => {
        const page = createDriverPage();
        const { poller, scheduler, controller } = attachDriverPoller(page);
        const location = { assign: vi.fn() };
        const onCancelled = vi.fn();
        const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, {
            status: 'cancelled',
            redirect: '/driver',
        }));

        const result = await submitOrderCancelForm(page.form, {
            root: page.root,
            location,
            confirm: () => true,
            onCancelled,
            fetchImpl,
        });

        expect(fetchImpl).toHaveBeenCalledWith('/driver/orders/42/cancel', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                Accept: 'application/json',
                'X-CSRF-TOKEN': 'driver-meta-token',
            },
            body: '{}',
        });

        expect(result.ok).toBe(true);
        expect(result.cancelled).toBe(true);
        expect(result.payload).toEqual({ status: 'cancelled', redirect: '/driver' });
        expect(onCancelled).toHaveBeenCalledWith(
            { status: 'cancelled', redirect: '/driver' },
            expect.objectContaining({ status: 200 }),
        );

        // Polling stops and no further polls are scheduled.
        expect(poller.isRunning()).toBe(false);
        expect(poller.getState()).toBe('stopped');
        expect(page.root.getAttribute('data-order-poll-state')).toBe('stopped');
        expect(scheduler.pendingCount()).toBe(0);

        // The active state is cleared.
        expect(page.panel.getAttribute('data-order-state')).toBe('empty');
        expect(page.panel.getAttribute('data-order-id')).toBe('');
        expect(page.status.textContent).toBe('');
        expect(page.status.getAttribute('data-order-status')).toBe('');
        expect(page.details.hidden).toBe(true);
        expect(page.empty.hidden).toBe(false);
        expect(page.form.hidden).toBe(true);
        expect(page.button.disabled).toBe(true);
        expect(controller.markers.has('order-client')).toBe(false);

        // The driver returns to the cabinet home.
        expect(location.assign).toHaveBeenCalledWith('/driver');
    });

    it('falls back to the driver home URL when the payload has no safe redirect', async () => {
        const page = createDriverPage();
        attachDriverPoller(page);
        const location = { assign: vi.fn() };

        await submitOrderCancelForm(page.form, {
            root: page.root,
            location,
            confirm: true,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(200, { status: 'cancelled' })),
        });

        expect(location.assign).toHaveBeenCalledWith('/driver');

        const hostilePage = createDriverPage({ 'data-home-url': '' });
        hostilePage.root.setAttribute('data-driver-home-url', '');
        attachDriverPoller(hostilePage);
        const hostileLocation = { assign: vi.fn() };

        await submitOrderCancelForm(hostilePage.form, {
            root: hostilePage.root,
            location: hostileLocation,
            confirm: true,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(200, {
                status: 'cancelled',
                redirect: '//evil.example/phish',
            })),
        });

        expect(hostileLocation.assign).toHaveBeenCalledWith('/driver');
    });

    it.each([
        [403, 'Вы не можете отменить этот заказ.'],
        [404, 'Заказ не найден.'],
        [409, 'Статус заказа изменился. Перезагрузите страницу.'],
        [419, 'Сессия истекла. Пожалуйста, перезагрузите страницу и попробуйте снова.'],
        [422, 'Запрос на отмену неверен.'],
    ])('shows HTTP %i as an error without changing the active state or stopping polling', async (status, expected) => {
        const page = createDriverPage();
        const { poller } = attachDriverPoller(page);
        const location = { assign: vi.fn() };

        const result = await submitOrderCancelForm(page.form, {
            root: page.root,
            location,
            confirm: true,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(status, null)),
        });

        expect(result.ok).toBe(false);
        expect(result.cancelled).toBe(false);
        expect(result.status).toBe(status);
        expect(page.cancelError.hidden).toBe(false);
        expect(page.cancelError.textContent).toBe(expected);
        expect(page.orderError.textContent).toBe(expected);
        expect(page.status.textContent).toBe('accepted');
        expect(page.form.hidden).toBe(false);
        expect(page.button.disabled).toBe(false);
        expect(page.panel.getAttribute('data-order-state')).toBe('active');
        expect(poller.isRunning()).toBe(true);
        expect(location.assign).not.toHaveBeenCalled();
    });

    it('redirects an expired session to login and keeps the order active', async () => {
        const page = createDriverPage();
        const { poller } = attachDriverPoller(page);
        const location = { assign: vi.fn() };

        const result = await submitOrderCancelForm(page.form, {
            root: page.root,
            location,
            confirm: true,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(401, { message: 'Unauthenticated.' })),
        });

        expect(location.assign).toHaveBeenCalledWith('/login');
        expect(result.cancelled).toBe(false);
        expect(result.status).toBe(401);
        expect(page.status.textContent).toBe('accepted');
        expect(page.form.hidden).toBe(false);
        expect(poller.isRunning()).toBe(true);
    });

    it('wires the driver cancel form through initOrderCancelForms', async () => {
        const page = createDriverPage();
        const { poller } = attachDriverPoller(page);
        let resolveFetch;
        const fetchImpl = vi.fn().mockReturnValue(new Promise((resolve) => {
            resolveFetch = resolve;
        }));
        const confirm = vi.fn(() => true);
        const location = { assign: vi.fn() };

        initOrderCancelForms(page.root, { fetchImpl, confirm, location });
        initOrderCancelForms(page.root, { fetchImpl, confirm, location });

        const event = page.form.dispatchSubmit();
        expect(event.prevented).toBe(true);
        page.form.dispatchSubmit();

        expect(confirm).toHaveBeenCalledTimes(1);
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(fetchImpl.mock.calls[0][0]).toBe('/driver/orders/42/cancel');
        expect(fetchImpl.mock.calls[0][1].headers).toEqual({
            Accept: 'application/json',
            'X-CSRF-TOKEN': 'driver-meta-token',
        });

        resolveFetch(jsonResponse(200, { status: 'cancelled', redirect: '/driver' }));
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(page.status.textContent).toBe('');
        expect(page.form.hidden).toBe(true);
        expect(poller.isRunning()).toBe(false);
        expect(location.assign).toHaveBeenCalledWith('/driver');
    });

    it('restores the available orders list on the driver home page after the cancellation', async () => {
        const page = createDriverPage();
        attachDriverPoller(page);
        const location = { assign: vi.fn() };

        await submitOrderCancelForm(page.form, {
            root: page.root,
            location,
            confirm: true,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(200, {
                status: 'cancelled',
                redirect: '/driver',
            })),
        });

        expect(location.assign).toHaveBeenCalledWith('/driver');

        // The fresh /driver page: the driver is online and free again, so the
        // available orders list comes back through AVAIL-01 polling.
        const home = createDriverHomePage();
        const scheduler = createScheduler();
        const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, [availableOrder(7)]));
        const controller = initAvailableOrdersPolling(home.root, {
            fetch: fetchImpl,
            window: null,
            setTimeout: scheduler.setTimeout,
            clearTimeout: scheduler.clearTimeout,
        });

        expect(controller.isRunning()).toBe(true);
        expect(controller.getState()).toBe('waiting');

        await scheduler.runNext();

        expect(fetchImpl).toHaveBeenCalledWith('/api/orders/available', expect.any(Object));
        expect(home.list.hidden).toBe(false);
        expect(home.list.textContent).toContain('Pickup 7');
        expect(home.list.textContent).toContain('Destination 7');
        expect(home.panel.getAttribute('data-available-orders-count')).toBe('1');
        expect(home.empty.hidden).toBe(true);
        expect(controller.isRunning()).toBe(true);

        controller.dispose();
    });
});
