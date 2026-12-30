#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';
import { findBrowserExecutable } from './pwa-smoke.mjs';

function hasSystemBrowser() {
    try {
        findBrowserExecutable();
        return true;
    } catch {
        return false;
    }
}

function hasPlaywrightBrowser() {
    try {
        return existsSync(chromium.executablePath());
    } catch {
        return false;
    }
}

if (process.env.CI === 'true' && !hasSystemBrowser() && !hasPlaywrightBrowser()) {
    execFileSync('npx', ['playwright', 'install', '--with-deps', 'chromium'], {
        stdio: 'inherit',
    });
}
