export const DRIVER_ACTIVE_ORDER_PATH = '/driver/orders/active';

function resolveLocation(location) {
    if (location !== undefined) {
        return location;
    }

    return globalThis.window?.location ?? globalThis.location ?? null;
}

export function redirectToActiveOrder(location = resolveLocation()) {
    if (!location) {
        return false;
    }

    if (typeof location.assign === 'function') {
        location.assign(DRIVER_ACTIVE_ORDER_PATH);
        return true;
    }

    try {
        location.href = DRIVER_ACTIVE_ORDER_PATH;
        return true;
    } catch {
        return false;
    }
}

export function redirectOnActiveOrder(order, location = resolveLocation()) {
    if (!order || typeof order !== 'object') {
        return false;
    }

    return redirectToActiveOrder(location);
}
