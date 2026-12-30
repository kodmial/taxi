const PROFILE_FIELDS = ['car_model', 'car_color', 'car_number'];

function resolveElement(form, selector, name) {
    if (form && form.elements && typeof form.elements.namedItem === 'function') {
        const named = form.elements.namedItem(name);

        if (named) {
            return named;
        }
    }

    if (form && typeof form.querySelector === 'function') {
        return form.querySelector(selector);
    }

    return null;
}

export function getCsrfToken(root = typeof document !== 'undefined' ? document : null) {
    if (!root || typeof root.querySelector !== 'function') {
        return '';
    }

    const meta = root.querySelector('meta[name="csrf-token"]');

    return meta ? String(meta.getAttribute('content') || '') : '';
}

export function readProfilePayload(form) {
    return PROFILE_FIELDS.reduce((payload, field) => {
        const input = resolveElement(form, `[name="${field}"]`, field);
        const value = input ? input.value : '';

        payload[field] = typeof value === 'string' ? value : '';

        return payload;
    }, {});
}

export function profileRequestHeaders(token) {
    const headers = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
    };

    if (typeof token === 'string' && token.length > 0) {
        headers['X-CSRF-TOKEN'] = token;
    }

    return headers;
}

export function resolveProfileMethod(form) {
    const override = resolveElement(form, 'input[name="_method"]', '_method');
    const overrideMethod = override && override.value
        ? String(override.value).toUpperCase()
        : '';
    const formMethod = form && typeof form.getAttribute === 'function'
        ? form.getAttribute('method')
        : 'POST';
    const raw = overrideMethod && overrideMethod !== 'POST' ? overrideMethod : formMethod;
    const method = String(raw || 'POST').toUpperCase();

    return method === 'PUT' ? 'PUT' : 'POST';
}

export function setProfileFeedback(form, message, type = 'success') {
    if (!form || typeof form.querySelector !== 'function') {
        return;
    }

    const feedback = form.querySelector('[data-profile-feedback]');

    if (!feedback) {
        return;
    }

    feedback.textContent = message;
    feedback.classList.remove('hidden', 'text-red-700', 'text-green-700');
    feedback.classList.add(type === 'error' ? 'text-red-700' : 'text-green-700');
}

export function clearProfileFeedback(form) {
    if (!form || typeof form.querySelector !== 'function') {
        return;
    }

    const feedback = form.querySelector('[data-profile-feedback]');

    if (feedback) {
        feedback.textContent = '';
        feedback.classList.add('hidden');
    }
}

export function renderProfileErrors(form, errors) {
    if (!form || typeof form.querySelector !== 'function') {
        return;
    }

    const list = form.querySelector('[data-profile-errors]');

    if (!list) {
        return;
    }

    const messages = Object.values(errors || {}).flatMap((fieldErrors) => (
        Array.isArray(fieldErrors) ? fieldErrors : [fieldErrors]
    )).filter((message) => typeof message === 'string' && message.length > 0);

    if (typeof list.replaceChildren === 'function' && typeof document !== 'undefined') {
        list.replaceChildren();
    } else if ('textContent' in list) {
        list.textContent = '';
    }

    if (list.children && Array.isArray(list.children)) {
        list.children.length = 0;
    }

    messages.forEach((message) => {
        if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
            const item = document.createElement('li');
            item.textContent = message;
            list.appendChild(item);
        } else {
            const item = {
                textContent: message,
                classList: { add() {} },
            };
            if (typeof list.appendChild === 'function') {
                list.appendChild(item);
            } else if (Array.isArray(list.children)) {
                list.children.push(item);
            }
        }
    });

    list.classList.toggle('hidden', messages.length === 0);
}

export function clearProfileErrors(form) {
    renderProfileErrors(form, {});
}

function markFormAsUpdate(form) {
    const methodInput = resolveElement(form, 'input[name="_method"]', '_method');

    if (methodInput) {
        methodInput.value = 'PUT';
    }
}

const inFlightSubmissions = new WeakSet();
const submitButtonStates = new WeakMap();

