import { describe, expect, it } from 'vitest';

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
}

function matchesSelector(element, selector) {
    return selector.split(',').some((rawPart) => {
        const part = rawPart.trim();

        if (!part) {
            return false;
        }

        if (part === '[data-sheet]:not([hidden])') {
            return element.hasAttribute('data-sheet') && !element.hidden;
        }

        const attributeMatch = part.match(/^\[([^\]]+)\]$/);
        if (attributeMatch) {
            return element.hasAttribute(attributeMatch[1]);
        }

        return false;
    });
}

class FakeElement {
    constructor(document, options = {}) {
        this.document = document;
        this.id = options.id || '';
        this.parent = null;
        this.children = [];
        this.focusables = options.focusables || [];
        this.attributes = new Map(Object.entries(options.attributes || {}));
        this.hidden = Boolean(options.hidden);
        this.tabIndex = options.tabIndex ?? 0;
        this.classList = new FakeClassList(options.classes || []);
        this.visibility = options.visibility || 'visible';
        this.rects = options.rects ?? [{}];
        this.isConnected = options.isConnected ?? true;
        this.focusCount = 0;
        document.allElements.push(this);
    }

    appendChild(child) {
        child.parent = this;
        child.isConnected = this.isConnected;
        this.children.push(child);
        return child;
    }

    hasAttribute(name) {
        if (name === 'hidden') {
            return this.hidden || this.attributes.has('hidden');
        }

        return this.attributes.has(name);
    }

