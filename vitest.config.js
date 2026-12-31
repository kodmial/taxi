import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        dir: '.',
        include: ['resources/js/**/*.test.js', 'scripts/**/*.test.js'],
        coverage: {
            provider: 'v8',
            include: ['resources/js/**/*.js'],
            exclude: ['**/*.test.js', 'resources/js/bootstrap.js'],
            thresholds: {
                lines: 80,
            },
            reporter: ['text', 'html', 'clover', 'json-summary'],
            reportsDirectory: 'coverage/js',
        },
    },
});
