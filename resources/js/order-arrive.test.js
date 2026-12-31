import { describe, expect, it, vi } from 'vitest';
import {
    ORDER_ARRIVE_ENDPOINT_PREFIX,
    applyArrivedStatus,
    arriveHeaders,
    arriveOrder,
    initOrderArriveForms,
    orderArriveUrl,
    showArriveError,
    submitOrderArriveForm,
} from './order-arrive.js';

class FakeElement {
    constructor(options = {}) {
        this.tagName = options.tagName || 'form';
        this.attributes = new Map(Object.entries(options.attributes || {}));
        this.hidden = Boolean(options.hidden);
        this.disabled = Boolean(options.disabled);
        this.textContent = '';
        this.action = options.action || '';
        this.listeners = new Map();
        this.elements = options.elements || [];
        this.ownerDocument = options.ownerDocument || null;
    }

    getAttribute(name) {
        return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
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
        return (this.elements || []).filter((element) => matchesSelector(element, selector));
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

function matchesSelector(element, selector) {
    if (selector === 'meta[name="csrf-token"]') {
        return element.tagName === 'meta' && element.getAttribute('name') === 'csrf-token';
    }

    if (selector === 'button[type="submit"], button') {
        return element.tagName === 'button';
    }

    const attributeMatch = selector.match(/^\[([^\]]+)\]$/);
    if (attributeMatch) {
        return element.getAttribute(attributeMatch[1]) !== null;
    }

    return false;
}

class FakeRoot {
    constructor(elements = []) {
        this.elements = elements;
    }

    querySelector(selector) {
        return this.elements.find((element) => matchesSelector(element, selector)) || null;
    }

    querySelectorAll(selector) {
        return this.elements.filter((element) => matchesSelector(element, selector));
    }
}

function createPage(attributes = {}) {
    const meta = new FakeElement({
        tagName: 'meta',
        attributes: { name: 'csrf-token', content: 'meta-csrf-token' },
    });
    const status = new FakeElement({
        tagName: 'span',
        attributes: { 'data-order-status': 'accepted' },
    });
    status.textContent = 'accepted';
    const error = new FakeElement({ attributes: { 'data-order-arrive-error': '' }, hidden: true });
    const button = new FakeElement({ tagName: 'button', attributes: { type: 'submit' } });
    const form = new FakeElement({
        action: '/driver/orders/42/arrive',
        attributes: {
            'data-order-arrive-form': '',
            'data-order-id': '42',
            'data-error-403': 'Forbidden arrival.',
            'data-error-409': 'Order already changed.',
            'data-error-419': 'Сессия истекла. Пожалуйста, перезагрузите страницу и попробуйте снова.',
            'data-generic-error': 'Не удалось отметить прибытие.',
            'data-network-error': 'Network down.',
            ...attributes,
        },
        elements: [error, button],
    });
    const startForm = new FakeElement({
        attributes: {
            'data-order-start-form': '',
            'data-order-id': '42',
            'data-error-403': 'Forbidden start.',
            'data-error-409': 'Order already changed.',
            'data-error-419': 'Сессия истекла. Пожалуйста, перезагрузите страницу и попробуйте снова.',
            'data-generic-error': 'Не удалось начать поездку.',
            'data-network-error': 'Network down.',
        },
        elements: [new FakeElement({ tagName: 'button', attributes: { type: 'submit' } })],
    });
    const startButton = new FakeElement({ tagName: 'button', attributes: { 'data-order-start-button': '', type: 'submit' } });
    const root = new FakeRoot([meta, status, error, form, startForm, startButton]);

    return { meta, status, error, button, form, startForm, startButton, root };
}

function jsonResponse(status, payload) {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: vi.fn().mockResolvedValue(payload),
    };
}

