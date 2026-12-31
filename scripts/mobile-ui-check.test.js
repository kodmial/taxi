import { afterEach, describe, expect, it, vi } from 'vitest';
import { PNG } from 'pngjs';
import {
    assertScreenshotMatchesBaseline,
    baselineFileName,
    compareScreenshotBuffers,
    validateCriticalElementReport,
    validateOverflowMetrics,
    waitForSettledState,
} from './mobile-ui-check.mjs';

afterEach(() => {
    vi.unstubAllGlobals();
});

const VALID_METRICS = {
    viewportWidth: 360,
    documentScrollWidth: 360,
    bodyScrollWidth: 360,
    overflowingElements: [],
};

function solidPng(width, height, rgba) {
    const png = new PNG({ width, height });

    for (let index = 0; index < png.data.length; index += 4) {
        png.data[index] = rgba[0];
        png.data[index + 1] = rgba[1];
        png.data[index + 2] = rgba[2];
        png.data[index + 3] = rgba[3];
    }

    return PNG.sync.write(png);
}

describe('mobile UI checks', () => {
    it('waits for fonts, pending images, image decoding and two animation frames', async () => {
        let resolveFonts;
        let loadPendingImage;
        let decodeCalls = 0;
        let animationFrames = 0;
        const order = [];
        const pendingImage = {
            complete: false,
            naturalWidth: 0,
            addEventListener(type, callback) {
                if (type === 'load') {
                    loadPendingImage = () => {
                        pendingImage.complete = true;
                        pendingImage.naturalWidth = 20;
                        order.push('image-load');
                        callback();
                    };
                }
            },
            decode() {
                decodeCalls += 1;
                order.push('image-decode');

                return Promise.resolve();
            },
        };
        const readyImage = {
            complete: true,
            naturalWidth: 10,
            addEventListener() {
                throw new Error('complete images should not wait for load events');
            },
            decode() {
                decodeCalls += 1;
                order.push('ready-decode');

                return Promise.resolve();
            },
        };
        vi.stubGlobal('document', {
            fonts: {
                ready: new Promise((resolve) => {
                    resolveFonts = () => {
                        order.push('fonts');
                        resolve();
                    };
                }),
            },
            images: [pendingImage, readyImage],
        });
        vi.stubGlobal('requestAnimationFrame', (callback) => {
            animationFrames += 1;
            order.push(`raf-${animationFrames}`);
            callback();
        });

        const settled = waitForSettledState({ evaluate: async (callback) => callback() });
        await Promise.resolve();
        expect(animationFrames).toBe(0);

        resolveFonts();
        await Promise.resolve();
        await Promise.resolve();
        expect(loadPendingImage).toBeDefined();
        expect(animationFrames).toBe(0);
        expect(decodeCalls).toBe(0);

        loadPendingImage();
        await settled;

        expect(decodeCalls).toBe(2);
        expect(animationFrames).toBe(2);
        expect(order).toEqual([
            'fonts',
            'image-load',
            'image-decode',
            'ready-decode',
            'raf-1',
            'raf-2',
        ]);
    });

    it('validates document, body, and element overflow metrics', () => {
        expect(validateOverflowMetrics(VALID_METRICS, 360)).toBe(VALID_METRICS);
        expect(() => validateOverflowMetrics({ ...VALID_METRICS, documentScrollWidth: 390 }, 360))
            .toThrow(/document\.scrollWidth=390px/);
        expect(() => validateOverflowMetrics({ ...VALID_METRICS, bodyScrollWidth: 390 }, 360))
            .toThrow(/body\.scrollWidth=390px/);
        expect(() => validateOverflowMetrics({
            ...VALID_METRICS,
            overflowingElements: [{ selector: 'div[data-map]', left: 0, right: 400, width: 400 }],
        }, 360)).toThrow(/div\[data-map\]/);
    });

    it('validates critical element reports', () => {
        const report = { checked: [{ selector: '[data-map-status]' }], failures: [] };
        expect(validateCriticalElementReport(report, 360, 800)).toBe(report);
        expect(() => validateCriticalElementReport({ checked: [], failures: [] }, 360, 800))
            .toThrow(/found no critical elements/);
        expect(() => validateCriticalElementReport({
            checked: [{ selector: '[data-map-status]' }],
            failures: ['critical element is covered'],
        }, 360, 800)).toThrow(/critical element is covered/);
    });

    it('compares screenshots against baselines with a pixel threshold', () => {
        expect(baselineFileName('client-home', 360, 800)).toBe('client-home-360x800.png');

        const actual = solidPng(10, 10, [252, 224, 0, 255]);
        const baseline = solidPng(10, 10, [252, 224, 0, 255]);
        const match = compareScreenshotBuffers(actual, baseline, 10, 10);
        expect(match.diffPixels).toBe(0);
        expect(() => assertScreenshotMatchesBaseline('client-home', 10, 10, actual, baseline)).not.toThrow();

        const changed = solidPng(10, 10, [27, 27, 27, 255]);
        const mismatch = compareScreenshotBuffers(changed, baseline, 10, 10);
        expect(mismatch.diffPixels).toBe(100);
        expect(() => assertScreenshotMatchesBaseline('client-home', 10, 10, changed, baseline))
            .toThrow(/Screenshot baseline mismatch for client-home at 10x10/);
    });
});
