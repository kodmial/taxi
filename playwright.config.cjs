const fs = require('node:fs');

const browserCandidates = [
    process.env.CHROME_PATH,
    process.env.CHROME_BIN,
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/opt/google/chrome/chrome',
    '/opt/google/chrome/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const browserExecutable = browserCandidates.find((candidate) => fs.existsSync(candidate));
const launchOptions = {
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
};

if (browserExecutable) {
    launchOptions.executablePath = browserExecutable;
}

/** @type {import('@playwright/test').PlaywrightTestConfig} */
const config = {
    testDir: './tests/Browser',
    timeout: 30000,
    retries: 0,
    use: {
        baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:8000',
        trace: 'on-first-retry',
        launchOptions,
    },
    webServer: false,
};

module.exports = config;
