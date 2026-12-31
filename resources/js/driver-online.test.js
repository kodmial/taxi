import { describe, expect, it, vi } from 'vitest';
import {
    DRIVER_PROFILE_ERROR_CODE,
    DRIVER_PROFILE_PATH,
    DRIVER_PROFILE_REQUIRED_MESSAGE,
    applyOnlineState,
    initDriverOnlineForms,
    isProfileRequiredError,
    readCsrfToken,
    redirectToLogin,
    resolveDriverProfileUrl,
    showOnlineError,
    submitDriverOnlineForm,
} from './driver-online.js';

class FakeElement {
    constructor(options = {}) {
        this.tagName = options.tagName || '';
        this.attributes = new Map(Object.entries(options.attributes || {}));
        this.action = options.action || '';
        this.hidden = Boolean(options.hidden);
        this.textContent = options.textContent || '';
        this.disabled = false;
        this.listeners = new Map();
        this.children = options.children || [];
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

    querySelector(selector) {
        if (selector === 'button[type="submit"]') {
            return this.children.find((child) => child.tagName === 'button') || null;
        }

        return null;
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

function createPage({ state = 'offline' } = {}) {
    const meta = new FakeElement({
        tagName: 'meta',
        attributes: { name: 'csrf-token', content: 'meta-csrf-token' },
    });
    const stateElement = new FakeElement({
        attributes: {
            'data-driver-online-state': state,
            'data-online-label': 'Online',
            'data-offline-label': 'Offline',
        },
        textContent: state === 'online' ? 'Online' : 'Offline',
    });
    const errorElement = new FakeElement({
        attributes: { 'data-driver-online-error': '' },
        hidden: true,
    });
    const onlineButton = { tagName: 'button' };
    const offlineButton = { tagName: 'button' };
    const onlineForm = new FakeElement({
        action: 'http://localhost/driver/online',
        attributes: {
            'data-driver-online-form': 'online',
            'data-network-error': 'Offline network error.',
            'data-error-409': 'Driver has an active order.',
            'data-generic-error': 'Could not save state.',
        },
        children: [onlineButton],
        hidden: state === 'online',
    });
    const offlineForm = new FakeElement({
        action: 'http://localhost/driver/offline',
        attributes: {
            'data-driver-online-form': 'offline',
            'data-network-error': 'Offline network error.',
            'data-error-409': 'Driver has an active order.',
            'data-generic-error': 'Could not save state.',
        },
        children: [offlineButton],
        hidden: state === 'offline',
    });
    const root = new FakeRoot([meta, stateElement, errorElement, onlineForm, offlineForm]);

    return { root, meta, stateElement, errorElement, onlineForm, offlineForm, onlineButton, offlineButton };
}

describe('driver online csrf and fetch contract', () => {
    it('reads the csrf token from the layout meta tag', () => {
        const { root, meta } = createPage();

        expect(readCsrfToken(root)).toBe('meta-csrf-token');
        expect(readCsrfToken(new FakeRoot([]))).toBe('');

        meta.setAttribute('content', 'updated-token');
        expect(readCsrfToken(root)).toBe('updated-token');
    });

    it('sends JSON accept and CSRF headers and updates the online state', async () => {
        const page = createPage({ state: 'offline' });
        const fetchImpl = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: vi.fn().mockResolvedValue({ is_online: true }),
        });

        const result = await submitDriverOnlineForm(page.onlineForm, {
            root: page.root,
            fetchImpl,
            body: 'form-body',
            location: { assign: vi.fn() },
        });

        expect(fetchImpl).toHaveBeenCalledWith('http://localhost/driver/online', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                Accept: 'application/json',
                'X-CSRF-TOKEN': 'meta-csrf-token',
            },
            body: 'form-body',
        });
        expect(result).toEqual({ ok: true, status: 200, payload: { is_online: true } });
        expect(page.stateElement.getAttribute('data-driver-online-state')).toBe('online');
        expect(page.stateElement.textContent).toBe('Online');
        expect(page.onlineForm.hidden).toBe(true);
        expect(page.offlineForm.hidden).toBe(false);
        expect(page.onlineButton.disabled).toBe(true);
        expect(page.offlineButton.disabled).toBe(false);
        expect(page.errorElement.hidden).toBe(true);
        expect(page.errorElement.textContent).toBe('');
    });

