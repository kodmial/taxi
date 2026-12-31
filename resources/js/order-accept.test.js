import { describe, expect, it, vi } from 'vitest';
import { DRIVER_PROFILE_ERROR_CODE, DRIVER_PROFILE_PATH } from './driver-online.js';
import {
    ORDER_ACCEPT_ENDPOINT_PREFIX,
    ORDER_ACCEPT_MESSAGES,
    acceptHeaders,
    acceptOrder,
    initOrderAcceptForms,
    isProfileRequiredAcceptError,
    orderAcceptUrl,
    refreshCsrfToken,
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
        this.children = [];
        this.ownerDocument = options.ownerDocument || fakeDocument;
    }

    getAttribute(name) {
        return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
    }

    appendChild(child) {
        this.children.push(child);
        return child;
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

const fakeDocument = {
    createTextNode(text) {
        return { nodeType: 3, textContent: String(text) };
    },
    createElement(tagName) {
        const element = new FakeElement({ tagName: String(tagName).toLowerCase() });
        element.ownerDocument = fakeDocument;

        return element;
    },
};

function matchesSelector(element, selector) {
    if (selector === 'meta[name="csrf-token"]') {
        return element.tagName === 'meta' && element.getAttribute('name') === 'csrf-token';
    }

    if (selector === 'input[name="_token"]') {
        return element.tagName === 'input' && element.getAttribute('name') === '_token';
    }

    if (selector === 'button[type="submit"]') {
        return element.tagName === 'button' && element.getAttribute('type') === 'submit';
    }

    if (selector === 'button') {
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
    const tokenInput = new FakeElement({
        tagName: 'input',
        attributes: { name: '_token', value: 'meta-csrf-token' },
    });
    tokenInput.value = 'meta-csrf-token';
    const error = new FakeElement({ attributes: { 'data-order-accept-error': '' }, hidden: true });
    const button = new FakeElement({ tagName: 'button', attributes: { type: 'submit' } });
    const form = new FakeElement({
        action: '/api/orders/42/accept',
        attributes: {
            'data-order-accept-form': '',
            'data-order-id': '42',
            'data-error-403': 'No access to accept this order.',
            'data-error-409': 'Order already taken.',
            'data-error-419': 'Сессия истекла. Пожалуйста, перезагрузите страницу и попробуйте снова.',
            'data-error-422': 'Invalid accept request.',
            'data-generic-error': 'Не удалось принять заказ.',
            'data-network-error': 'Сетевая ошибка. Пожалуйста, попробуйте снова.',
            ...attributes,
        },
        elements: [tokenInput, button, error],
    });
    const root = new FakeRoot([meta, tokenInput, error, button, form]);

    return { meta, tokenInput, error, button, form, root };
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
        expect(profileLinkOf(error)).toBeNull();

        await submitOrderAcceptForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(500, null)),
            redirect: false,
        });
        expect(error.textContent).toBe('Не удалось принять заказ.');

        await submitOrderAcceptForm(form, {
            root,
            fetchImpl: vi.fn().mockRejectedValue(new Error('offline')),
            redirect: false,
        });
        expect(error.textContent).toBe('Сетевая ошибка. Пожалуйста, попробуйте снова.');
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

