/** @type {import('@playwright/test').PlaywrightTestConfig} */
const config = {
    testDir: './tests/Browser',
    timeout: 30000,
    retries: 0,
    use: {
        baseURL: 'http://127.0.0.1:8000',
        trace: 'on-first-retry',
    },
    webServer: {
        command: 'php artisan serve --host=127.0.0.1 --port=8000',
        url: 'http://127.0.0.1:8000',
        reuseExistingServer: true,
    },
};

module.exports = config;