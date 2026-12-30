import { describe, expect, it } from 'vitest';
import {
    clearProfileErrors,
    clearProfileFeedback,
    getCsrfToken,
    initDriverProfileForms,
    profileRequestHeaders,
    readProfilePayload,
    renderProfileErrors,
    resolveProfileMethod,
    setProfileFeedback,
    submitDriverProfileForm,
} from './driver-profile.js';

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

class FakeElement {
    constructor(options = {}) {
        this.attributes = new Map(Object.entries(options.attributes || {}));
        this.value = options.value ?? '';
        this.textContent = options.textContent ?? '';
        this.classList = new FakeClassList(options.classes || []);
        this.children = [];
        this.listeners = new Map();
        this.byName = new Map();
        if (options.name) {
            this.byName.set(options.name, this);
        }
        this.elements = {
            namedItem: (name) => this.byName.get(name) || null,
        };
    }

    getAttribute(name) {
        return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
    }

    addEventListener(type, listener) {
        const listeners = this.listeners.get(type) || [];
        listeners.push(listener);
        this.listeners.set(type, listeners);
    }

    listenerCount(type) {
        return (this.listeners.get(type) || []).length;
    }

    dispatch(type, event) {
        (this.listeners.get(type) || []).forEach((listener) => listener(event));
    }

    querySelector(selector) {
        const nameMatch = selector.match(/^\[?name="([^"]+)"\]?$/);
        if (nameMatch) {
            return this.byName.get(nameMatch[1]) || null;
        }

        const dataMatch = selector.match(/^\[(data-[a-z-]+)\]$/);
        if (dataMatch) {
            return this.children.find((child) => child.getAttribute(dataMatch[1]) !== null) || null;
        }

        const metaMatch = selector.match(/^meta\[name="([^"]+)"\]$/);
        if (metaMatch) {
            return this.children.find(
                (child) => child.tagName === 'meta' && child.getAttribute('name') === metaMatch[1],
            ) || null;
        }

        return null;
    }

    appendChild(child) {
        this.children.push(child);
        return child;
    }
}

function createProfileForm(options = {}) {
    const form = new FakeElement({
        attributes: {
            'data-driver-profile-form': '',
            action: options.action ?? '/driver/profile',
            method: options.method ?? 'POST',
        },
    });

    const fields = {
        car_model: new FakeElement({ name: 'car_model', value: options.car_model ?? 'Toyota Camry' }),
        car_color: new FakeElement({ name: 'car_color', value: options.car_color ?? 'White' }),
        car_number: new FakeElement({ name: 'car_number', value: options.car_number ?? 'A123BC' }),
        _method: new FakeElement({ name: '_method', value: options._method ?? 'POST' }),
    };

    Object.entries(fields).forEach(([name, field]) => {
        form.byName.set(name, field);
    });

    const feedback = new FakeElement({
        attributes: { 'data-profile-feedback': '' },
        classes: ['hidden'],
    });
    const errors = new FakeElement({
        attributes: { 'data-profile-errors': '' },
        classes: ['hidden'],
    });
    form.appendChild(feedback);
    form.appendChild(errors);
    form.feedback = feedback;
    form.errors = errors;
    form.fields = fields;

    return form;
}

function metaRoot(token) {
    return {
        querySelector(selector) {
            if (selector === 'meta[name="csrf-token"]') {
                return {
                    getAttribute: (name) => (name === 'content' ? token : null),
                };
            }

            return null;
        },
    };
}

function jsonResponse(status, data) {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => data,
    };
}

