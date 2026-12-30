import { describe, expect, it } from 'vitest';
import { validateMobileLayout } from './mobile-layout-check.mjs';

const VALID_METRICS = {
    viewportWidth: 360,
    documentScrollWidth: 360,
    bodyScrollWidth: 360,
    overflowingElements: [],
};

describe('mobile layout validation', () => {
    it('accepts a 360px layout without horizontal overflow', () => {
        expect(validateMobileLayout(VALID_METRICS)).toBe(VALID_METRICS);
    });

    it('rejects a document or body wider than the 360px viewport', () => {
        expect(() => validateMobileLayout({
            ...VALID_METRICS,
            documentScrollWidth: 390,
        })).toThrow(/Mobile layout overflow at 360px: document\.scrollWidth=390px/);

        expect(() => validateMobileLayout({
            ...VALID_METRICS,
            bodyScrollWidth: 400,
        })).toThrow(/body\.scrollWidth=400px/);
    });

    it('rejects any element extending past the viewport edge', () => {
        expect(() => validateMobileLayout({
            ...VALID_METRICS,
            overflowingElements: [{
                selector: 'div[data-client-map]',
                left: 0,
                right: 420,
                width: 420,
            }],
        })).toThrow(/div\[data-client-map\] \(left=0, right=420, width=420\)/);
    });

    it('rejects missing metrics and incorrect viewport width', () => {
        expect(() => validateMobileLayout(null)).toThrow(/no metrics/);
        expect(() => validateMobileLayout({
            ...VALID_METRICS,
            viewportWidth: 390,
        })).toThrow(/viewport mismatch: expected 360px, got 390px/);
    });
});
