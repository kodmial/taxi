import { describe, expect, it, vi } from 'vitest';
import {
    ORDER_START_ENDPOINT_PREFIX,
    applyInProgressStatus,
    applyStartedStatus,
    initOrderStartForms,
    orderStartUrl,
    showStartError,
    startHeaders,
    startOrder,
    submitOrderStartForm,
} from './order-start.js';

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
        attributes: { 'data-order-status': 'arrived' },
    });
    status.textContent = 'arrived';
    const error = new FakeElement({ attributes: { 'data-order-start-error': '' }, hidden: true });
    const button = new FakeElement({ tagName: 'button', attributes: { type: 'submit' } });
    const arriveForm = new FakeElement({
        attributes: {
            'data-order-arrive-form': '',
            'data-order-id': '42',
            'data-error-403': 'Forbidden arrival.',
            'data-error-409': 'Order already changed.',
            'data-error-419': 'Сессия истекла. Пожалуйста, перезагрузите страницу и попробуйте снова.',
            'data-generic-error': 'Не удалось отметить прибытие.',
            'data-network-error': 'Network down.',
        },
        elements: [button],
    });
    const completeForm = new FakeElement({
        attributes: {
            'data-order-complete-form': '',
            'data-order-id': '42',
            'data-error-403': 'Forbidden complete.',
            'data-error-409': 'Order status has already changed.',
            'data-error-419': 'Сессия истекла. Пожалуйста, перезагрузите страницу и попробуйте снова.',
            'data-generic-error': 'Не удалось начать поездку.',
            'data-network-error': 'Network down.',
        },
        elements: [new FakeElement({ tagName: 'button', attributes: { type: 'submit' } })],
    });
    const completeButton = new FakeElement({ tagName: 'button', attributes: { 'data-order-complete-button': '', type: 'submit' } });
    const form = new FakeElement({
        action: '/driver/orders/42/start',
        attributes: {
            'data-order-start-form': '',
            'data-order-id': '42',
            'data-error-403': 'Forbidden start.',
            'data-error-409': 'Order already changed.',
            'data-error-419': 'Сессия истекла. Пожалуйста, перезагрузите страницу и попробуйте снова.',
            'data-generic-error': 'Не удалось начать поездку.',
            'data-network-error': 'Network down.',
        },
        elements: [error, button],
    });
    const root = new FakeRoot([meta, status, error, arriveForm, form, completeForm, completeButton]);

    return { meta, status, error, button, arriveForm, form, completeForm, completeButton, root };
}

function jsonResponse(status, payload) {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: vi.fn().mockResolvedValue(payload),
    };
}

