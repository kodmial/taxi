import { describe, expect, it, vi } from 'vitest';
import {
    ORDER_COMPLETE_ENDPOINT_PREFIX,
    applyCompletedStatus,
    completeHeaders,
    completeOrder,
    initOrderCompleteForms,
    orderCompleteUrl,
    showCompleteError,
    submitOrderCompleteForm,
} from './order-complete.js';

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
        attributes: { 'data-order-status': 'in_progress' },
    });
    status.textContent = 'in_progress';
    const error = new FakeElement({ attributes: { 'data-order-complete-error': '' }, hidden: true });
    const button = new FakeElement({ tagName: 'button', attributes: { type: 'submit' } });
    const form = new FakeElement({
        action: '/driver/orders/42/complete',
        attributes: {
            'data-order-complete-form': '',
            'data-order-id': '42',
            'data-error-403': 'Forbidden complete.',
            'data-error-409': 'Order already changed.',
            'data-error-419': 'Сессия истекла. Пожалуйста, перезагрузите страницу и попробуйте снова.',
            'data-generic-error': 'Не удалось завершить поездку.',
            'data-network-error': 'Network down.',
            ...attributes,
        },
        elements: [error, button],
    });
    const root = new FakeRoot([meta, status, error, form]);

    return { meta, status, error, button, form, root };
}

function jsonResponse(status, payload) {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: vi.fn().mockResolvedValue(payload),
    };
}

