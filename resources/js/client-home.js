export const CLIENT_ACTIVE_ORDER_PATH = '/client/orders/active';
export const CLIENT_HOME_PATH = '/client';
export const ADDRESS_SUBMITTED_EVENT = 'taxi:address:submitted';
export const ADDRESS_REDIRECT_ATTRIBUTE = 'data-address-redirect-url';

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
        try {
            location.assign(path);

            return true;
        } catch {
            return false;
        }
    }

    try {
        location.href = path;

        return true;
    } catch {
        return false;
    }
}

export function redirectToActiveOrder(location = resolveLocation()) {
    return redirectToPath(CLIENT_ACTIVE_ORDER_PATH, location);
}

export function redirectToClientHome(location = resolveLocation(), path = CLIENT_HOME_PATH) {
    const target = typeof path === 'string' && path.trim() !== '' ? path : CLIENT_HOME_PATH;

    return redirectToPath(target, location);
}

export function redirectOnActiveOrder(order, location = resolveLocation()) {
    if (!order || typeof order !== 'object') {
        return false;
    }

    return redirectToActiveOrder(location);
}

export const redirectToClientActiveOrder = redirectToActiveOrder;
export const redirectOnClientActiveOrder = redirectOnActiveOrder;
export const redirectClientToHome = redirectToClientHome;

function matchesClientHome(element) {
    if (!element) {
        return false;
    }

    if (typeof element.matches === 'function') {
        try {
            if (element.matches('[data-client-home]')) {
                return true;
            }
        } catch {
            // Fall through to attribute detection.
        }
    }

    if (typeof element.getAttribute === 'function') {
        try {
            return element.getAttribute('data-client-home') !== null;
        } catch {
            return false;
        }
    }

    return Boolean(element.hasAttribute?.('data-client-home'));
}

function resolveClientHome(root) {
    if (!root) {
        return null;
    }

    if (matchesClientHome(root)) {
        return root;
    }

    if (typeof root.closest === 'function') {
        try {
            const closest = root.closest('[data-client-home]');

            if (closest) {
                return closest;
            }
        } catch {
            // Fall through to query lookup.
        }
    }

    if (typeof root.querySelector === 'function') {
        try {
            return root.querySelector('[data-client-home]');
        } catch {
            return null;
        }
    }

    return null;
}

function findAddressForms(home) {
    if (!home) {
        return [];
    }

    if (typeof home.querySelectorAll === 'function') {
        try {
            const forms = Array.from(home.querySelectorAll('[data-address-form]'));

            if (forms.length > 0) {
                return forms;
            }
        } catch {
            // Fall through to single query lookup.
        }
    }

    if (typeof home.querySelector === 'function') {
        try {
            const form = home.querySelector('[data-address-form]');

            return form ? [form] : [];
        } catch {
            return [];
        }
    }

    return [];
}

function hasRedirectAttribute(form) {
    if (!form || typeof form.getAttribute !== 'function') {
        return false;
    }

    try {
        const value = form.getAttribute(ADDRESS_REDIRECT_ATTRIBUTE);

        return typeof value === 'string' && value.trim() !== '';
    } catch {
        return false;
    }
}

/**
 * Wire client home interactions: redirect to the active order after a
 * successful order form submission handled outside the address controller.
 */
export function initClientHome(root = typeof document !== 'undefined' ? document : null, options = {}) {
    if (!root) {
        return null;
    }

    const home = resolveClientHome(root);

    if (!home) {
        return null;
    }

    if (home.__clientHomeController) {
        return home.__clientHomeController;
    }

    const location = options.location ?? resolveLocation();
    const forms = findAddressForms(home);
    const bindings = [];
    const handler = () => {
        redirectOnActiveOrder({ active: true }, location);
    };

    forms.forEach((form) => {
        if (hasRedirectAttribute(form)) {
            return;
        }

        if (typeof form.addEventListener !== 'function') {
            return;
        }

        form.addEventListener(ADDRESS_SUBMITTED_EVENT, handler);
        bindings.push({ form, handler });
    });

    const controller = {
        home,
        forms,
        redirect(locationValue = location) {
            return redirectToActiveOrder(locationValue);
        },
        destroy() {
            bindings.forEach(({ form, handler: listener }) => {
                if (typeof form.removeEventListener === 'function') {
                    form.removeEventListener(ADDRESS_SUBMITTED_EVENT, listener);
                }
            });
            bindings.length = 0;
            delete home.__clientHomeController;

            return true;
        },
    };

    home.__clientHomeController = controller;

    return controller;
}