    it('applies explicit false payloads and supports offline transitions', async () => {
        const page = createPage({ state: 'online' });
        const fetchImpl = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: vi.fn().mockResolvedValue({ is_online: false }),
        });

        const result = await submitDriverOnlineForm(page.offlineForm, {
            root: page.root,
            fetchImpl,
            body: 'form-body',
            location: { assign: vi.fn() },
        });

        expect(result.ok).toBe(true);
        expect(page.stateElement.getAttribute('data-driver-online-state')).toBe('offline');
        expect(page.stateElement.textContent).toBe('Offline');
        expect(page.onlineForm.hidden).toBe(false);
        expect(page.offlineForm.hidden).toBe(true);
    });

    it('falls back to the requested state when a successful response has no JSON body', async () => {
        const page = createPage({ state: 'offline' });
        const fetchImpl = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: vi.fn().mockRejectedValue(new Error('no body')),
        });

        const result = await submitDriverOnlineForm(page.offlineForm, {
            root: page.root,
            fetchImpl,
            body: 'form-body',
            location: { assign: vi.fn() },
        });

        expect(result.ok).toBe(true);
        expect(page.stateElement.getAttribute('data-driver-online-state')).toBe('offline');
    });

    it('redirects to login on unauthorized responses', async () => {
        const page = createPage();
        const location = { assign: vi.fn() };
        const fetchImpl = vi.fn().mockResolvedValue({
            ok: false,
            status: 401,
            json: vi.fn().mockResolvedValue({ message: 'Unauthenticated.' }),
        });

        const result = await submitDriverOnlineForm(page.onlineForm, {
            root: page.root,
            fetchImpl,
            body: 'form-body',
            location,
        });

        expect(result.ok).toBe(false);
        expect(result.status).toBe(401);
        expect(location.assign).toHaveBeenCalledWith('/login');
        expect(page.errorElement.textContent).toBe('Unauthenticated.');
    });

    it('shows status-specific and network errors without changing state', async () => {
        const page = createPage({ state: 'online' });
        const fetchImpl = vi.fn().mockResolvedValue({
            ok: false,
            status: 409,
            json: vi.fn().mockResolvedValue({ message: '' }),
        });

        const conflict = await submitDriverOnlineForm(page.offlineForm, {
            root: page.root,
            fetchImpl,
            body: 'form-body',
            location: { assign: vi.fn() },
        });

        expect(conflict.status).toBe(409);
        expect(page.errorElement.getAttribute('role')).toBe('alert');
        expect(page.errorElement.hidden).toBe(false);
        expect(page.errorElement.textContent).toBe('Driver has an active order.');
        expect(profileLinkOf(page.errorElement)).toBeNull();
        expect(page.stateElement.getAttribute('data-driver-online-state')).toBe('online');

        const networkForm = page.offlineForm;
        const network = await submitDriverOnlineForm(networkForm, {
            root: page.root,
            fetchImpl: vi.fn().mockRejectedValue(new Error('network down')),
            body: 'form-body',
            location: { assign: vi.fn() },
        });

        expect(network).toEqual({ ok: false, status: 0, payload: null });
        expect(page.errorElement.textContent).toBe('Offline network error.');

        const generic = await submitDriverOnlineForm(page.onlineForm, {
            root: page.root,
            fetchImpl: vi.fn().mockResolvedValue({
                ok: false,
                status: 500,
                json: vi.fn().mockResolvedValue(null),
            }),
            body: 'form-body',
            location: { assign: vi.fn() },
        });

        expect(generic.status).toBe(500);
        expect(page.errorElement.textContent).toBe('Could not save state.');
    });

    it('handles missing UI elements and redirect fallbacks safely', () => {
        const root = new FakeRoot([]);

        expect(() => showOnlineError(root, 'ignored')).not.toThrow();
        expect(() => applyOnlineState(root, true)).not.toThrow();

        const hrefLocation = {};
        redirectToLogin(hrefLocation);
        expect(hrefLocation.href).toBe('/login');
        expect(() => redirectToLogin(null)).not.toThrow();
    });

    it('wires submit listeners with preventDefault and fetch submission', async () => {
        const page = createPage({ state: 'offline' });
        const fetchImpl = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: vi.fn().mockResolvedValue({ is_online: true }),
        });

        initDriverOnlineForms(page.root, {
            fetchImpl,
            body: 'form-body',
            location: { assign: vi.fn() },
        });

        const event = page.onlineForm.dispatchSubmit();
        expect(event.prevented).toBe(true);

        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(page.stateElement.getAttribute('data-driver-online-state')).toBe('online');
    });
});

