import { describe, expect, it, vi } from 'vitest';
import {
    LOCATION_ENDPOINT,
    getLocationCsrfToken,
    initLocationTracking,
    isValidLocation,
    locationRequestHeaders,
    updateLocation,
} from './location.js';

function createDocument(token) {
    return {
        querySelector(selector) {
            if (selector === 'meta[name="csrf-token"]' && token !== undefined) {
                return { getAttribute: () => token };
            }

            return null;
        },
        querySelectorAll(selector) {
            if (selector === '[data-location-track]' && token !== undefined) {
                return [{}];
            }

            return [];
        },
    };
}

describe('location fetch helpers', () => {
    it('reads the csrf token from the layout meta tag and builds JSON headers', () => {
        expect(getLocationCsrfToken(createDocument('token-123'))).toBe('token-123');
        expect(getLocationCsrfToken(createDocument())).toBe('');
        expect(getLocationCsrfToken(null)).toBe('');

        expect(locationRequestHeaders('token-123')).toEqual({
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'X-CSRF-TOKEN': 'token-123',
        });

        expect(locationRequestHeaders('')).toEqual({
            Accept: 'application/json',
            'Content-Type': 'application/json',
        });
    });

    it('validates coordinate ranges and numeric types', () => {
        expect(isValidLocation(-90, -180)).toBe(true);
        expect(isValidLocation(90, 180)).toBe(true);
        expect(isValidLocation(55.7558, 37.6173)).toBe(true);
        expect(isValidLocation(-90.1, 0)).toBe(false);
        expect(isValidLocation(90.1, 0)).toBe(false);
        expect(isValidLocation(0, -180.1)).toBe(false);
        expect(isValidLocation(0, 180.1)).toBe(false);
        expect(isValidLocation('55', 37)).toBe(false);
        expect(isValidLocation(Number.NaN, 37)).toBe(false);
    });

    it('sends a PUT request with JSON body, csrf token and credentials', async () => {
        const fetch = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({ latitude: 55.7558, longitude: 37.6173 }),
        });

        const result = await updateLocation(55.7558, 37.6173, {
            fetch,
            document: createDocument('csrf-value'),
        });

        expect(fetch).toHaveBeenCalledWith(LOCATION_ENDPOINT, {
            method: 'PUT',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
                'X-CSRF-TOKEN': 'csrf-value',
            },
            body: JSON.stringify({ latitude: 55.7558, longitude: 37.6173 }),
            credentials: 'same-origin',
        });
        expect(result).toEqual({
            ok: true,
            status: 200,
            data: { latitude: 55.7558, longitude: 37.6173 },
        });
    });

    it('supports explicit csrf token, custom endpoint and non-json responses', async () => {
        const fetch = vi.fn().mockResolvedValue({
            ok: false,
            status: 422,
            json: async () => {
                throw new Error('invalid json');
            },
        });

        const result = await updateLocation(1, 2, {
            fetch,
            csrfToken: 'explicit-token',
            endpoint: '/custom-location',
        });

        expect(fetch).toHaveBeenCalledWith('/custom-location', expect.objectContaining({
            headers: expect.objectContaining({ 'X-CSRF-TOKEN': 'explicit-token' }),
        }));
        expect(result).toEqual({ ok: false, status: 422, data: null });
    });

    it('rejects invalid coordinates and unavailable or failing fetch implementations', async () => {
        const fetch = vi.fn();

        await expect(updateLocation(91, 0, { fetch })).resolves.toEqual({
            ok: false,
            status: 422,
            data: null,
        });
        expect(fetch).not.toHaveBeenCalled();

        await expect(updateLocation(1, 2, { fetch: null })).resolves.toEqual({
            ok: false,
            status: 0,
            data: null,
        });

        const failingFetch = vi.fn().mockRejectedValue(new Error('network'));
        await expect(updateLocation(1, 2, { fetch: failingFetch })).resolves.toEqual({
            ok: false,
            status: 0,
            data: null,
        });
    });

    it('watches browser geolocation only when a tracking marker is present', async () => {
        const geolocation = {
            watchPosition: vi.fn((success) => {
                success({ coords: { latitude: 55.7, longitude: 37.6 } });
                return 7;
            }),
        };

        expect(initLocationTracking(createDocument(), { geolocation })).toBeNull();
        expect(initLocationTracking(null, { geolocation })).toBeNull();

        const fetch = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({}),
        });
        const watchId = initLocationTracking(createDocument('token'), {
            geolocation,
            fetch,
        });

        expect(watchId).toBe(7);
        expect(geolocation.watchPosition).toHaveBeenCalledWith(
            expect.any(Function),
            undefined,
            {
                enableHighAccuracy: true,
                maximumAge: 30000,
                timeout: 30000,
            },
        );
        expect(fetch).toHaveBeenCalledWith(LOCATION_ENDPOINT, expect.objectContaining({
            method: 'PUT',
            headers: expect.objectContaining({ 'X-CSRF-TOKEN': 'token' }),
            body: JSON.stringify({ latitude: 55.7, longitude: 37.6 }),
        }));
        await Promise.resolve();
    });

    it('returns null when geolocation is unavailable', () => {
        expect(initLocationTracking(createDocument('token'), { geolocation: null })).toBeNull();
        expect(initLocationTracking(createDocument('token'), {
            geolocation: { watchPosition: 'not-a-function' },
        })).toBeNull();
    });
});