    getAttribute(name) {
        return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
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

    querySelectorAll(selector) {
        if (selector.includes('a[href]')) {
            return this.focusables;
        }

        return this.children.flatMap((child) => [
            ...(matchesSelector(child, selector) ? [child] : []),
            ...child.querySelectorAll(selector),
        ]);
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

    getClientRects() {
        return this.rects;
    }

    focus() {
        this.focusCount += 1;
        this.document.activeElement = this;
    }

    remove() {
        if (this.parent) {
            this.parent.children = this.parent.children.filter((child) => child !== this);
            this.parent = null;
        }
        this.isConnected = false;
    }
}

class FakeDocument {
    constructor() {
        this.allElements = [];
        this.listeners = new Map();
        this.activeElement = null;
        this.body = new FakeElement(this, { id: 'body' });
    }

    addEventListener(type, listener) {
        const listeners = this.listeners.get(type) || [];
        listeners.push(listener);
        this.listeners.set(type, listeners);
    }

    querySelectorAll(selector) {
        return this.allElements.filter((element) => matchesSelector(element, selector));
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }

    getElementById(id) {
        return this.allElements.find((element) => element.id === id) || null;
    }

    dispatch(type, event) {
        (this.listeners.get(type) || []).forEach((listener) => listener(event));
    }
}

function clickEvent(target) {
    return {
        target,
        prevented: false,
        preventDefault() {
            this.prevented = true;
        },
    };
}

function keyEvent(key, options = {}) {
    return {
        key,
        shiftKey: Boolean(options.shiftKey),
        prevented: false,
        preventDefault() {
            this.prevented = true;
        },
    };
}

const document = new FakeDocument();
const trigger = new FakeElement(document, { id: 'trigger' });
document.body.appendChild(trigger);
document.activeElement = trigger;

const orderSheet = new FakeElement(document, {
    id: 'order-sheet',
    attributes: { 'data-sheet': '', 'data-sheet-dismissible': 'true' },
    hidden: true,
});
const orderToggle = new FakeElement(document, {
    id: 'order-toggle',
    attributes: { 'data-sheet-toggle': 'order-sheet' },
});
const orderFirst = new FakeElement(document, { id: 'order-first' });
const orderLast = new FakeElement(document, { id: 'order-last' });
orderFirst.parent = orderSheet;
orderLast.parent = orderSheet;
orderSheet.focusables = [orderFirst, orderLast];

const staticSheet = new FakeElement(document, {
    id: 'static-sheet',
    attributes: { 'data-sheet': '', 'data-sheet-dismissible': 'false' },
    hidden: true,
});
const staticToggle = new FakeElement(document, {
    id: 'static-toggle',
    attributes: { 'data-sheet-toggle': '', 'aria-controls': 'static-sheet' },
});
const staticClose = new FakeElement(document, {
    id: 'static-close',
    attributes: { 'data-sheet-close': '' },
});
staticSheet.appendChild(staticClose);

const initialSheet = new FakeElement(document, {
    id: 'initial-sheet',
    attributes: { 'data-sheet': '' },
    hidden: false,
});

const filterSheet = new FakeElement(document, {
    id: 'filter-sheet',
    attributes: { 'data-sheet': '' },
    hidden: true,
});
const filterToggle = new FakeElement(document, {
    id: 'filter-toggle',
    attributes: { 'data-sheet-toggle': 'filter-sheet' },
});
const hiddenFocusable = new FakeElement(document, { hidden: true });
const inertFocusable = new FakeElement(document, { attributes: { inert: '' } });
const zeroRectFocusable = new FakeElement(document, { rects: [] });
const invisibleFocusable = new FakeElement(document, { visibility: 'hidden' });
const negativeTabFocusable = new FakeElement(document, { tabIndex: -1 });
const validFocusable = new FakeElement(document, { id: 'valid-focusable' });
[hiddenFocusable, inertFocusable, zeroRectFocusable, invisibleFocusable, negativeTabFocusable, validFocusable]
    .forEach((element) => filterSheet.appendChild(element));
filterSheet.focusables = [
    hiddenFocusable,
    inertFocusable,
    zeroRectFocusable,
    invisibleFocusable,
    negativeTabFocusable,
    validFocusable,
];

const missingToggle = new FakeElement(document, {
    id: 'missing-toggle',
    attributes: { 'data-sheet-toggle': 'missing-sheet' },
});
const orphanClose = new FakeElement(document, { id: 'orphan-close', attributes: { 'data-sheet-close': '' } });
const flash = new FakeElement(document, { id: 'flash', attributes: { 'data-flash': 'success' } });
const flashDismiss = new FakeElement(document, { id: 'flash-dismiss', attributes: { 'data-flash-dismiss': '' } });
flash.appendChild(flashDismiss);
const orphanDismiss = new FakeElement(document, { id: 'orphan-dismiss', attributes: { 'data-flash-dismiss': '' } });
const ordinaryTarget = new FakeElement(document, { id: 'ordinary-target' });

document.body.appendChild(orderSheet);
document.body.appendChild(staticSheet);
document.body.appendChild(initialSheet);
document.body.appendChild(flash);
document.body.appendChild(ordinaryTarget);

globalThis.document = document;
globalThis.window = {
    getComputedStyle: (element) => ({ visibility: element.visibility }),
};

await import('./app.js');

function resetState() {
    [orderSheet, staticSheet, initialSheet, filterSheet].forEach((sheet) => {
        sheet.hidden = true;
        sheet.classList.add('hidden');
    });
    document.body.classList.remove('overflow-hidden');
    document.activeElement = trigger;
    if (!flash.parent) {
        document.body.appendChild(flash);
        flash.isConnected = true;
    }
}

function openOrderSheet() {
    document.dispatch('click', clickEvent(orderToggle));
}

describe('app sheet interactions', () => {
    it('initializes open sheets with accessibility state and locked scroll', () => {
        expect(initialSheet.getAttribute('aria-hidden')).toBe('false');
        expect(orderSheet.getAttribute('aria-hidden')).toBe('true');
        expect(document.body.classList.contains('overflow-hidden')).toBe(true);
        expect(document.activeElement).toBe(initialSheet);
    });

    it('opens and closes a sheet from a toggle and restores focus', () => {
        resetState();
        document.activeElement = trigger;

        const openEvent = clickEvent(orderToggle);
        document.dispatch('click', openEvent);

        expect(openEvent.prevented).toBe(true);
        expect(orderSheet.hidden).toBe(false);
        expect(orderSheet.classList.contains('hidden')).toBe(false);
        expect(orderSheet.getAttribute('aria-hidden')).toBe('false');
        expect(document.body.classList.contains('overflow-hidden')).toBe(true);
        expect(document.activeElement).toBe(orderFirst);

        const closeEvent = clickEvent(orderToggle);
        document.dispatch('click', closeEvent);

        expect(closeEvent.prevented).toBe(true);
        expect(orderSheet.hidden).toBe(true);
        expect(orderSheet.classList.contains('hidden')).toBe(true);
        expect(orderSheet.getAttribute('aria-hidden')).toBe('true');
        expect(document.body.classList.contains('overflow-hidden')).toBe(false);
        expect(document.activeElement).toBe(trigger);
    });

    it('uses aria-controls as a fallback target and closes from a sheet button', () => {
        resetState();
        document.activeElement = trigger;

        document.dispatch('click', clickEvent(staticToggle));
        expect(staticSheet.hidden).toBe(false);
        expect(document.activeElement).toBe(staticSheet);

        document.dispatch('click', clickEvent(staticClose));
        expect(staticSheet.hidden).toBe(true);
        expect(document.body.classList.contains('overflow-hidden')).toBe(false);
        expect(document.activeElement).toBe(trigger);
    });

    it('ignores a toggle whose target does not exist', () => {
        resetState();
        const event = clickEvent(missingToggle);

        document.dispatch('click', event);

        expect(event.prevented).toBe(false);
        expect(orderSheet.hidden).toBe(true);
    });

    it('closes dismissible sheets on Escape and keeps non-dismissible sheets open', () => {
        resetState();

        document.dispatch('click', clickEvent(staticToggle));
        expect(staticSheet.hidden).toBe(false);
        document.dispatch('keydown', keyEvent('Escape'));
        expect(staticSheet.hidden).toBe(false);
        expect(document.body.classList.contains('overflow-hidden')).toBe(true);
        document.dispatch('click', clickEvent(staticClose));

        openOrderSheet();
        document.dispatch('keydown', keyEvent('Escape'));
        expect(orderSheet.hidden).toBe(true);
        expect(document.body.classList.contains('overflow-hidden')).toBe(false);
    });

    it('dismisses flash messages and tolerates unrelated click targets', () => {
        resetState();

        document.dispatch('click', clickEvent(flashDismiss));
        expect(flash.parent).toBeNull();
        expect(flash.isConnected).toBe(false);

        expect(() => document.dispatch('click', clickEvent(orphanDismiss))).not.toThrow();
        expect(() => document.dispatch('click', clickEvent(ordinaryTarget))).not.toThrow();
        expect(() => document.dispatch('click', clickEvent(orphanClose))).not.toThrow();
    });

    it('traps Tab focus inside an open sheet and wraps at the edges', () => {
        resetState();
        openOrderSheet();
        expect(document.activeElement).toBe(orderFirst);

        const middleTab = keyEvent('Tab');
        document.dispatch('keydown', middleTab);
        expect(middleTab.prevented).toBe(false);

        const reverseFromFirst = keyEvent('Tab', { shiftKey: true });
        document.dispatch('keydown', reverseFromFirst);
        expect(reverseFromFirst.prevented).toBe(true);
        expect(document.activeElement).toBe(orderLast);

        document.activeElement = trigger;
        const reverseOutside = keyEvent('Tab', { shiftKey: true });
        document.dispatch('keydown', reverseOutside);
        expect(reverseOutside.prevented).toBe(true);
        expect(document.activeElement).toBe(orderLast);

        document.activeElement = trigger;
        const forwardOutside = keyEvent('Tab');
        document.dispatch('keydown', forwardOutside);
        expect(forwardOutside.prevented).toBe(true);
        expect(document.activeElement).toBe(orderFirst);

        document.activeElement = orderLast;
        const forwardFromLast = keyEvent('Tab');
        document.dispatch('keydown', forwardFromLast);
        expect(forwardFromLast.prevented).toBe(true);
        expect(document.activeElement).toBe(orderFirst);

        const otherKey = keyEvent('a');
        document.dispatch('keydown', otherKey);
        expect(otherKey.prevented).toBe(false);
    });

    it('focuses the sheet itself when it has no focusable children', () => {
        resetState();
        document.dispatch('click', clickEvent(staticToggle));
        const before = staticSheet.focusCount;

        const tab = keyEvent('Tab');
        document.dispatch('keydown', tab);

        expect(tab.prevented).toBe(true);
        expect(staticSheet.focusCount).toBe(before + 1);
        expect(document.activeElement).toBe(staticSheet);

        document.activeElement = trigger;
        const escapedOutside = keyEvent('Tab');
        document.dispatch('keydown', escapedOutside);
        expect(staticSheet.focusCount).toBe(before + 2);
        expect(document.activeElement).toBe(staticSheet);
    });

    it('ignores Tab when no sheet is open', () => {
        resetState();
        const tab = keyEvent('Tab');

        document.dispatch('keydown', tab);

        expect(tab.prevented).toBe(false);
    });

    it('filters hidden, inert, clipped, invisible and negative-tabindex elements', () => {
        resetState();

        document.dispatch('click', clickEvent(filterToggle));

        expect(filterSheet.hidden).toBe(false);
        expect(document.activeElement).toBe(validFocusable);
    });
});