function profileConflict(payload = {}) {
    return {
        ok: false,
        status: 409,
        json: vi.fn().mockResolvedValue({
            message: 'Your vehicle profile is incomplete. Fill in the car model, color, and number before going online.',
            code: DRIVER_PROFILE_ERROR_CODE,
            ...payload,
        }),
    };
}

function profileLinkOf(element) {
    return (element.children || []).find((child) => child.tagName === 'a') || null;
}

describe('driver online vehicle profile requirement', () => {
    it('shows the profile-required 409 message with an explicit profile link', async () => {
        const page = createPage({ state: 'offline' });
        const location = { assign: vi.fn() };
        const fetchImpl = vi.fn().mockResolvedValue(profileConflict());

        const result = await submitDriverOnlineForm(page.onlineForm, {
            root: page.root,
            fetchImpl,
            body: 'form-body',
            location,
        });

        expect(result).toEqual({
            ok: false,
            status: 409,
            payload: {
                message: 'Your vehicle profile is incomplete. Fill in the car model, color, and number before going online.',
                code: DRIVER_PROFILE_ERROR_CODE,
            },
        });
        expect(page.errorElement.hidden).toBe(false);
        expect(page.errorElement.getAttribute('role')).toBe('alert');
        expect(page.errorElement.textContent).toBe(
            'Your vehicle profile is incomplete. Fill in the car model, color, and number before going online.',
        );

        const link = profileLinkOf(page.errorElement);
        expect(link).not.toBeNull();
        expect(link.getAttribute('href')).toBe(DRIVER_PROFILE_PATH);
        expect(link.getAttribute('data-driver-profile-cta')).toBe('');
        expect(link.textContent).toBe('Открыть профиль водителя');

        expect(page.stateElement.getAttribute('data-driver-online-state')).toBe('offline');
        expect(page.onlineForm.hidden).toBe(false);
        expect(page.offlineForm.hidden).toBe(true);
        expect(location.assign).not.toHaveBeenCalled();
    });

    it('takes the profile link href from the existing driver profile link', async () => {
        const page = createPage({ state: 'offline' });
        page.root.elements.push(new FakeElement({
            tagName: 'a',
            attributes: { 'data-driver-profile-link': '', href: '/driver/profile?from=online' },
        }));
        const fetchImpl = vi.fn().mockResolvedValue(profileConflict());

        await submitDriverOnlineForm(page.onlineForm, {
            root: page.root,
            fetchImpl,
            body: 'form-body',
            location: { assign: vi.fn() },
        });

        expect(profileLinkOf(page.errorElement).getAttribute('href')).toBe('/driver/profile?from=online');
    });

    it('falls back to the default profile message when the 409 body has no message', async () => {
        const page = createPage({ state: 'offline' });
        const fetchImpl = vi.fn().mockResolvedValue({
            ok: false,
            status: 409,
            json: vi.fn().mockResolvedValue({ code: DRIVER_PROFILE_ERROR_CODE }),
        });

        const result = await submitDriverOnlineForm(page.onlineForm, {
            root: page.root,
            fetchImpl,
            body: 'form-body',
            location: { assign: vi.fn() },
        });

        expect(result.payload).toEqual({ code: DRIVER_PROFILE_ERROR_CODE });
        expect(page.errorElement.textContent).toBe(DRIVER_PROFILE_REQUIRED_MESSAGE);
        expect(profileLinkOf(page.errorElement)).not.toBeNull();
    });

    it('keeps regular conflicts, network errors, and successful states link-free', async () => {
        const page = createPage({ state: 'online' });

        const conflict = await submitDriverOnlineForm(page.offlineForm, {
            root: page.root,
            fetchImpl: vi.fn().mockResolvedValue({
                ok: false,
                status: 409,
                json: vi.fn().mockResolvedValue({ message: 'Driver has an active order.' }),
            }),
            body: 'form-body',
            location: { assign: vi.fn() },
        });

        expect(conflict.status).toBe(409);
        expect(page.errorElement.textContent).toBe('Driver has an active order.');
        expect(profileLinkOf(page.errorElement)).toBeNull();

        const network = await submitDriverOnlineForm(page.offlineForm, {
            root: page.root,
            fetchImpl: vi.fn().mockRejectedValue(new Error('offline')),
            body: 'form-body',
            location: { assign: vi.fn() },
        });

        expect(network).toEqual({ ok: false, status: 0, payload: null });
        expect(page.errorElement.textContent).toBe('Offline network error.');
        expect(profileLinkOf(page.errorElement)).toBeNull();

        const cleared = await submitDriverOnlineForm(page.offlineForm, {
            root: page.root,
            fetchImpl: vi.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: vi.fn().mockResolvedValue({ is_online: false }),
            }),
            body: 'form-body',
            location: { assign: vi.fn() },
        });

        expect(cleared.ok).toBe(true);
        expect(page.errorElement.hidden).toBe(true);
        expect(page.errorElement.textContent).toBe('');
    });

    it('resolves the profile url and recognizes the profile error code', () => {
        expect(resolveDriverProfileUrl(new FakeRoot([]))).toBe(DRIVER_PROFILE_PATH);
        expect(resolveDriverProfileUrl(null)).toBe(DRIVER_PROFILE_PATH);
        expect(resolveDriverProfileUrl(undefined)).toBe(DRIVER_PROFILE_PATH);

        const emptyHref = new FakeElement({
            tagName: 'a',
            attributes: { 'data-driver-profile-link': '', href: '#' },
        });
        expect(resolveDriverProfileUrl(new FakeRoot([emptyHref]))).toBe(DRIVER_PROFILE_PATH);

        const link = new FakeElement({
            tagName: 'a',
            attributes: { 'data-driver-profile-link': '', href: '/driver/profile' },
        });
        expect(resolveDriverProfileUrl(new FakeRoot([link]))).toBe('/driver/profile');

        expect(isProfileRequiredError(409, { code: DRIVER_PROFILE_ERROR_CODE })).toBe(true);
        expect(isProfileRequiredError(409, { message: 'Conflict' })).toBe(false);
        expect(isProfileRequiredError(500, { code: DRIVER_PROFILE_ERROR_CODE })).toBe(false);
        expect(isProfileRequiredError(409, null)).toBe(false);
    });

    it('renders profile errors safely when DOM APIs are unavailable', () => {
        expect(() => showOnlineError(null, 'message')).not.toThrow();
        expect(() => showOnlineError(new FakeRoot([]), 'message', { profileUrl: DRIVER_PROFILE_PATH })).not.toThrow();

        const bareRoot = {
            querySelector: () => ({ setAttribute() {} }),
        };

        expect(() => showOnlineError(bareRoot, 'message', { profileUrl: DRIVER_PROFILE_PATH })).not.toThrow();
        expect(() => showOnlineError(bareRoot, '')).not.toThrow();
    });
});
