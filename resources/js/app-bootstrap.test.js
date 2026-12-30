import { afterAll, describe, expect, it, vi } from 'vitest';
import { ORDER_POLL_FIRST_DELAY_MS } from './order-polling.js';

class FakeClassList {
    constructor(initial = []) {
        this.classes = new Set(initial);
    }

    add(...names) {
        names.forEach((name) => this.classes.add(name));
    }

    remove(...names) {
        names.forEach((name) => this.classes.delete(name));
    }

    contains(name) {
        return this.classes.has(name);
    }

    toggle(name, force) {
        if (force === undefined) {
            if (this.classes.has(name)) {
                this.classes.delete(name);
                return false;
            }

            this.classes.add(name);
            return true;
        }

        if (force) {
            this.classes.add(name);
        } else {
            this.classes.delete(name);
        }

        return Boolean(force);
    }
}

function matchesSingleSelector(element, rawSelector) {
    let selector = rawSelector.trim();

    if (selector === '') {
        return false;
    }

    let requireVisible = false;

    if (selector.includes(':not([hidden])')) {
        selector = selector.replace(':not([hidden])', '');
        requireVisible = true;
    }

    const tagMatch = selector.match(/^([a-z0-9-]+)?/i);
    const tagName = tagMatch?.[1] ?? '';
    const attributePart = selector.slice(tagName.length);

    if (tagName && element.tagName !== tagName.toUpperCase()) {
        return false;
    }

    if (requireVisible && element.hidden) {
        return false;
    }

    if (attributePart.trim() === '') {
        return tagName !== '';
    }

    const attributes = [...attributePart.matchAll(/\[([^\]=]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g)];

    if (attributes.length === 0) {
        return false;
    }

    return attributes.every(([, name, doubleQuoted, singleQuoted, unquoted]) => {
        const expected = doubleQuoted ?? singleQuoted ?? unquoted;

        if (expected === undefined) {
            return element.hasAttribute(name);
        }

        return element.getAttribute(name) === expected;
    });
}

function matchesSelector(element, selector) {
    return selector.split(',').some((part) => matchesSingleSelector(element, part));
}

class FakeElement {
    constructor(tagName = 'div', options = {}) {
        this.tagName = tagName.toUpperCase();
        this.attributes = new Map(Object.entries(options.attributes || {}));
        this.children = [];
        this.parent = null;
        this.listeners = new Map();
        this.hidden = Boolean(options.hidden);
        this.disabled = Boolean(options.disabled);
        this.textContent = '';
        this.value = '';
        this.id = options.id || this.attributes.get('id') || '';
        this.classList = new FakeClassList();
        this.ownerDocument = options.ownerDocument || null;
        this.focusCount = 0;
    }

    getAttribute(name) {
        if (name === 'hidden') {
            return this.hidden ? '' : (this.attributes.has('hidden') ? this.attributes.get('hidden') : null);
        }

        return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));

        if (name === 'id') {
            this.id = String(value);
        }

        if (name === 'hidden') {
            this.hidden = true;
        }
    }

    removeAttribute(name) {
        this.attributes.delete(name);

        if (name === 'hidden') {
            this.hidden = false;
        }
    }

    hasAttribute(name) {
        if (name === 'hidden') {
            return this.hidden || this.attributes.has('hidden');
        }

        return this.attributes.has(name);
    }

    appendChild(child) {
        if (child.parent) {
            child.parent.children = child.parent.children.filter((entry) => entry !== child);
        }

        child.parent = this;
        child.ownerDocument = this.ownerDocument ?? this;
        this.children.push(child);

        return child;
    }

    replaceChildren(...children) {
        this.children = [];
        children.forEach((child) => this.appendChild(child));
    }

    remove() {
        if (this.parent) {
            this.parent.children = this.parent.children.filter((entry) => entry !== this);
            this.parent = null;
        }
    }

    matches(selector) {
        return matchesSelector(this, selector);
    }

    closest(selector) {
        let node = this;

        while (node) {
            if (node.matches?.(selector)) {
                return node;
            }

            node = node.parent;
        }

        return null;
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
        return this.querySelectorAll(selector)[0] ?? null;
    }

    addEventListener(type, listener) {
        const list = this.listeners.get(type) || [];
        list.push(listener);
        this.listeners.set(type, list);
    }

    removeEventListener(type, listener) {
        const list = this.listeners.get(type) || [];
        this.listeners.set(type, list.filter((entry) => entry !== listener));
    }

    dispatchEvent(event) {
        const payload = event || { type: '' };
        payload.target = payload.target || this;
        (this.listeners.get(payload.type) || []).forEach((listener) => listener(payload));

        return true;
    }

    focus() {
        this.focusCount += 1;

        if (this.ownerDocument) {
            this.ownerDocument.activeElement = this;
        }
    }

    getClientRects() {
        return this.hidden ? [] : [{}];
    }

    contains(node) {
        let current = node;

        while (current) {
            if (current === this) {
                return true;
            }

            current = current.parent;
        }

        return false;
    }
}