describe('order complete helpers', () => {
    it('builds the complete URL and JSON CSRF headers from the meta token', () => {
        expect(ORDER_COMPLETE_ENDPOINT_PREFIX).toBe('/driver/orders/');
        expect(orderCompleteUrl(42)).toBe('/driver/orders/42/complete');
        expect(orderCompleteUrl(' a/b ')).toBe('/driver/orders/a%2Fb/complete');
        expect(orderCompleteUrl(null)).toBe('/driver/orders//complete');

        expect(completeHeaders('token')).toEqual({
            Accept: 'application/json',
            'X-CSRF-TOKEN': 'token',
        });
        expect(completeHeaders('')).toEqual({ Accept: 'application/json' });
        expect(completeHeaders(undefined)).toEqual({ Accept: 'application/json' });
    });

    it('sends a JSON completion request with the meta CSRF token and parses the payload', async () => {
        const { root } = createPage();
        const fetchImpl = vi.fn().mockResolvedValue(
            jsonResponse(200, { status: 'completed', redirect: '/driver' }),
        );

        const result = await completeOrder(42, {
            root,
            fetchImpl,
            location: { assign: vi.fn() },
        });

        expect(fetchImpl).toHaveBeenCalledWith('/driver/orders/42/complete', {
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
            payload: { status: 'completed', redirect: '/driver' },
            networkError: false,
        });
    });

    it('supports custom options, missing tokens, empty bodies, network failures and JSON parse failures', async () => {
        const fetchImpl = vi.fn().mockResolvedValue({ status: 204 });

        const result = await completeOrder(null, {
            root: null,
            fetchImpl,
            token: '',
            url: '/custom/complete',
            body: '{"x":1}',
            location: null,
        });

        expect(fetchImpl).toHaveBeenCalledWith('/custom/complete', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { Accept: 'application/json' },
            body: '{"x":1}',
        });
        expect(result).toEqual({ ok: true, status: 204, payload: null, networkError: false });

        const invalidJson = await completeOrder(1, {
            root: new FakeRoot([]),
            fetchImpl: vi.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: vi.fn().mockRejectedValue(new Error('invalid')),
            }),
        });
        expect(invalidJson.payload).toBeNull();
        expect(invalidJson.ok).toBe(true);

        const networkError = await completeOrder(1, {
            root: null,
            fetchImpl: vi.fn().mockRejectedValue(new Error('offline')),
        });
        expect(networkError).toEqual({ ok: false, status: 0, payload: null, networkError: true });

        const noFetch = await completeOrder(1, { root: null, fetchImpl: null });
        expect(noFetch.networkError).toBe(true);
    });

    it('redirects to login on 401', async () => {
        const location = { assign: vi.fn() };

        await completeOrder(42, {
            root: createPage().root,
            location,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(401, { message: 'Unauthenticated.' })),
        });

        expect(location.assign).toHaveBeenCalledWith('/login');
    });

    it('renders the completed status, hides the form and redirects the driver home after success', async () => {
        const { root, status, form, button, error } = createPage();
        const location = { assign: vi.fn() };
        const onCompleted = vi.fn();

        const result = await submitOrderCompleteForm(form, {
            root,
            location,
            onCompleted,
            fetchImpl: vi.fn().mockResolvedValue(
                jsonResponse(200, { status: 'completed', redirect: '/driver' }),
            ),
        });

        expect(result.ok).toBe(true);
        expect(status.textContent).toBe('completed');
        expect(status.getAttribute('data-order-status')).toBe('completed');
        expect(form.hidden).toBe(true);
        expect(button.disabled).toBe(true);
        expect(error.hidden).toBe(true);
        expect(location.assign).toHaveBeenCalledTimes(1);
        expect(location.assign).toHaveBeenCalledWith('/driver');
        expect(onCompleted).toHaveBeenCalledTimes(1);

        applyCompletedStatus(root);
        expect(status.textContent).toBe('completed');

        applyCompletedStatus(root, '');
        expect(status.textContent).toBe('completed');
    });

    it('falls back to the driver home path when the payload carries no redirect', async () => {
        const { root, form } = createPage();
        const location = { assign: vi.fn() };

        await submitOrderCompleteForm(form, {
            root,
            location,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(200, { status: 'completed' })),
        });

        expect(location.assign).toHaveBeenCalledWith('/driver');

        const silentLocation = { assign: vi.fn() };

        await submitOrderCompleteForm(form, {
            root: new FakeRoot([]),
            location: silentLocation,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(200, null)),
        });

        expect(silentLocation.assign).toHaveBeenCalledWith('/driver');
    });

    it('shows scoped and fallback errors for failed completion attempts without redirecting', async () => {
        const { root, form, error, status } = createPage();
        const location = { assign: vi.fn() };

        const conflict = await submitOrderCompleteForm(form, {
            root,
            location,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(409, { message: 'Status conflict.' })),
        });
        expect(conflict.ok).toBe(false);
        expect(error.textContent).toBe('Status conflict.');
        expect(error.hidden).toBe(false);
        expect(status.textContent).toBe('in_progress');
        expect(location.assign).not.toHaveBeenCalled();

        await submitOrderCompleteForm(form, {
            root,
            location,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(409, null)),
        });
        expect(error.textContent).toBe('Order already changed.');

        await submitOrderCompleteForm(form, {
            root,
            location,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(403, {})),
        });
        expect(error.textContent).toBe('Forbidden complete.');

        await submitOrderCompleteForm(form, {
            root,
            location,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(419, {})),
        });
        expect(error.textContent).toBe('Сессия истекла. Пожалуйста, перезагрузите страницу и попробуйте снова.');

        await submitOrderCompleteForm(form, {
            root,
            location,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(500, null)),
        });
        expect(error.textContent).toBe('Не удалось завершить поездку.');

        const network = await submitOrderCompleteForm(form, {
            root,
            location,
            fetchImpl: vi.fn().mockRejectedValue(new Error('offline')),
        });
        expect(network.networkError).toBe(true);
        expect(error.textContent).toBe('Network down.');
        expect(location.assign).not.toHaveBeenCalled();

        showCompleteError(form, '', root);
        expect(error.hidden).toBe(true);

        const fallbackError = new FakeElement({ attributes: { 'data-order-complete-error': '' }, hidden: true });
        const fallbackRoot = new FakeRoot([fallbackError]);
        showCompleteError(new FakeRoot([]), 'Fallback', fallbackRoot);
        expect(fallbackError.textContent).toBe('Fallback');

        const noErrorForm = {
            action: '',
            getAttribute: () => null,
        };
        const fallbackResult = await submitOrderCompleteForm(noErrorForm, {
            root: new FakeRoot([]),
            location,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(500, null)),
        });
        expect(fallbackResult.status).toBe(500);
    });

    it('resolves form URLs from order id, action and fallback safely', async () => {
        const fetchImpl = vi.fn().mockResolvedValue(
            jsonResponse(200, { status: 'completed', redirect: '/driver' }),
        );
        const formWithAction = {
            action: '',
            getAttribute: (name) => (name === 'action' ? '/from/action' : null),
        };

        await submitOrderCompleteForm(formWithAction, {
            root: new FakeRoot([]),
            fetchImpl,
        });
        expect(fetchImpl.mock.calls[0][0]).toBe('/from/action');

        const formWithActionProperty = {
            action: '/from/property',
            getAttribute: () => null,
        };

        await submitOrderCompleteForm(formWithActionProperty, {
            root: new FakeRoot([]),
            fetchImpl,
        });
        expect(fetchImpl.mock.calls[1][0]).toBe('/from/property');

        const formWithId = {
            action: '',
            getAttribute: (name) => (name === 'data-order-id' ? '7' : null),
        };

        await submitOrderCompleteForm(formWithId, {
            root: new FakeRoot([]),
            fetchImpl,
        });
        expect(fetchImpl.mock.calls[2][0]).toBe('/driver/orders/7/complete');

        const bareForm = {
            action: '',
            getAttribute: () => null,
        };

        await submitOrderCompleteForm(bareForm, {
            root: new FakeRoot([]),
            fetchImpl,
            orderId: 9,
        });
        expect(fetchImpl.mock.calls[3][0]).toBe('/driver/orders/9/complete');
    });

    it('wires submit listeners with preventDefault, posts on submit and ignores duplicate submits', async () => {
        const { root, form, status } = createPage();
        const location = { assign: vi.fn() };
        let resolveFetch;
        const fetchImpl = vi.fn().mockReturnValue(new Promise((resolve) => {
            resolveFetch = resolve;
        }));
        const onCompleted = vi.fn();

        initOrderCompleteForms(root, { fetchImpl, location, onCompleted });

        const event = form.dispatchSubmit();
        expect(event.prevented).toBe(true);
        form.dispatchSubmit();
        expect(fetchImpl).toHaveBeenCalledTimes(1);

        resolveFetch(jsonResponse(200, { status: 'completed', redirect: '/driver' }));
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(status.textContent).toBe('completed');
        expect(location.assign).toHaveBeenCalledWith('/driver');
        expect(onCompleted).toHaveBeenCalledTimes(1);
        expect(fetchImpl.mock.calls[0][1].headers).toEqual({
            Accept: 'application/json',
            'X-CSRF-TOKEN': 'meta-csrf-token',
        });

        expect(() => initOrderCompleteForms(null)).not.toThrow();
        expect(() => initOrderCompleteForms({})).not.toThrow();
    });
});