describe('order arrival helpers', () => {
    it('builds the arrival URL and JSON CSRF headers from the meta token', () => {
        expect(ORDER_ARRIVE_ENDPOINT_PREFIX).toBe('/driver/orders/');
        expect(orderArriveUrl(42)).toBe('/driver/orders/42/arrive');
        expect(orderArriveUrl(' a/b ')).toBe('/driver/orders/a%2Fb/arrive');
        expect(orderArriveUrl(null)).toBe('/driver/orders//arrive');

        expect(arriveHeaders('token')).toEqual({
            Accept: 'application/json',
            'X-CSRF-TOKEN': 'token',
        });
        expect(arriveHeaders('')).toEqual({ Accept: 'application/json' });
        expect(arriveHeaders(undefined)).toEqual({ Accept: 'application/json' });
    });

    it('sends a JSON arrival request with the meta CSRF token and parses the status payload', async () => {
        const { root } = createPage();
        const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { status: 'arrived' }));

        const result = await arriveOrder(42, {
            root,
            fetchImpl,
            location: { assign: vi.fn() },
        });

        expect(fetchImpl).toHaveBeenCalledWith('/driver/orders/42/arrive', {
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
            payload: { status: 'arrived' },
            networkError: false,
        });
    });

    it('supports custom options, missing tokens, empty bodies, network failures and JSON parse failures', async () => {
        const fetchImpl = vi.fn().mockResolvedValue({ status: 204 });

        const result = await arriveOrder(null, {
            root: null,
            fetchImpl,
            token: '',
            url: '/custom/arrive',
            body: '{"x":1}',
            location: null,
        });

        expect(fetchImpl).toHaveBeenCalledWith('/custom/arrive', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { Accept: 'application/json' },
            body: '{"x":1}',
        });
        expect(result).toEqual({ ok: true, status: 204, payload: null, networkError: false });

        const invalidJson = await arriveOrder(1, {
            root: new FakeRoot([]),
            fetchImpl: vi.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: vi.fn().mockRejectedValue(new Error('invalid')),
            }),
        });
        expect(invalidJson.payload).toBeNull();
        expect(invalidJson.ok).toBe(true);

        const networkError = await arriveOrder(1, {
            root: null,
            fetchImpl: vi.fn().mockRejectedValue(new Error('offline')),
        });
        expect(networkError).toEqual({ ok: false, status: 0, payload: null, networkError: true });

        const noFetch = await arriveOrder(1, { root: null, fetchImpl: null });
        expect(noFetch.networkError).toBe(true);
    });

    it('redirects to login on 401', async () => {
        const location = { assign: vi.fn() };

        await arriveOrder(42, {
            root: createPage().root,
            location,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(401, { message: 'Unauthenticated.' })),
        });

        expect(location.assign).toHaveBeenCalledWith('/login');
    });

    it('renders the arrived status and disables the arrival form after success', async () => {
        const { root, status, form, button, error } = createPage();

        const result = await submitOrderArriveForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(200, { status: 'arrived' })),
        });

        expect(result.ok).toBe(true);
        expect(status.textContent).toBe('arrived');
        expect(status.getAttribute('data-order-status')).toBe('arrived');
        expect(form.hidden).toBe(true);
        expect(button.disabled).toBe(true);
        expect(error.hidden).toBe(true);

        applyArrivedStatus(root);
        expect(status.textContent).toBe('arrived');
    });

    it('shows scoped and fallback errors for failed arrival attempts', async () => {
        const { root, form, error, status } = createPage();

        await submitOrderArriveForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(409, { message: 'Status conflict.' })),
        });
        expect(error.textContent).toBe('Status conflict.');
        expect(error.hidden).toBe(false);
        expect(status.textContent).toBe('accepted');

        await submitOrderArriveForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(409, null)),
        });
        expect(error.textContent).toBe('Order already changed.');

        await submitOrderArriveForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(403, null)),
        });
        expect(error.textContent).toBe('Forbidden arrival.');

        await submitOrderArriveForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(500, null)),
        });
        expect(error.textContent).toBe('Не удалось отметить прибытие.');

        await submitOrderArriveForm(form, {
            root,
            fetchImpl: vi.fn().mockRejectedValue(new Error('offline')),
        });
        expect(error.textContent).toBe('Network down.');

        showArriveError(new FakeRoot([]), 'Fallback', root);
        expect(error.textContent).toBe('Fallback');

        const noErrorForm = {
            action: '',
            getAttribute: () => null,
        };
        const fallbackResult = await submitOrderArriveForm(noErrorForm, {
            root: new FakeRoot([]),
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(500, null)),
        });
        expect(fallbackResult.status).toBe(500);
    });

    it('resolves form URLs from order id, action and fallback safely', async () => {
        const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { status: 'arrived' }));
        const formWithAction = {
            action: '',
            getAttribute: (name) => (name === 'action' ? '/from/action' : null),
        };

        await submitOrderArriveForm(formWithAction, {
            root: new FakeRoot([]),
            fetchImpl,
            redirect: false,
        });
        expect(fetchImpl.mock.calls[0][0]).toBe('/from/action');

        const formWithActionProperty = {
            action: '/from/property',
            getAttribute: () => null,
        };

        await submitOrderArriveForm(formWithActionProperty, {
            root: new FakeRoot([]),
            fetchImpl,
        });
        expect(fetchImpl.mock.calls[1][0]).toBe('/from/property');

        const formWithId = {
            action: '',
            getAttribute: (name) => (name === 'data-order-id' ? '7' : null),
        };

        await submitOrderArriveForm(formWithId, {
            root: new FakeRoot([]),
            fetchImpl,
        });
        expect(fetchImpl.mock.calls[2][0]).toBe('/driver/orders/7/arrive');
    });

    it('wires submit listeners with preventDefault, posts on submit and ignores duplicate submits', async () => {
        const { root, form, status } = createPage();
        let resolveFetch;
        const fetchImpl = vi.fn().mockReturnValue(new Promise((resolve) => {
            resolveFetch = resolve;
        }));
        const location = { assign: vi.fn() };

        initOrderArriveForms(root, { fetchImpl, location });

        const event = form.dispatchSubmit();
        expect(event.prevented).toBe(true);
        form.dispatchSubmit();
        expect(fetchImpl).toHaveBeenCalledTimes(1);

        resolveFetch(jsonResponse(200, { status: 'arrived' }));
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(status.textContent).toBe('arrived');
        expect(fetchImpl.mock.calls[0][1].headers).toEqual({
            Accept: 'application/json',
            'X-CSRF-TOKEN': 'meta-csrf-token',
        });

        expect(() => initOrderArriveForms(null)).not.toThrow();
        expect(() => initOrderArriveForms({})).not.toThrow();
    });

    it('shows the start form after successful arrival', async () => {
        const { root, form, status, error, button } = createPage();

        const result = await submitOrderArriveForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(200, { status: 'arrived' })),
        });

        expect(result.ok).toBe(true);
        expect(status.textContent).toBe('arrived');
        expect(form.hidden).toBe(true);
        expect(error.hidden).toBe(true);

        // After successful arrival, the start form should be shown and button enabled
        const startForm = root.querySelector('[data-order-start-form]');
        const startButton = root.querySelector('[data-order-start-button]');

        expect(startForm).not.toBeNull();
        expect(startForm.hidden).toBe(false);
        expect(startButton).not.toBeNull();
        expect(startButton.disabled).toBe(false);
        expect(status.textContent).toBe('arrived');
    });
});
