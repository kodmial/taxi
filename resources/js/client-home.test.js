import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    ADDRESS_REDIRECT_ATTRIBUTE,
    ADDRESS_SUBMITTED_EVENT,
    CLIENT_ACTIVE_ORDER_PATH,
    CLIENT_HOME_PATH,
    initClientHome,
    redirectClientToHome,
    redirectOnActiveOrder as redirectClientOnActiveOrder,
    redirectOnClientActiveOrder,
    redirectToActiveOrder,
    redirectToClientActiveOrder,
    redirectToClientHome,
} from './client-home.js';

class FakeElement {
    constructor(attributes = {}) {
        this.attributes = new Map(Object.entries(attributes));
        this.listeners = new Map();
        this.parent = null;
        this.children = [];
        this.__clientHomeController = undefined;
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
    }

    getAttribute(name) {
        return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    hasAttribute(name) {
        return this.attributes.has(name);
    }

    matches(selector) {
        if (selector === '[data-client-home]') {
            return this.getAttribute('data-client-home') !== null;
        }

        if (selector === '[data-address-form]') {
            return this.getAttribute('data-address-form') !== null;
        }

        return false;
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

    addEventListener(type, listener) {
        const list = this.listeners.get(type) || [];
        list.push(listener);
        this.listeners.set(type, list);
    }

    removeEventListener(type, listener) {
        const list = this.listeners.get(type) || [];
        this.listeners.set(type, list.filter((entry) => entry !== listener));
    }

    dispatch(type, event = {}) {
        (this.listeners.get(type) || []).forEach((listener) => listener(event));
    }

    listenerCount(type) {
        return (this.listeners.get(type) || []).length;
    }

    appendChild(child) {
        child.parent = this;
        this.children.push(child);

        return child;
    }

    querySelectorAll(selector) {
        const found = [];

        const visit = (node) => {
            node.children.forEach((child) => {
                if (child.matches(selector)) {
                    found.push(child);
                }

                visit(child);
            });
        };

        visit(this);

        return found;
    }

    querySelector(selector) {
        if (this.matches(selector)) {
            return this;
        }

        return this.querySelectorAll(selector)[0] || null;
    }
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('client home active order redirect', () => {
    it('redirects using location.assign and exposes the client active path', () => {
        const location = { assign: vi.fn() };

        expect(redirectClientOnActiveOrder({ id: 12, status: 'new' }, location)).toBe(true);
        expect(location.assign).toHaveBeenCalledWith(CLIENT_ACTIVE_ORDER_PATH);
        expect(CLIENT_ACTIVE_ORDER_PATH).toBe('/client/orders/active');
        expect(redirectToActiveOrder(location)).toBe(true);
        expect(redirectToClientActiveOrder).toBe(redirectToActiveOrder);
        expect(redirectOnClientActiveOrder).toBe(redirectClientOnActiveOrder);
    });

    it('supports locations without assign and ignores empty orders', () => {
        const location = {};

        expect(redirectToActiveOrder(location)).toBe(true);
        expect(location.href).toBe('/client/orders/active');

        const assign = vi.fn();
        expect(redirectClientOnActiveOrder(null, { assign })).toBe(false);
        expect(redirectClientOnActiveOrder(undefined, { assign })).toBe(false);
        expect(redirectClientOnActiveOrder('new', { assign })).toBe(false);
        expect(assign).not.toHaveBeenCalled();
    });

    it('handles missing, throwing and unwritable locations safely', () => {
        expect(redirectToActiveOrder(null)).toBe(false);

        const throwingAssign = {
            assign() {
                throw new Error('blocked');
            },
        };
        expect(redirectToActiveOrder(throwingAssign)).toBe(false);

        const brokenLocation = {};
        Object.defineProperty(brokenLocation, 'href', {
            set() {
                throw new Error('blocked');
            },
        });

        expect(redirectToActiveOrder(brokenLocation)).toBe(false);
    });

    it('resolves the browser location by default', () => {
        const windowAssign = vi.fn();
        vi.stubGlobal('window', { location: { assign: windowAssign } });

        expect(redirectClientOnActiveOrder({ id: 5 })).toBe(true);
        expect(windowAssign).toHaveBeenCalledWith('/client/orders/active');

        const globalLocationAssign = vi.fn();
        vi.stubGlobal('window', null);
        vi.stubGlobal('location', { assign: globalLocationAssign });

        expect(redirectToActiveOrder()).toBe(true);
        expect(globalLocationAssign).toHaveBeenCalledWith('/client/orders/active');
    });

    it('redirects clients back to the client home with a custom or fallback path', () => {
        const assign = vi.fn();

        expect(CLIENT_HOME_PATH).toBe('/client');
        expect(redirectToClientHome({ assign })).toBe(true);
        expect(assign).toHaveBeenLastCalledWith('/client');
        expect(redirectClientToHome).toBe(redirectToClientHome);

        expect(redirectToClientHome({ assign }, '/client/orders')).toBe(true);
        expect(assign).toHaveBeenLastCalledWith('/client/orders');

        expect(redirectToClientHome({ assign }, '   ')).toBe(true);
        expect(assign).toHaveBeenLastCalledWith('/client');

        const hrefLocation = {};
        expect(redirectToClientHome(hrefLocation)).toBe(true);
        expect(hrefLocation.href).toBe('/client');

        expect(redirectToClientHome(null)).toBe(false);

        const throwingLocation = {
            assign() {
                throw new Error('blocked');
            },
        };
        expect(redirectToClientHome(throwingLocation)).toBe(false);
    });
});

describe('client home initialization', () => {
    it('redirects when an address form without an explicit redirect submits', () => {
        const home = new FakeElement({ 'data-client-home': '' });
        const form = new FakeElement({ 'data-address-form': '' });
        const location = { assign: vi.fn() };
        home.appendChild(form);

        const controller = initClientHome(home, { location });

        expect(controller).not.toBeNull();
        expect(controller.forms).toEqual([form]);
        expect(initClientHome(home, { location })).toBe(controller);

        form.dispatch(ADDRESS_SUBMITTED_EVENT, { detail: { payload: { id: 1 } } });

        expect(location.assign).toHaveBeenCalledWith('/client/orders/active');

        expect(controller.redirect({ assign: vi.fn() })).toBe(true);
        expect(controller.destroy()).toBe(true);
        expect(form.listenerCount(ADDRESS_SUBMITTED_EVENT)).toBe(0);
        expect(home.__clientHomeController).toBeUndefined();
    });

    it('leaves forms with an explicit redirect attribute to the address controller', () => {
        const home = new FakeElement({ 'data-client-home': '' });
        const explicit = new FakeElement({
            'data-address-form': '',
            [ADDRESS_REDIRECT_ATTRIBUTE]: '/client/orders/active',
        });
        const implicit = new FakeElement({ 'data-address-form': '' });
        const location = { assign: vi.fn() };
        home.appendChild(explicit);
        home.appendChild(implicit);

        const controller = initClientHome(home, { location });

        expect(controller.forms).toHaveLength(2);
        expect(explicit.listenerCount(ADDRESS_SUBMITTED_EVENT)).toBe(0);
        expect(implicit.listenerCount(ADDRESS_SUBMITTED_EVENT)).toBe(1);

        explicit.dispatch(ADDRESS_SUBMITTED_EVENT);
        expect(location.assign).not.toHaveBeenCalled();

        implicit.dispatch(ADDRESS_SUBMITTED_EVENT);
        expect(location.assign).toHaveBeenCalledWith('/client/orders/active');

        controller.destroy();
    });

    it('finds the client home from nested nodes and single-query roots', () => {
        const home = new FakeElement({ 'data-client-home': '' });
        const form = new FakeElement({ 'data-address-form': '' });
        const nested = new FakeElement();
        home.appendChild(form);
        home.appendChild(nested);

        const fromChild = initClientHome(nested, { location: { assign: vi.fn() } });
        expect(fromChild.home).toBe(home);

        const singleQueryRoot = {
            querySelector: (selector) => (selector === '[data-client-home]' ? home : null),
        };
        expect(initClientHome(singleQueryRoot)).toBe(fromChild);
    });

    it('supports minimal roots and tolerates broken DOM lookups', () => {
        expect(initClientHome(null)).toBeNull();
        expect(initClientHome({})).toBeNull();

        const homeWithoutQuery = new FakeElement({ 'data-client-home': '' });
        const controller = initClientHome(homeWithoutQuery, { location: null });
        expect(controller.forms).toEqual([]);
        expect(controller.redirect()).toBe(false);
        controller.destroy();

        const brokenHome = {
            getAttribute() {
                throw new Error('broken');
            },
        };
        expect(initClientHome(brokenHome)).toBeNull();

        const throwingRoot = {
            closest() {
                throw new Error('broken');
            },
            querySelector() {
                throw new Error('broken');
            },
        };
        expect(initClientHome(throwingRoot)).toBeNull();

        const throwingHome = {
            matches: () => true,
            querySelectorAll() {
                throw new Error('broken');
            },
            querySelector() {
                throw new Error('broken');
            },
        };
        const throwingController = initClientHome(throwingHome);
        expect(throwingController.forms).toEqual([]);
        throwingController.destroy();

        const noListenerForm = new FakeElement({ 'data-address-form': '' });
        const unreadableForm = new FakeElement({ 'data-address-form': '' });
        unreadableForm.getAttribute = () => {
            throw new Error('broken');
        };
        const rootWithForms = {
            querySelectorAll: () => [noListenerForm, unreadableForm],
        };
        const rootWithMatches = {
            getAttribute: () => '',
            querySelectorAll: rootWithForms.querySelectorAll,
        };
        const resilient = initClientHome(rootWithMatches, { location: { assign: vi.fn() } });
        expect(resilient.forms).toEqual([noListenerForm, unreadableForm]);
        resilient.destroy();
    });
});
