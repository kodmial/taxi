export const DRIVER_ACTIVE_ORDER_PATH = '/driver/orders/active';
export const DRIVER_HOME_PATH = '/driver';

function resolveLocation(location) {
    if (location !== undefined) {
        return location;
    }

    return globalThis.window?.location ?? globalThis.location ?? null;
}

function redirectToPath(path, location = resolveLocation()) {
    if (!location) {
        return false;
    }

    if (typeof location.assign === 'function') {
        location.assign(path);
        return true;
    }

    try {
        location.href = path;
        return true;
    } catch {
        return false;
    }
}

export function redirectToActiveOrder(location = resolveLocation()) {
    return redirectToPath(DRIVER_ACTIVE_ORDER_PATH, location);
}

export function redirectToDriverHome(location = resolveLocation(), path = DRIVER_HOME_PATH) {
    const target = typeof path === 'string' && path.trim() !== '' ? path : DRIVER_HOME_PATH;

    return redirectToPath(target, location);
}

export function redirectOnActiveOrder(order, location = resolveLocation()) {
    if (!order || typeof order !== 'object') {
        return false;
    }

    return redirectToActiveOrder(location);
}
