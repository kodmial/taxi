export const DRIVER_ONLINE_CHANGE_EVENT = 'driver:online-change';
export const DRIVER_ACTIVE_ORDER_EVENT = 'driver:active-order';
export const DRIVER_ORDER_ACCEPTED_EVENT = 'driver:order-accepted';
export const DRIVER_ORDER_ACCEPT_FAILED_EVENT = 'driver:order-accept-failed';

function createEvent(name, detail) {
    const EventConstructor =
        typeof globalThis.CustomEvent === 'function'
            ? globalThis.CustomEvent
            : (typeof globalThis.window?.CustomEvent === 'function'
                ? globalThis.window.CustomEvent
                : null);

    if (EventConstructor) {
        try {
            return new EventConstructor(name, { detail, bubbles: true });
        } catch {
            // Fall through to the plain event object.
        }
    }

    return { type: name, detail, bubbles: true };
}

export function dispatchDriverEvent(root, name, detail = {}) {
    const targets = [];
    const addTarget = (target) => {
        if (target && typeof target.dispatchEvent === 'function' && !targets.includes(target)) {
            targets.push(target);
        }
    };

    addTarget(root);
    addTarget(root?.defaultView);
    addTarget(root?.ownerDocument);

    if (targets.length === 0) {
        addTarget(globalThis.window);
        addTarget(globalThis.document);
    }

    const event = createEvent(name, detail);

    targets.forEach((target) => {
        try {
            target.dispatchEvent(event);
        } catch {
            // UI notifications must never break the calling flow.
        }
    });

    return targets.length > 0;
}