describe('accept order acceptance criteria', () => {
    it('refreshes the CSRF token from the current meta tag and shows a clear message on 419', async () => {
        const { root, meta, tokenInput, error, form } = createPage();
        const location = { assign: vi.fn() };
        const fetchImpl = vi.fn(async () => {
            meta.setAttribute('content', 'refreshed-csrf-token');
            return jsonResponse(419, { message: 'CSRF token mismatch.' });
        });

        const result = await submitOrderAcceptForm(form, {
            root,
            fetchImpl,
            location,
            redirect: false,
        });

        expect(result.status).toBe(419);
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(fetchImpl).toHaveBeenLastCalledWith('/api/orders/42/accept', expect.objectContaining({
            headers: {
                Accept: 'application/json',
                'X-CSRF-TOKEN': 'meta-csrf-token',
            },
        }));
        expect(error.hidden).toBe(false);
        expect(error.textContent).toBe('Сессия истекла. Пожалуйста, перезагрузите страницу и попробуйте снова.');
        expect(tokenInput.value).toBe('refreshed-csrf-token');
        expect(tokenInput.getAttribute('value')).toBe('refreshed-csrf-token');
        expect(location.assign).not.toHaveBeenCalled();

        expect(refreshCsrfToken(root)).toBe('refreshed-csrf-token');

        const retryFetch = vi.fn().mockResolvedValue(jsonResponse(200, { status: 'accepted' }));
        await submitOrderAcceptForm(form, {
            root,
            fetchImpl: retryFetch,
            location,
            redirect: false,
        });

        expect(retryFetch).toHaveBeenCalledWith('/api/orders/42/accept', expect.objectContaining({
            headers: {
                Accept: 'application/json',
                'X-CSRF-TOKEN': 'refreshed-csrf-token',
            },
        }));
    });

    it('shows clear 403 and 422 messages with status-specific fallbacks', async () => {
        const { root, error, form } = createPage();

        const forbidden = await submitOrderAcceptForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(403, null)),
            redirect: false,
        });
        expect(forbidden.status).toBe(403);
        expect(error.hidden).toBe(false);
        expect(error.textContent).toBe('No access to accept this order.');

        const invalid = await submitOrderAcceptForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(422, null)),
            redirect: false,
        });
        expect(invalid.status).toBe(422);
        expect(error.textContent).toBe('Invalid accept request.');

        const invalidWithErrors = await submitOrderAcceptForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(422, {
                message: '',
                errors: { payload: ['The request payload must be a JSON object.'] },
            })),
            redirect: false,
        });
        expect(invalidWithErrors.status).toBe(422);
        expect(error.textContent).toBe('The request payload must be a JSON object.');

        expect(ORDER_ACCEPT_MESSAGES[403]).toBeTruthy();
        expect(ORDER_ACCEPT_MESSAGES[409]).toBeTruthy();
        expect(ORDER_ACCEPT_MESSAGES[422]).toBeTruthy();
    });

    it('disables the accept button while the request is in flight and re-enables it after an error', async () => {
        const { root, form, button } = createPage();
        let resolveFetch;
        const fetchImpl = vi.fn().mockReturnValue(new Promise((resolve) => {
            resolveFetch = resolve;
        }));

        initOrderAcceptForms(root, { fetchImpl, location: { assign: vi.fn() }, redirect: false });
        form.dispatchSubmit();

        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(form.getAttribute('aria-busy')).toBe('true');
        expect(button.disabled).toBe(true);

        resolveFetch(jsonResponse(409, { message: 'Taken.' }));
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(form.getAttribute('aria-busy')).toBe('false');
        expect(button.disabled).toBe(false);
    });

    it('resets available-order polling and local DOM state on 401', async () => {
        const list = new FakeElement({
            attributes: { 'data-available-orders-list': '' },
            elements: [],
        });
        list.children = list.elements;
        list.textContent = 'existing order';
        const empty = new FakeElement({ attributes: { 'data-available-orders-empty': '' }, hidden: true });
        const panelError = new FakeElement({ attributes: { 'data-available-orders-accept-error': '' }, hidden: true });
        const panel = new FakeElement({
            attributes: {
                'data-available-orders': '',
                'data-available-orders-state': 'active',
            },
            elements: [list, empty, panelError],
        });
        const details = new FakeElement({ attributes: { 'data-order-details': '' } });
        const orderPanel = new FakeElement({
            attributes: { 'data-order-panel': '', 'data-order-state': 'active', 'data-order-id': '9' },
            elements: [details],
        });
        const stopAvailable = vi.fn();
        const clearAvailable = vi.fn();
        panel.__availableOrdersPoller = {
            isRunning: () => true,
            stop: stopAvailable,
            clear: clearAvailable,
            pollNow: vi.fn(),
        };
        const stopOrder = vi.fn();
        const orderRoot = new FakeElement({ attributes: { 'data-order-poll': '' } });
        orderRoot.__orderPoller = { stop: stopOrder };
        const meta = new FakeElement({
            tagName: 'meta',
            attributes: { name: 'csrf-token', content: 'token' },
        });
        const error = new FakeElement({ attributes: { 'data-order-accept-error': '' }, hidden: true });
        const form = new FakeElement({
            attributes: { 'data-order-accept-form': '', 'data-order-id': '1' },
            elements: [error],
        });
        const root = new FakeRoot([meta, panel, orderRoot, orderPanel, form]);
        const location = { assign: vi.fn() };

        const result = await submitOrderAcceptForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(401, { message: 'Unauthenticated.' })),
            location,
            redirect: false,
        });

        expect(result.status).toBe(401);
        expect(location.assign).toHaveBeenCalledWith('/login');
        expect(stopAvailable).toHaveBeenCalledWith({ reason: 'unauthorized', finalState: 'stopped' });
        expect(clearAvailable).toHaveBeenCalled();
        expect(stopOrder).toHaveBeenCalledWith({ reason: 'unauthorized', finalState: 'stopped' });
        expect(panel.getAttribute('data-available-orders-state')).toBe('stopped');
        expect(list.children).toHaveLength(0);
        expect(list.hidden).toBe(true);
        expect(error.hidden).toBe(true);
        expect(error.textContent).toBe('');
        expect(panelError.hidden).toBe(true);
        expect(orderPanel.getAttribute('data-order-state')).toBe('empty');
        expect(orderPanel.getAttribute('data-order-id')).toBe('');
    });
});

