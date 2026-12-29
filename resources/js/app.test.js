import { describe, expect, it, vi } from 'vitest';

vi.mock('./bootstrap.js', () => ({}));

import './app.js';

describe('app entrypoint', () => {
    it('loads without errors', () => {
        expect(true).toBe(true);
    });
});