class FakeDocument extends FakeElement {
    constructor() {
        super('#document', { ownerDocument: null });
        this.ownerDocument = this;
        this.documentElement = new FakeElement('html', { ownerDocument: this });
        this.head = new FakeElement('head', { ownerDocument: this });
        this.body = new FakeElement('body', { ownerDocument: this });
        this.documentElement.appendChild(this.head);
        this.documentElement.appendChild(this.body);
        this.appendChild(this.documentElement);
        this.activeElement = this.body;

        const csrf = new FakeElement('meta', {
            ownerDocument: this,
            attributes: { name: 'csrf-token', content: 'csrf-token' },
        });
        this.head.appendChild(csrf);
    }

    createElement(tagName) {
        return new FakeElement(tagName, { ownerDocument: this });
    }

    getElementById(id) {
        return this.querySelectorAll('[id]').find((element) => element.getAttribute('id') === id) ?? null;
    }
}

const document = new FakeDocument();
const clientHome = document.createElement('div');
clientHome.setAttribute('data-client-home', '');
clientHome.setAttribute('data-location-track', '');
clientHome.setAttribute('data-order-poll', '');
clientHome.setAttribute('data-order-poll-state', 'idle');

const locationError = document.createElement('p');
locationError.setAttribute('data-location-error', '');
locationError.hidden = true;
clientHome.appendChild(locationError);

const addressForm = document.createElement('form');
addressForm.setAttribute('data-address-form', '');
addressForm.setAttribute('action', '/api/orders');
addressForm.setAttribute('data-address-endpoint', '/api/orders');
clientHome.appendChild(addressForm);
document.body.appendChild(clientHome);

const location = { assign: vi.fn() };
const windowListeners = new Map();
const fakeWindow = {
    location,
    CustomEvent: globalThis.CustomEvent,
    addEventListener(type, listener) {
        const list = windowListeners.get(type) || [];
        list.push(listener);
        windowListeners.set(type, list);
    },
    removeEventListener(type, listener) {
        const list = windowListeners.get(type) || [];
        windowListeners.set(type, list.filter((entry) => entry !== listener));
    },
    getComputedStyle: () => ({ visibility: 'visible' }),
};

const fetchMock = vi.fn();

vi.useFakeTimers();
vi.stubGlobal('document', document);
vi.stubGlobal('window', fakeWindow);
vi.stubGlobal('fetch', fetchMock);

await import('./app.js');

afterAll(async () => {
    clientHome.__orderPoller?.stop();
    addressForm.__taxiAddressController?.destroy();
    clientHome.__clientHomeController?.destroy();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('app bootstrap wiring', () => {
    it('initializes client home controllers and redirects after an implicit address submission', () => {
        expect(clientHome.__clientHomeController).toBeDefined();
        expect(addressForm.__taxiAddressController).toBeDefined();

        location.assign.mockClear();
        addressForm.dispatchEvent({
            type: 'taxi:address:submitted',
            detail: { payload: { id: 1 } },
        });

        expect(location.assign).toHaveBeenCalledWith('/client/orders/active');
    });

    it('starts order polling and redirects the client when an active order is returned', async () => {
        const poller = clientHome.__orderPoller;
        expect(poller).toBeDefined();
        expect(poller.isRunning()).toBe(true);

        location.assign.mockClear();
        fetchMock.mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                order: {
                    id: 42,
                    status: 'new',
                    pickup_address: 'Pickup',
                    destination_address: 'Destination',
                },
            }),
        });

        await vi.advanceTimersByTimeAsync(ORDER_POLL_FIRST_DELAY_MS);

        expect(fetchMock).toHaveBeenCalledWith('/api/orders/active', expect.objectContaining({
            method: 'GET',
            credentials: 'same-origin',
        }));
        expect(location.assign).toHaveBeenCalledWith('/client/orders/active');
        expect(clientHome.getAttribute('data-order-poll-state')).toBe('active');

        poller.stop();
    });
});