function profileConflict(payload = {}) {
    return jsonResponse(409, {
        message: 'Your vehicle profile is incomplete. Fill in the car model, color, and number before accepting an order.',
        code: DRIVER_PROFILE_ERROR_CODE,
        ...payload,
    });
}

function profileLinkOf(element) {
    return (element.children || []).find((child) => child.tagName === 'a') || null;
}

describe('accept order vehicle profile requirement', () => {
    it('shows the profile-required 409 message with an explicit profile link', async () => {
        const { root, form, error } = createPage();
        const panelError = new FakeElement({
            attributes: { 'data-available-orders-accept-error': '' },
            hidden: true,
        });
        root.elements.push(panelError);
        const location = { assign: vi.fn() };

        const result = await submitOrderAcceptForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(profileConflict()),
            location,
            redirect: false,
        });

        expect(result.status).toBe(409);
        expect(result.ok).toBe(false);
        expect(error.hidden).toBe(false);
        expect(error.getAttribute('role')).toBe('alert');
        expect(error.textContent).toBe(
            'Your vehicle profile is incomplete. Fill in the car model, color, and number before accepting an order.',
        );

        const link = profileLinkOf(error);
        expect(link).not.toBeNull();
        expect(link.getAttribute('href')).toBe(DRIVER_PROFILE_PATH);
        expect(link.getAttribute('data-driver-profile-cta')).toBe('');

        expect(panelError.hidden).toBe(false);
        expect(panelError.textContent).toBe(error.textContent);
        expect(profileLinkOf(panelError)).not.toBeNull();

        expect(location.assign).not.toHaveBeenCalled();
        expect(isProfileRequiredAcceptError(result)).toBe(true);
    });

    it('falls back to the profile message when the 409 body has no message', async () => {
        const { root, form, error } = createPage();

        await submitOrderAcceptForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(409, { code: DRIVER_PROFILE_ERROR_CODE })),
            redirect: false,
        });

        expect(error.textContent).toBe(ORDER_ACCEPT_MESSAGES.profile);
        expect(profileLinkOf(error)).not.toBeNull();
    });

    it('takes the profile link href from the existing driver profile link', async () => {
        const { root, form, error } = createPage();
        root.elements.push(new FakeElement({
            tagName: 'a',
            attributes: { 'data-driver-profile-link': '', href: '/driver/profile?from=accept' },
        }));

        await submitOrderAcceptForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(profileConflict()),
            redirect: false,
        });

        expect(profileLinkOf(error).getAttribute('href')).toBe('/driver/profile?from=accept');
    });

    it('keeps other accept errors free of profile links', async () => {
        const { root, form, error } = createPage();

        await submitOrderAcceptForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(409, { message: 'Taken by another driver.' })),
            redirect: false,
        });
        expect(error.textContent).toBe('Taken by another driver.');
        expect(profileLinkOf(error)).toBeNull();

        await submitOrderAcceptForm(form, {
            root,
            fetchImpl: vi.fn().mockResolvedValue(jsonResponse(403, null)),
            redirect: false,
        });
        expect(error.textContent).toBe('No access to accept this order.');
        expect(profileLinkOf(error)).toBeNull();

        await submitOrderAcceptForm(form, {
            root,
            fetchImpl: vi.fn().mockRejectedValue(new Error('offline')),
            redirect: false,
        });
        expect(error.textContent).toBe('Сетевая ошибка. Пожалуйста, попробуйте снова.');
        expect(profileLinkOf(error)).toBeNull();

        expect(isProfileRequiredAcceptError({ status: 409, payload: { message: 'Taken.' } })).toBe(false);
        expect(isProfileRequiredAcceptError({ status: 500, payload: { code: DRIVER_PROFILE_ERROR_CODE } })).toBe(false);
        expect(isProfileRequiredAcceptError({ status: 409, payload: null })).toBe(false);
        expect(isProfileRequiredAcceptError(null)).toBe(false);
    });

    it('shows the profile link safely when DOM APIs are unavailable', () => {
        expect(() => showAcceptError(null, 'message')).not.toThrow();
        expect(() => showAcceptError({}, 'message')).not.toThrow();
        expect(() => showAcceptError({ querySelectorAll: () => [{ setAttribute() {} }] }, 'message', null, {
            profileUrl: DRIVER_PROFILE_PATH,
        })).not.toThrow();
    });
});
