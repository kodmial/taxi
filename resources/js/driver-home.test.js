import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    DRIVER_ACTIVE_ORDER_PATH,
    redirectOnActiveOrder,
    redirectToActiveOrder,
} from './driver-home.js';

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('driver home active order redirect', () => {
    it('redirects using location.assign when an active order is present', () => {
        const location = { assign: vi.fn() };

        expect(redirectOnActiveOrder({ id: 12, status: 'accepted' }, location)).toBe(true);
        expect(location.assign).toHaveBeenCalledWith(DRIVER_ACTIVE_ORDER_PATH);
        expect(DRIVER_ACTIVE_ORDER_PATH).toBe('/driver/orders/active');
    });

    it('supports locations without assign and ignores empty orders', () => {
        const location = {};

        expect(redirectToActiveOrder(location)).toBe(true);
        expect(location.href).toBe('/driver/orders/active');

        const assign = vi.fn();
        expect(redirectOnActiveOrder(null, { assign })).toBe(false);
        expect(redirectOnActiveOrder(undefined, { assign })).toBe(false);
        expect(redirectOnActiveOrder('accepted', { assign })).toBe(false);
        expect(assign).not.toHaveBeenCalled();
    });

    it('handles missing or unwritable locations safely', () => {
        expect(redirectToActiveOrder(null)).toBe(false);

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

        expect(redirectOnActiveOrder({ id: 5 })).toBe(true);
        expect(windowAssign).toHaveBeenCalledWith('/driver/orders/active');

        const globalLocationAssign = vi.fn();
        vi.stubGlobal('window', null);
        vi.stubGlobal('location', { assign: globalLocationAssign });

        expect(redirectToActiveOrder()).toBe(true);
        expect(globalLocationAssign).toHaveBeenCalledWith('/driver/orders/active');
    });
});
