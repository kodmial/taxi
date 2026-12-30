import { describe, expect, it, vi } from 'vitest';
import {
    ORDER_ACCEPT_ENDPOINT_PREFIX,
    acceptHeaders,
    acceptOrder,
    initOrderAcceptForms,
    orderAcceptUrl,
    showAcceptError,
    submitOrderAcceptForm,
} from './order-accept.js';

class FakeElement {
    constructor(options = {}) {
        this.tagName = options.tagName || 'form';
        this.attributes = new Map(Object.entries(options.attributes || {}));
        this.hidden = Boolean(options.hidden);
        this.textContent = '';
        this.action = options.action || '';
        this.listeners = new Map();
        this.elements = options.elements || [];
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
    const error = new FakeElement({ attributes: { 'data-order-accept-error': '' }, hidden: true });
    const form = new FakeElement({
        action: '/api/orders/42/accept',
        attributes: {
            'data-order-accept-form': '',
            'data-order-id': '42',
            'data-error-409': 'Order already taken.',
            'data-error-419': 'Session expired.',
            'data-generic-error': 'Could not accept order.',
            'data-network-error': 'Network down.',
            ...attributes,
        },
    });
    const root = new FakeRoot([meta, error, form]);

    return { meta, error, form, root };
}

function jsonResponse(status, payload) {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: vi.fn().mockResolvedValue(payload),
    };
}

describe('order acceptance request helpers', () => {
    it('builds the accept URL and JSON CSRF headers from the meta token', () => {
        expect(ORDER_ACCEPT_ENDPOINT_PREFIX).toBe('/api/orders/');
        expect(orderAcceptUrl(42)).toBe('/api/orders/42/accept');
        expect(orderAcceptUrl(' a/b ')).toBe('/api/orders/a%2Fb/accept');
        expect(orderAcceptUrl(null)).toBe('/api/orders//accept');

        expect(acceptHeaders('token')).toEqual({
            Accept: 'application/json',
            'X-CSRF-TOKEN': 'token',
        });
        expect(acceptHeaders('')).toEqual({ Accept: 'application/json' });
        expect(acceptHeaders(undefined)).toEqual({ Accept: 'application/json' });
    });

    it('sends a JSON accept request with the meta CSRF token and parses the order payload', async () => {
        const { root } = createPage();
        const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { id: 42, status: 'accepted' }));

        const result = await acceptOrder(42, {
            root,
            fetchImpl,
            location: { assign: vi.fn() },
        });

        expect(fetchImpl).toHaveBeenCalledWith('/api/orders/42/accept', {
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
            payload: { id: 42, status: 'accepted' },
            networkError: false,
        });
    });

    it('supports custom options, omitted tokens, missing JSON bodies, and fallback status', async () => {
        const fetchImpl = vi.fn().mockResolvedValue({ status: 204 });

        const result = await acceptOrder(null, {
            root: null,
            fetchImpl,
            token: '',
            url: '/custom/accept',
            body: '{"x":1}',
            location: null,
        });

        expect(fetchImpl).toHaveBeenCalledWith('/custom/accept', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { Accept: 'application/json' },
            body: '{"x":1}',
        });
        expect(result).toEqual({ ok: true, status: 204, payload: null, networkError: false });

        const invalidJson = await acceptOrder(1, {
            root: new FakeRoot([]),
            fetchImpl: vi.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: vi.fn().mockRejectedValue(new Error('bad json')),
            }),
            location: null,
        });
        expect(invalidJson).toEqual({ ok: true, status: 200, payload: null, networkError: false });
    });

    it('reports network failures and unavailable fetch implementations', async () => {
        expect(await acceptOrder(1, {
            root: new FakeRoot([]),
            fetchImpl: vi.fn().mockRejectedValue(new Error('offline')),
            location: null,
        })).toEqual({ ok: false, status: 0, payload: null, networkError: true });

        expect(await acceptOrder(1, {
            root: new FakeRoot([]),
            fetchImpl: null,
            location: null,
        })).toEqual({ ok: false, status: 0, payload: null, networkError: true });
    });

    it('redirects to login on 401 responses', async () => {
        const location = { assign: vi.fn() };

        const result = await acceptOrder(42, {
            root: createPage().root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(401, { message: 'Unauthenticated.' })),
            location,
        });

        expect(result.ok).toBe(false);
        expect(result.status).toBe(401);
        expect(location.assign).toHaveBeenCalledWith('/login');
    });

    it('shows and clears error messages safely', () => {
        const { root, error } = createPage();

        showAcceptError(root, 'Conflict');
        expect(error.hidden).toBe(false);
        expect(error.textContent).toBe('Conflict');
        expect(error.getAttribute('role')).toBe('alert');

        showAcceptError(root, '');
        expect(error.hidden).toBe(true);
        expect(error.textContent).toBe('');

        expect(() => showAcceptError(null, 'ignored')).not.toThrow();
        expect(() => showAcceptError({}, 'ignored')).not.toThrow();
    });
});

