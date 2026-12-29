import { describe, expect, it } from 'vitest';
import './app.js';

describe('app entrypoint', () => {
    it('loads without errors', () => {
        expect(true).toBe(true);
    });
});