describe('order start helpers', () => {
    it('builds the start URL and JSON CSRF headers from the meta token', () => {
        expect(ORDER_START_ENDPOINT_PREFIX).toBe('/driver/orders/');
        expect(orderStartUrl(42)).toBe('/driver/orders/42/start');
        expect(orderStartUrl(' a/b ')).toBe('/driver/orders/a%2Fb/start');
        expect(orderStartUrl(null)).toBe('/driver/orders//start');

        expect(startHeaders('token')).toEqual({
            Accept: 'application/json',
            'X-CSRF-TOKEN': 'token',
        });
        expect(startHeaders('')).toEqual({ Accept: 'application/json' });
        expect(startHeaders(undefined)).toEqual({ Accept: 'application/json' });
    });

    it('sends a JSON start request with the meta CSRF token and parses the status payload', async () => {
        const { root } = createPage();
        const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { status: 'in_progress' }));

        const result = await startOrder(42, {
            root,
            fetchImpl,
            location: { assign: vi.fn() },
        });

        expect(fetchImpl).toHaveBeenCalledWith('/driver/orders/42/start', {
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
            payload: { status: 'in_progress' },
            networkError: false,
        });
    });

    it('supports custom options, missing tokens, empty bodies, network failures and JSON parse failures', async () => {
        const fetchImpl = vi.fn().mockResolvedValue({ status: 204 });

        const result = await startOrder(null, {
            root: null,
            fetchImpl,
            token: '',
            url: '/custom/start',
            body: '{"x":1}',
            location: null,
        });

        expect(fetchImpl).toHaveBeenCalledWith('/custom/start', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { Accept: 'application/json' },
            body: '{"x":1}',
        });
        expect(result).toEqual({ ok: true, status: 204, payload: null, networkError: false });

        const invalidJson = await startOrder(1, {
            root: new FakeRoot([]),
            fetchImpl: vi.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: vi.fn().mockRejectedValue(new Error('invalid')),
            }),
        });
        expect(invalidJson.payload).toBeNull();
        expect(invalidJson.ok).toBe(true);

        const networkError = await startOrder(1, {
            root: null,
            fetchImpl: vi.fn().mockRejectedValue(new Error('offline')),
        });
        expect(networkError).toEqual({ ok: false, status: 0, payload: null, networkError: true });

        const noFetch = await startOrder(1, { root: null, fetchImpl: null });
        expect(noFetch.networkError).toBe(true);
    });

    it('redirects to login on 401', async () => {
        const location = { assign: vi.fn() };

        await startOrder(42, {
            root: createPage().root,
            location,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(401, { message: 'Unauthenticated.' })),
        });

        expect(location.assign).toHaveBeenCalledWith('/login');
    });

    it('renders the in-progress status and disables the start form after success', async () => {
        const { root, status, form, button, error, arriveForm } = createPage();

        const result = await submitOrderStartForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(200, { status: 'in_progress' })),
        });

        expect(result.ok).toBe(true);
        expect(status.textContent).toBe('in_progress');
        expect(status.getAttribute('data-order-status')).toBe('in_progress');
        expect(form.hidden).toBe(true);
        expect(button.disabled).toBe(true);
        expect(arriveForm.hidden).toBe(true);
        expect(error.hidden).toBe(true);

        applyStartedStatus(root);
        expect(status.textContent).toBe('in_progress');

        applyInProgressStatus(root, '');
        expect(status.textContent).toBe('in_progress');
    });

    it('shows scoped and fallback errors for failed start attempts', async () => {
        const { root, form, error, status } = createPage();

        await submitOrderStartForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(409, { message: 'Status conflict.' })),
        });
        expect(error.textContent).toBe('Status conflict.');
        expect(error.hidden).toBe(false);
        expect(status.textContent).toBe('arrived');

        await submitOrderStartForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(409, null)),
        });
        expect(error.textContent).toBe('Order already changed.');

        await submitOrderStartForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(403, {})),
        });
        expect(error.textContent).toBe('Forbidden start.');

        await submitOrderStartForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(419, {})),
        });
        expect(error.textContent).toBe('Сессия истекла. Пожалуйста, перезагрузите страницу и попробуйте снова.');

        await submitOrderStartForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(500, null)),
        });
        expect(error.textContent).toBe('Не удалось начать поездку.');

        const network = await submitOrderStartForm(form, {
            root,
            fetchImpl: vi.fn().mockRejectedValue(new Error('offline')),
        });
        expect(network.networkError).toBe(true);
        expect(error.textContent).toBe('Network down.');

        showStartError(form, '', root);
        expect(error.hidden).toBe(true);

        const fallbackError = new FakeElement({ attributes: { 'data-order-start-error': '' }, hidden: true });
        const fallbackRoot = new FakeRoot([fallbackError]);
        showStartError(new FakeRoot([]), 'Fallback', fallbackRoot);
        expect(fallbackError.textContent).toBe('Fallback');

        const noErrorForm = {
            action: '',
            getAttribute: () => null,
        };
        const fallbackResult = await submitOrderStartForm(noErrorForm, {
            root: new FakeRoot([]),
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(500, null)),
        });
        expect(fallbackResult.status).toBe(500);
    });

    it('resolves form URLs from order id, action and fallback safely', async () => {
        const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { status: 'in_progress' }));
        const formWithAction = {
            action: '',
            getAttribute: (name) => (name === 'action' ? '/from/action' : null),
        };

        await submitOrderStartForm(formWithAction, {
            root: new FakeRoot([]),
            fetchImpl,
        });
        expect(fetchImpl.mock.calls[0][0]).toBe('/from/action');

        const formWithActionProperty = {
            action: '/from/property',
            getAttribute: () => null,
        };

        await submitOrderStartForm(formWithActionProperty, {
            root: new FakeRoot([]),
            fetchImpl,
        });
        expect(fetchImpl.mock.calls[1][0]).toBe('/from/property');

        const formWithId = {
            action: '',
            getAttribute: (name) => (name === 'data-order-id' ? '7' : null),
        };

        await submitOrderStartForm(formWithId, {
            root: new FakeRoot([]),
            fetchImpl,
        });
        expect(fetchImpl.mock.calls[2][0]).toBe('/driver/orders/7/start');

        const bareForm = {
            action: '',
            getAttribute: () => null,
        };

        await submitOrderStartForm(bareForm, {
            root: new FakeRoot([]),
            fetchImpl,
            orderId: 9,
        });
        expect(fetchImpl.mock.calls[3][0]).toBe('/driver/orders/9/start');
    });

    it('wires submit listeners with preventDefault, posts on submit and ignores duplicate submits', async () => {
        const { root, form, status } = createPage();
        let resolveFetch;
        const fetchImpl = vi.fn().mockReturnValue(new Promise((resolve) => {
            resolveFetch = resolve;
        }));
        const location = { assign: vi.fn() };
        const onStarted = vi.fn();

        initOrderStartForms(root, { fetchImpl, location, onStarted });

        const event = form.dispatchSubmit();
        expect(event.prevented).toBe(true);
        form.dispatchSubmit();
        expect(fetchImpl).toHaveBeenCalledTimes(1);

        resolveFetch(jsonResponse(200, { status: 'in_progress' }));
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(status.textContent).toBe('in_progress');
        expect(onStarted).toHaveBeenCalledTimes(1);
        expect(fetchImpl.mock.calls[0][1].headers).toEqual({
            Accept: 'application/json',
            'X-CSRF-TOKEN': 'meta-csrf-token',
        });

        expect(() => initOrderStartForms(null)).not.toThrow();
        expect(() => initOrderStartForms({})).not.toThrow();
    });

    it('shows the complete form after successful start', async () => {
        const { root, form, status, error, button, arriveForm } = createPage();

        const result = await submitOrderStartForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(200, { status: 'in_progress' })),
        });

        expect(result.ok).toBe(true);
        expect(status.textContent).toBe('in_progress');
        expect(form.hidden).toBe(true);
        expect(arriveForm.hidden).toBe(true);
        expect(error.hidden).toBe(true);

        // After successful start, the complete form should be shown and button enabled
        const completeForm = root.querySelector('[data-order-complete-form]');
        const completeButton = root.querySelector('[data-order-complete-button]');

        expect(completeForm).not.toBeNull();
        expect(completeForm.hidden).toBe(false);
        expect(completeButton).not.toBeNull();
        expect(completeButton.disabled).toBe(false);
        expect(status.textContent).toBe('in_progress');
    });
});