describe('order acceptance form handling', () => {
    it('submits the form to its action, clears errors, redirects, and calls onAccepted', async () => {
        const { root, form, error } = createPage();
        const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { status: 'accepted' }));
        const location = { assign: vi.fn() };
        const onAccepted = vi.fn();
        error.textContent = 'old error';
        error.hidden = false;

        const result = await submitOrderAcceptForm(form, {
            root,
            fetchImpl,
            location,
            onAccepted,
        });

        expect(fetchImpl).toHaveBeenCalledWith('/api/orders/42/accept', expect.objectContaining({
            method: 'POST',
            headers: {
                Accept: 'application/json',
                'X-CSRF-TOKEN': 'meta-csrf-token',
            },
        }));
        expect(result.ok).toBe(true);
        expect(error.hidden).toBe(true);
        expect(error.textContent).toBe('');
        expect(location.assign).toHaveBeenCalledWith('/driver/orders/active');
        expect(onAccepted).toHaveBeenCalledWith({ status: 'accepted' }, result);
    });

    it('derives the endpoint from data-order-id and can skip redirects', async () => {
        const { root, form } = createPage();
        form.action = 'http://example.test/driver/orders/available';
        form.attributes.delete('action');
        const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, {}));
        const onAccepted = vi.fn();

        await submitOrderAcceptForm(form, {
            root,
            fetchImpl,
            redirect: false,
            onAccepted,
        });

        expect(fetchImpl).toHaveBeenCalledWith('/api/orders/42/accept', expect.any(Object));
        expect(onAccepted).toHaveBeenCalledTimes(1);
    });

    it('uses the explicit orderId when building the URL', async () => {
        const { root, form } = createPage();
        const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, {}));

        await submitOrderAcceptForm(form, {
            root,
            fetchImpl,
            orderId: 99,
            redirect: false,
        });

        expect(fetchImpl).toHaveBeenCalledWith('/api/orders/99/accept', expect.any(Object));
    });

    it('shows server messages and status-specific, generic, and network errors', async () => {
        const { root, form, error } = createPage();

        await submitOrderAcceptForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(409, { message: 'Taken by another driver.' })),
            redirect: false,
        });
        expect(error.textContent).toBe('Taken by another driver.');
        expect(error.hidden).toBe(false);

        await submitOrderAcceptForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(409, null)),
            redirect: false,
        });
        expect(error.textContent).toBe('Order already taken.');

        await submitOrderAcceptForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(500, null)),
            redirect: false,
        });
        expect(error.textContent).toBe('Could not accept order.');

        await submitOrderAcceptForm(form, {
            root,
            fetchImpl: vi.fn().mockRejectedValue(new Error('offline')),
            redirect: false,
        });
        expect(error.textContent).toBe('Network down.');
    });

    it('uses safe defaults for forms and roots without expected APIs', async () => {
        const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(500, null));
        const location = { assign: vi.fn() };

        const result = await submitOrderAcceptForm(null, {
            root: null,
            fetchImpl,
            location,
            orderId: 7,
            redirect: false,
        });

        expect(fetchImpl).toHaveBeenCalledWith('/api/orders/7/accept', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { Accept: 'application/json' },
            body: '{}',
        });
        expect(result.status).toBe(500);
        expect(location.assign).not.toHaveBeenCalled();

        const noErrorForm = {
            action: '',
            getAttribute: () => null,
        };
        const fallbackResult = await submitOrderAcceptForm(noErrorForm, {
            root: new FakeRoot([]),
            fetchImpl: vi.fn().mockRejectedValue(new Error('offline')),
            redirect: false,
        });
        expect(fallbackResult.networkError).toBe(true);
    });

    it('wires submit listeners with preventDefault and posts on submit', async () => {
        const { root, form } = createPage();
        const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { status: 'accepted' }));
        const location = { assign: vi.fn() };

        initOrderAcceptForms(root, { fetchImpl, location });

        const event = form.dispatchSubmit();
        expect(event.prevented).toBe(true);

        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(location.assign).toHaveBeenCalledWith('/driver/orders/active');

        expect(() => initOrderAcceptForms(null)).not.toThrow();
        expect(() => initOrderAcceptForms({})).not.toThrow();
    });

    it('scopes error messages to the submitted form before falling back to the root', async () => {
        const meta = new FakeElement({
            tagName: 'meta',
            attributes: { name: 'csrf-token', content: 'meta-csrf-token' },
        });
        const errorA = new FakeElement({ attributes: { 'data-order-accept-error': '' }, hidden: true });
        const errorB = new FakeElement({ attributes: { 'data-order-accept-error': '' }, hidden: true });
        const formA = new FakeElement({
            attributes: { 'data-order-accept-form': '', 'data-order-id': '42' },
            elements: [errorA],
        });
        const formB = new FakeElement({
            attributes: { 'data-order-accept-form': '', 'data-order-id': '43' },
            elements: [errorB],
        });
        const root = new FakeRoot([meta, errorA, errorB, formA, formB]);

        await submitOrderAcceptForm(formA, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(409, { message: 'Taken.' })),
            redirect: false,
        });

        expect(errorA.textContent).toBe('Taken.');
        expect(errorA.hidden).toBe(false);
        expect(errorB.textContent).toBe('');
        expect(errorB.hidden).toBe(true);
    });

    it('ignores duplicate submits while a request is in flight', async () => {
        const { root, form } = createPage();
        let resolveFetch;
        const fetchImpl = vi.fn().mockReturnValue(new Promise((resolve) => {
            resolveFetch = resolve;
        }));
        const location = { assign: vi.fn() };

        initOrderAcceptForms(root, { fetchImpl, location });

        form.dispatchSubmit();
        form.dispatchSubmit();

        expect(fetchImpl).toHaveBeenCalledTimes(1);

        resolveFetch(jsonResponse(200, { status: 'accepted' }));
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(location.assign).toHaveBeenCalledTimes(1);
    });
});