function resolveSubmitButton(form) {
    if (!form || typeof form.querySelector !== 'function') {
        return null;
    }

    const selectors = [
        'button[type="submit"]',
        'button:not([type])',
        'input[type="submit"]',
        '[data-profile-submit]',
        '[type="submit"]',
        'button',
    ];

    for (const selector of selectors) {
        const button = form.querySelector(selector);

        if (button) {
            return button;
        }
    }

    return null;
}

function setFormSubmitting(form, submitting) {
    if (!form || typeof form !== 'object') {
        return;
    }

    if (typeof form.setAttribute === 'function') {
        form.setAttribute('aria-busy', submitting ? 'true' : 'false');
    }

    const button = resolveSubmitButton(form);

    if (!button) {
        return;
    }

    if (submitting) {
        if (!submitButtonStates.has(button)) {
            submitButtonStates.set(button, Boolean(button.disabled));
        }

        button.disabled = true;
    } else {
        button.disabled = submitButtonStates.has(button)
            ? submitButtonStates.get(button)
            : false;
        submitButtonStates.delete(button);
    }
}

export async function submitDriverProfileForm(form, options = {}) {
    const canTrack = form !== null && typeof form === 'object';

    if (canTrack && inFlightSubmissions.has(form)) {
        return { ok: false, status: 0, data: null };
    }

    if (canTrack) {
        inFlightSubmissions.add(form);
        setFormSubmitting(form, true);
    }

    try {
        const root = options.document || (typeof document !== 'undefined' ? document : null);
        const fetchImpl = options.fetch || (typeof globalThis.fetch === 'function'
            ? globalThis.fetch.bind(globalThis)
            : null);

        if (typeof fetchImpl !== 'function') {
            return { ok: false, status: 0, data: null };
        }

        const method = resolveProfileMethod(form);
        const action = form && typeof form.getAttribute === 'function'
            ? form.getAttribute('action') || '/driver/profile'
            : '/driver/profile';
        const token = options.csrfToken ?? getCsrfToken(root);

        let response;
        let data = null;

        try {
            response = await fetchImpl(action, {
                method,
                headers: profileRequestHeaders(token),
                body: JSON.stringify(readProfilePayload(form)),
                credentials: 'same-origin',
            });

            if (typeof response.json === 'function') {
                try {
                    data = await response.json();
                } catch {
                    data = null;
                }
            }
        } catch {
            clearProfileErrors(form);
            setProfileFeedback(form, 'Unable to save the profile. Please try again.', 'error');

            return { ok: false, status: 0, data: null };
        }

        const status = typeof response.status === 'number' ? response.status : 0;
        const ok = typeof response.ok === 'boolean' ? response.ok : status >= 200 && status < 300;

        if (ok) {
            if (method === 'POST') {
                markFormAsUpdate(form);
            }

            clearProfileErrors(form);
            setProfileFeedback(form, 'Vehicle profile saved.');
        } else if (status === 422 && data && data.errors) {
            clearProfileFeedback(form);
            renderProfileErrors(form, data.errors);
        } else {
            clearProfileErrors(form);
            setProfileFeedback(
                form,
                data && typeof data.message === 'string' && data.message.length > 0
                    ? data.message
                    : 'Unable to save the vehicle profile.',
                'error',
            );
        }

        return { ok, status, data };
    } finally {
        if (canTrack) {
            inFlightSubmissions.delete(form);
            setFormSubmitting(form, false);
        }
    }
}

export function initDriverProfileForms(root = typeof document !== 'undefined' ? document : null) {
    if (!root || typeof root.querySelectorAll !== 'function') {
        return [];
    }

    const forms = Array.from(root.querySelectorAll('[data-driver-profile-form]'));

    forms.forEach((form) => {
        if (form.getAttribute('data-driver-profile-bound') === 'true') {
            return;
        }

        form.setAttribute('data-driver-profile-bound', 'true');
        form.addEventListener('submit', (event) => {
            event.preventDefault();
            void submitDriverProfileForm(form);
        });
    });

    return forms;
}
