import { DRIVER_ONLINE_CHANGE_EVENT, dispatchDriverEvent } from './driver-events.js';

const ONLINE = 'online';
const OFFLINE = 'offline';

function resolveLocation() {
    return globalThis.window?.location ?? globalThis.location;
}

function csrfRoots(root) {
    const candidates = [root, root?.ownerDocument];
    const globalDocument = typeof globalThis.document !== 'undefined' ? globalThis.document : null;
    const fallbackDocument = typeof document !== 'undefined' ? document : null;

    candidates.push(globalDocument, fallbackDocument);

    const roots = [];

    candidates.forEach((candidate) => {
        if (candidate && typeof candidate.querySelector === 'function' && !roots.includes(candidate)) {
            roots.push(candidate);
        }
    });

    return roots;
}

export function readCsrfToken(root = typeof document !== 'undefined' ? document : null) {
    for (const candidate of csrfRoots(root)) {
        try {
            const meta = candidate.querySelector('meta[name="csrf-token"]');

            if (meta) {
                return meta.getAttribute('content') ?? '';
            }
        } catch {
            // Try the next candidate root.
        }
    }

    return '';
}

export function refreshCsrfToken(root = typeof document !== 'undefined' ? document : null) {
    const token = readCsrfToken(root);
    const roots = csrfRoots(root);

    if (token !== '') {
        roots.forEach((candidate) => {
            if (typeof candidate.querySelectorAll !== 'function') {
                return;
            }

            let inputs = [];

            try {
                inputs = Array.from(candidate.querySelectorAll('input[name="_token"]'));
            } catch {
                inputs = [];
            }

            inputs.forEach((input) => {
                try {
                    input.value = token;
                    input.setAttribute?.('value', token);
                } catch {
                    // Ignore read-only or synthetic input elements.
                }
            });
        });
    }

    return token;
}

export function redirectToLogin(location = resolveLocation()) {
    if (!location) {
        return;
    }

    if (typeof location.assign === 'function') {
        location.assign('/login');
        return;
    }

    location.href = '/login';
}

export function applyOnlineState(root, isOnline) {
    const nextState = isOnline ? ONLINE : OFFLINE;
    const stateElement = root.querySelector('[data-driver-online-state]');

    if (stateElement) {
        stateElement.setAttribute('data-driver-online-state', nextState);
        const label = stateElement.getAttribute(`data-${nextState}-label`);

        if (label !== null) {
            stateElement.textContent = label;
        }
    }

    root.querySelectorAll('[data-driver-online-form]').forEach((form) => {
        const formState = form.getAttribute('data-driver-online-form');
        const active = formState !== nextState;
        form.hidden = !active;

        const button = form.querySelector?.('button[type="submit"]');
        if (button) {
            button.disabled = !active;
        }
    });

    dispatchDriverEvent(root, DRIVER_ONLINE_CHANGE_EVENT, { isOnline: Boolean(isOnline) });
}

export function showOnlineError(root, message) {
    const errorElement = root.querySelector('[data-driver-online-error]');

    if (!errorElement) {
        return;
    }

    errorElement.textContent = message;
    errorElement.hidden = message === '';
    errorElement.setAttribute('role', 'alert');
}

export async function submitDriverOnlineForm(form, options = {}) {
    const root = options.root ?? document;
    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    const location = options.location ?? resolveLocation();
    const token = options.token ?? readCsrfToken(root);
    const action = form.action || form.getAttribute?.('action') || '';
    const body = options.body ?? new FormData(form);

    let response;

    try {
        response = await fetchImpl(action, {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                Accept: 'application/json',
                'X-CSRF-TOKEN': token,
            },
            body,
        });
    } catch {
        showOnlineError(root, form.getAttribute?.('data-network-error') || 'Network error. Please try again.');

        return { ok: false, status: 0, payload: null };
    }

    let payload = null;

    try {
        payload = await response.json();
    } catch {
        payload = null;
    }

    if (response.status === 401) {
        redirectToLogin(location);
    }

    if (!response.ok) {
        const fallback = form.getAttribute?.(`data-error-${response.status}`)
            || form.getAttribute?.('data-generic-error')
            || 'Could not update online status.';
        showOnlineError(root, payload?.message || fallback);

        return { ok: false, status: response.status, payload };
    }

    showOnlineError(root, '');
    const requestedState = form.getAttribute?.('data-driver-online-form');
    const isOnline = typeof payload?.is_online === 'boolean'
        ? payload.is_online
        : requestedState === ONLINE;
    applyOnlineState(root, isOnline);

    return { ok: true, status: response.status, payload };
}

export function initDriverOnlineForms(root = document, options = {}) {
    root.querySelectorAll('[data-driver-online-form]').forEach((form) => {
        form.addEventListener('submit', (event) => {
            event.preventDefault();
            void submitDriverOnlineForm(form, { ...options, root });
        });
    });
}