describe('driver profile helpers', () => {
    it('reads the CSRF token from the layout meta tag and tolerates missing roots', () => {
        expect(getCsrfToken(metaRoot('token-123'))).toBe('token-123');
        expect(getCsrfToken({ querySelector: () => null })).toBe('');
        expect(getCsrfToken({ querySelector: () => ({ getAttribute: () => null }) })).toBe('');
        expect(getCsrfToken({})).toBe('');
        expect(getCsrfToken(null)).toBe('');
        expect(getCsrfToken()).toBe('');
    });

    it('reads profile fields from named elements and falls back to selectors', () => {
        const form = createProfileForm({
            car_model: 'Kia Rio',
            car_color: 'Blue',
            car_number: 'B456CD',
        });

        expect(readProfilePayload(form)).toEqual({
            car_model: 'Kia Rio',
            car_color: 'Blue',
            car_number: 'B456CD',
        });

        const selectorForm = {
            querySelector: (selector) => {
                const map = {
                    '[name="car_model"]': { value: 'Model' },
                    '[name="car_color"]': { value: 42 },
                    '[name="car_number"]': { value: null },
                };
                return map[selector] || null;
            },
        };

        expect(readProfilePayload(selectorForm)).toEqual({
            car_model: 'Model',
            car_color: '',
            car_number: '',
        });
        expect(readProfilePayload(null)).toEqual({
            car_model: '',
            car_color: '',
            car_number: '',
        });
    });

    it('builds JSON request headers with the CSRF token when available', () => {
        expect(profileRequestHeaders('abc')).toEqual({
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'X-CSRF-TOKEN': 'abc',
        });

        expect(profileRequestHeaders('')).toEqual({
            Accept: 'application/json',
            'Content-Type': 'application/json',
        });
    });

    it('resolves POST and PUT methods from the form override or method attribute', () => {
        expect(resolveProfileMethod(createProfileForm())).toBe('POST');
        expect(resolveProfileMethod(createProfileForm({ _method: 'PUT' }))).toBe('PUT');
        expect(resolveProfileMethod(createProfileForm({ _method: 'put' }))).toBe('PUT');
        expect(resolveProfileMethod(createProfileForm({ _method: 'DELETE' }))).toBe('POST');
        expect(resolveProfileMethod(createProfileForm({ method: 'PUT' }))).toBe('PUT');
        expect(resolveProfileMethod(null)).toBe('POST');
    });

    it('updates feedback and field error lists accessibly', () => {
        const form = createProfileForm();

        setProfileFeedback(form, 'Saved.', 'success');
        expect(form.feedback.textContent).toBe('Saved.');
        expect(form.feedback.classList.contains('text-green-700')).toBe(true);
        expect(form.feedback.classList.contains('hidden')).toBe(false);

        setProfileFeedback(form, 'Failed.', 'error');
        expect(form.feedback.textContent).toBe('Failed.');
        expect(form.feedback.classList.contains('text-red-700')).toBe(true);

        clearProfileFeedback(form);
        expect(form.feedback.textContent).toBe('');
        expect(form.feedback.classList.contains('hidden')).toBe(true);

        renderProfileErrors(form, {
            car_model: ['Model is required.'],
            car_color: 'Color is invalid.',
            car_number: [],
        });
        expect(form.errors.classList.contains('hidden')).toBe(false);
        expect(form.errors.children.map((item) => item.textContent)).toEqual([
            'Model is required.',
            'Color is invalid.',
        ]);

        clearProfileErrors(form);
        expect(form.errors.children).toEqual([]);
        expect(form.errors.classList.contains('hidden')).toBe(true);

        expect(() => setProfileFeedback(null, 'No form')).not.toThrow();
        expect(() => clearProfileFeedback(null)).not.toThrow();
        expect(() => renderProfileErrors(null, {})).not.toThrow();
        expect(() => setProfileFeedback({ querySelector: () => null }, 'No feedback')).not.toThrow();
        expect(() => renderProfileErrors({ querySelector: () => null }, {})).not.toThrow();
    });
});

describe('driver profile submission', () => {
    it('posts JSON with Accept and CSRF headers and switches the form to update after success', async () => {
        const form = createProfileForm();
        const calls = [];
        const fetchMock = async (url, init) => {
            calls.push({ url, init });
            return jsonResponse(200, {
                profile: { car_model: 'Toyota Camry', car_color: 'White', car_number: 'A123BC' },
            });
        };

        const result = await submitDriverProfileForm(form, {
            fetch: fetchMock,
            document: metaRoot('csrf-123'),
        });

        expect(result).toEqual({
            ok: true,
            status: 200,
            data: {
                profile: { car_model: 'Toyota Camry', car_color: 'White', car_number: 'A123BC' },
            },
        });
        expect(calls).toHaveLength(1);
        expect(calls[0].url).toBe('/driver/profile');
        expect(calls[0].init.method).toBe('POST');
        expect(calls[0].init.credentials).toBe('same-origin');
        expect(calls[0].init.headers).toEqual({
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'X-CSRF-TOKEN': 'csrf-123',
        });
        expect(JSON.parse(calls[0].init.body)).toEqual({
            car_model: 'Toyota Camry',
            car_color: 'White',
            car_number: 'A123BC',
        });
        expect(form.fields._method.value).toBe('PUT');
        expect(form.feedback.textContent).toBe('Vehicle profile saved.');
        expect(form.feedback.classList.contains('text-green-700')).toBe(true);
        expect(form.errors.classList.contains('hidden')).toBe(true);
    });

    it('sends PUT for updates and handles successful responses without an ok flag', async () => {
        const form = createProfileForm({ _method: 'PUT' });
        const calls = [];
        const fetchMock = async (url, init) => {
            calls.push({ url, init });
            return {
                status: 200,
                json: async () => ({ profile: {} }),
            };
        };

        const result = await submitDriverProfileForm(form, {
            fetch: fetchMock,
            document: metaRoot('csrf-456'),
        });

        expect(result.ok).toBe(true);
        expect(calls[0].init.method).toBe('PUT');
        expect(form.fields._method.value).toBe('PUT');
    });

    it('renders 422 field errors and clears prior success feedback', async () => {
        const form = createProfileForm();
        setProfileFeedback(form, 'Old success');
        const fetchMock = async () => jsonResponse(422, {
            message: 'Validation failed.',
            errors: {
                car_model: ['The car model field is required.'],
                car_color: ['The car color field is required.'],
                car_number: [],
            },
        });

        const result = await submitDriverProfileForm(form, {
            fetch: fetchMock,
            document: metaRoot('csrf-789'),
        });

        expect(result.ok).toBe(false);
        expect(result.status).toBe(422);
        expect(form.feedback.textContent).toBe('');
        expect(form.feedback.classList.contains('hidden')).toBe(true);
        expect(form.errors.classList.contains('hidden')).toBe(false);
        expect(form.errors.children.map((item) => item.textContent)).toEqual([
            'The car model field is required.',
            'The car color field is required.',
        ]);
    });

    it('shows conflict messages and generic errors for failed responses', async () => {
        const form = createProfileForm();
        renderProfileErrors(form, { car_model: ['Previous error'] });

        const conflict = await submitDriverProfileForm(form, {
            fetch: async () => jsonResponse(409, { message: 'Driver profile already exists.' }),
            document: metaRoot('csrf-000'),
        });

        expect(conflict).toEqual({
            ok: false,
            status: 409,
            data: { message: 'Driver profile already exists.' },
        });
        expect(form.feedback.textContent).toBe('Driver profile already exists.');
        expect(form.feedback.classList.contains('text-red-700')).toBe(true);
        expect(form.errors.classList.contains('hidden')).toBe(true);

        const fallback = await submitDriverProfileForm(form, {
            fetch: async () => jsonResponse(500, {}),
            document: metaRoot('csrf-000'),
        });

        expect(fallback.ok).toBe(false);
        expect(fallback.status).toBe(500);
        expect(form.feedback.textContent).toBe('Unable to save the vehicle profile.');
    });

    it('shows a friendly error when the network request fails or JSON is malformed', async () => {
        const form = createProfileForm();

        const networkError = await submitDriverProfileForm(form, {
            fetch: async () => {
                throw new Error('offline');
            },
            document: metaRoot('csrf-000'),
        });

        expect(networkError).toEqual({ ok: false, status: 0, data: null });
        expect(form.feedback.textContent).toBe('Unable to save the profile. Please try again.');
        expect(form.feedback.classList.contains('text-red-700')).toBe(true);

        const malformed = await submitDriverProfileForm(form, {
            fetch: async () => ({
                ok: false,
                status: 500,
                json: async () => {
                    throw new Error('not json');
                },
            }),
            document: metaRoot('csrf-000'),
        });

        expect(malformed).toEqual({ ok: false, status: 500, data: null });
    });
});

describe('driver profile form initialization', () => {
    it('binds submit handlers once and submits profile forms with fetch', async () => {
        const form = createProfileForm();
        const alreadyBound = createProfileForm();
        alreadyBound.setAttribute('data-driver-profile-bound', 'true');
        const root = {
            querySelectorAll: (selector) => (selector === '[data-driver-profile-form]'
                ? [form, alreadyBound]
                : []),
        };

        const originalFetch = globalThis.fetch;
        const calls = [];
        globalThis.fetch = async (url, init) => {
            calls.push({ url, init });
            return jsonResponse(200, { profile: {} });
        };

        try {
            const bound = initDriverProfileForms(root);

            expect(bound).toEqual([form, alreadyBound]);
            expect(form.getAttribute('data-driver-profile-bound')).toBe('true');
            expect(form.listenerCount('submit')).toBe(1);
            expect(alreadyBound.listenerCount('submit')).toBe(0);

            initDriverProfileForms(root);
            expect(form.listenerCount('submit')).toBe(1);

            const event = {
                prevented: false,
                preventDefault() {
                    this.prevented = true;
                },
            };
            form.dispatch('submit', event);

            expect(event.prevented).toBe(true);
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(calls).toHaveLength(1);
            expect(calls[0].init.headers.Accept).toBe('application/json');
        } finally {
            globalThis.fetch = originalFetch;
        }

        expect(initDriverProfileForms(null)).toEqual([]);
    });
});
