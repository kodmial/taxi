import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
} from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const SW_REQUEST_PATH = '/sw.js';
// Pinggy's free tunnel serves a caution page to browser User-Agents only.
// A non-browser UA keeps that interstitial out of the headless PWA smoke while
// still exercising service-worker registration on the public HTTPS origin.
export const PWA_SMOKE_USER_AGENT = 'TaxiSmokePwa/1.0';
// Service-worker script fetches use the browser-process User-Agent, so launch
// Chrome with the same non-browser UA instead of relying only on CDP overrides.
export const PWA_SMOKE_BROWSER_USER_AGENT_FLAG = `--user-agent=${PWA_SMOKE_USER_AGENT}`;

export function isJavaScriptContentType(contentType) {
    const base = String(contentType ?? '').split(';', 1)[0].trim().toLowerCase();

    return base === 'text/javascript'
        || base === 'application/javascript'
        || base === 'application/x-javascript'
        || base.endsWith('+javascript');
}

export function validateServiceWorkerResponse(url, response) {
    if (Number(response?.status) !== 200) {
        throw new Error(
            `sw.js check failed for ${url}: expected HTTP 200, got HTTP ${response?.status}; body: ${String(response?.body ?? '').replace(/\s+/g, ' ').trim().slice(0, 240)}`,
        );
    }

    if (!isJavaScriptContentType(response?.contentType)) {
        throw new Error(
            `sw.js check failed for ${url}: expected a JavaScript MIME type, got ${JSON.stringify(response?.contentType ?? '')}`,
        );
    }

    const body = String(response?.body ?? '');

    if (body.trim() === '') {
        throw new Error(`sw.js check failed for ${url}: expected a non-empty JavaScript body`);
    }

    if (body.includes('__SW_VERSION__')) {
        throw new Error(`sw.js check failed for ${url}: service worker version placeholder was not substituted`);
    }

    return response;
}

export function validateServiceWorkerRegistration(result, origin) {
    const expectedScope = new URL('/', origin).href;

    if (!result?.serviceWorkerAvailable) {
        throw new Error('PWA smoke failed: navigator.serviceWorker is unavailable on the secure public origin');
    }

    if (!result.secureContext) {
        throw new Error('PWA smoke failed: window.isSecureContext is not true on the public URL');
    }

    if (!result.found) {
        throw new Error('PWA smoke failed: navigator.serviceWorker.getRegistration("/sw.js") returned no registration');
    }

    if (!result.active) {
        throw new Error('PWA smoke failed: service worker registration has no active service worker');
    }

    if (
        result.expectedScope !== undefined
        && result.expectedScope !== expectedScope
    ) {
        throw new Error(
            `PWA smoke failed: page expected scope ${JSON.stringify(result.expectedScope)} does not match root scope ${expectedScope}`,
        );
    }

    if (result.readyScope !== expectedScope || result.scope !== expectedScope) {
        throw new Error(
            `PWA smoke failed: service worker scope mismatch; expected ${expectedScope}, got ready=${JSON.stringify(result.readyScope)} registration=${JSON.stringify(result.scope)}`,
        );
    }

    return result;
}

export function validateNoServiceWorkerRegistration(result, url) {
    if (!result?.serviceWorkerAvailable) {
        throw new Error(`PWA smoke failed for ${url}: navigator.serviceWorker is unavailable`);
    }

    if (result.controller) {
        throw new Error(`PWA smoke failed for ${url}: page is unexpectedly controlled by a service worker`);
    }

    if (Array.isArray(result.scopes) && result.scopes.length > 0) {
        throw new Error(`PWA smoke failed for ${url}: service worker registration exists (${result.scopes.join(', ')})`);
    }

    return result;
}

export function validateOfflineCacheState(cacheState) {
    const names = Array.isArray(cacheState?.names) ? cacheState.names : [];
    const paths = Array.isArray(cacheState?.paths) ? cacheState.paths : [];

    if (names.length === 0) {
        throw new Error('PWA smoke failed: no Cache Storage entries exist after service worker activation');
    }

    if (names.some((name) => name.includes('__SW_VERSION__'))) {
        throw new Error('PWA smoke failed: Cache Storage name contains an unsubstituted version placeholder');
    }

    for (const path of paths) {
        const allowed = path === '/offline.html' || path.startsWith('/build/assets/');

        if (!allowed) {
            throw new Error(`PWA smoke failed: unexpected cached request ${path}; only /offline.html and /build/assets/* may be cached`);
        }
    }

    return cacheState;
}

function encodeClientFrame(opcode, payload) {
    const length = payload.length;
    let header;

    if (length < 126) {
        header = Buffer.from([0x80 | opcode, 0x80 | length]);
    } else if (length <= 0xffff) {
        header = Buffer.alloc(4);
        header[0] = 0x80 | opcode;
        header[1] = 0x80 | 126;
        header.writeUInt16BE(length, 2);
    } else {
        header = Buffer.alloc(10);
        header[0] = 0x80 | opcode;
        header[1] = 0x80 | 127;
        header.writeBigUInt64BE(BigInt(length), 2);
    }

    const mask = randomBytes(4);
    const masked = Buffer.alloc(length);

    for (let index = 0; index < length; index += 1) {
        masked[index] = payload[index] ^ mask[index % 4];
    }

    return Buffer.concat([header, mask, masked]);
}

class MinimalWebSocket {
    constructor(url) {
        this.url = new URL(url);
        this.socket = null;
        this.buffer = Buffer.alloc(0);
        this.handshakeComplete = false;
        this.listeners = new Map();
        this.fragmentOpcode = 0;
        this.fragments = [];
    }

    connect(timeoutMs = 15000) {
        return new Promise((resolve, reject) => {
            const host = this.url.hostname.replace(/^\[|\]$/g, '');
            const port = Number(this.url.port || 80);
            const key = randomBytes(16).toString('base64');
            const timer = setTimeout(() => {
                this.socket?.destroy();
                reject(new Error(`Timed out connecting to browser DevTools at ${this.url.href}`));
            }, timeoutMs);

            this.socket = net.connect({ host, port }, () => {
                this.socket.write(
                    `GET ${this.url.pathname}${this.url.search} HTTP/1.1\r\n`
                    + `Host: ${host}:${port}\r\n`
                    + 'Upgrade: websocket\r\n'
                    + 'Connection: Upgrade\r\n'
                    + `Sec-WebSocket-Key: ${key}\r\n`
                    + 'Sec-WebSocket-Version: 13\r\n\r\n',
                );
            });

            this.handshake = { resolve: (value) => { clearTimeout(timer); resolve(value); }, reject: (error) => { clearTimeout(timer); reject(error); } };

            this.socket.on('data', (chunk) => this.onData(chunk));
            this.socket.on('error', (error) => {
                if (!this.handshakeComplete) {
                    this.handshake?.reject(error);
                }
            });
            this.socket.on('close', () => {
                if (!this.handshakeComplete) {
                    this.handshake?.reject(new Error('Browser DevTools socket closed during handshake'));
                }
                this.emit('close', {});
            });
        });
    }

    onData(chunk) {
        this.buffer = Buffer.concat([this.buffer, chunk]);

        if (!this.handshakeComplete) {
            const headerEnd = this.buffer.indexOf('\r\n\r\n');

            if (headerEnd === -1) {
                return;
            }

            const header = this.buffer.subarray(0, headerEnd).toString('utf8');
            this.buffer = this.buffer.subarray(headerEnd + 4);

            if (!/^HTTP\/1\.1 101\b/.test(header)) {
                this.handshake?.reject(new Error(`Browser DevTools rejected WebSocket handshake: ${header.split('\r\n')[0]}`));
                this.socket.destroy();

                return;
            }

            this.handshakeComplete = true;
            this.handshake.resolve(this);
        }

        this.parseFrames();
    }

    parseFrames() {
        while (this.buffer.length >= 2) {
            const first = this.buffer[0];
            const second = this.buffer[1];
            const fin = (first & 0x80) !== 0;
            const opcode = first & 0x0f;
            const masked = (second & 0x80) !== 0;
            let length = second & 0x7f;
            let offset = 2;

            if (length === 126) {
                if (this.buffer.length < offset + 2) {
                    return;
                }
                length = this.buffer.readUInt16BE(offset);
                offset += 2;
            } else if (length === 127) {
                if (this.buffer.length < offset + 8) {
                    return;
                }
                length = Number(this.buffer.readBigUInt64BE(offset));
                offset += 8;
            }

            let mask = null;

            if (masked) {
                if (this.buffer.length < offset + 4) {
                    return;
                }
                mask = this.buffer.subarray(offset, offset + 4);
                offset += 4;
            }

            if (this.buffer.length < offset + length) {
                return;
            }

            let payload = Buffer.from(this.buffer.subarray(offset, offset + length));

            if (mask) {
                for (let index = 0; index < payload.length; index += 1) {
                    payload[index] ^= mask[index % 4];
                }
            }

            this.buffer = this.buffer.subarray(offset + length);

            if (opcode === 0x9) {
                this.writeFrame(0xa, payload);
                continue;
            }

            if (opcode === 0x8) {
                this.socket.end();
                continue;
            }

            if (opcode === 0x1 || opcode === 0x2) {
                this.fragmentOpcode = opcode;
                this.fragments = [payload];
            } else if (opcode === 0x0) {
                this.fragments.push(payload);
            } else {
                continue;
            }

            if (fin) {
                const complete = Buffer.concat(this.fragments);
                const text = complete.toString('utf8');
                this.fragments = [];

                if (this.fragmentOpcode === 0x1) {
                    this.emit('message', { data: text });
                }

                this.fragmentOpcode = 0;
            }
        }
    }

    writeFrame(opcode, payload) {
        if (this.socket && !this.socket.destroyed) {
            this.socket.write(encodeClientFrame(opcode, payload));
        }
    }

    send(text) {
        this.writeFrame(0x1, Buffer.from(text, 'utf8'));
    }

    on(event, listener) {
        const listeners = this.listeners.get(event) ?? [];
        listeners.push(listener);
        this.listeners.set(event, listeners);
    }

    emit(event, payload) {
        for (const listener of this.listeners.get(event) ?? []) {
            listener(payload);
        }
    }

    close() {
        try {
            this.writeFrame(0x8, Buffer.alloc(0));
            this.socket?.end();
        } catch {
            this.socket?.destroy();
        }
    }
}

class CdpClient {
    constructor(webSocketUrl) {
        this.webSocket = new MinimalWebSocket(webSocketUrl);
        this.nextId = 1;
        this.pending = new Map();
        this.listeners = new Map();
    }

    async connect() {
        await this.webSocket.connect();
        this.webSocket.on('message', (event) => this.onMessage(event.data));
        this.webSocket.on('close', () => {
            for (const { reject } of this.pending.values()) {
                reject(new Error('Browser DevTools connection closed'));
            }
            this.pending.clear();
        });
    }

    onMessage(text) {
        let message;

        try {
            message = JSON.parse(text);
        } catch {
            return;
        }

        if (message.id) {
            const pending = this.pending.get(message.id);

            if (!pending) {
                return;
            }

            this.pending.delete(message.id);

            if (message.error) {
                pending.reject(new Error(`CDP ${pending.method} failed: ${message.error.message || JSON.stringify(message.error)}`));
            } else {
                pending.resolve(message.result ?? {});
            }

            return;
        }

        if (message.method) {
            for (const listener of this.listeners.get(message.method) ?? []) {
                listener(message.params ?? {});
            }
        }
    }

    send(method, params = {}) {
        const id = this.nextId;
        this.nextId += 1;

        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject, method });
            this.webSocket.send(JSON.stringify({ id, method, params }));
        });
    }

    waitForEvent(method, timeoutMs = 15000) {
        return new Promise((resolve, reject) => {
            const listeners = this.listeners.get(method) ?? [];
            const timer = setTimeout(() => {
                this.listeners.set(method, listeners.filter((listener) => listener !== onEvent));
                reject(new Error(`Timed out waiting for browser event ${method}`));
            }, timeoutMs);
            const onEvent = (params) => {
                clearTimeout(timer);
                this.listeners.set(method, listeners.filter((listener) => listener !== onEvent));
                resolve(params);
            };

            listeners.push(onEvent);
            this.listeners.set(method, listeners);
        });
    }

    close() {
        this.webSocket.close();
    }
}

export function findBrowserExecutable(env = process.env) {
    const candidates = [
        env.CHROME_PATH,
        env.CHROME_BIN,
        env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
        '/usr/bin/google-chrome',
        '/usr/bin/google-chrome-stable',
        '/opt/google/chrome/chrome',
        '/opt/google/chrome/google-chrome',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ].filter(Boolean);

    for (const candidate of candidates) {
        if (existsSync(candidate)) {
            return candidate;
        }
    }

    for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
        try {
            const resolved = execFileSync('which', [name], {
                encoding: 'utf8',
                stdio: ['ignore', 'pipe', 'ignore'],
            }).trim();

            if (resolved) {
                return resolved;
            }
        } catch {
            // Try the next browser executable.
        }
    }

    throw new Error('No Chromium/Chrome executable found for PWA smoke checks');
}

function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForJsonList(port, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    let lastError = null;

    while (Date.now() < deadline) {
        try {
            const response = await fetch(`http://127.0.0.1:${port}/json/list`);
            const targets = await response.json();
            const page = targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl);

            if (page) {
                return page;
            }
        } catch (error) {
            lastError = error;
        }

        await delay(100);
    }

    throw new Error(`Timed out waiting for Chrome DevTools target${lastError ? `: ${lastError.message}` : ''}`);
}

export async function launchHeadlessBrowser(options = {}) {
    const executable = options.executable ?? findBrowserExecutable();
    const timeoutMs = options.timeoutMs ?? 20000;
    const userDataDir = mkdtempSync(join(tmpdir(), 'taxi-pwa-smoke-'));
    const child = spawn(executable, [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-networking',
        '--disable-extensions',
        PWA_SMOKE_BROWSER_USER_AGENT_FLAG,
        '--remote-allow-origins=*',
        '--remote-debugging-port=0',
        `--user-data-dir=${userDataDir}`,
        ...(options.args ?? []),
        'about:blank',
    ], {
        stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
    });

    const cleanup = async () => {
        try {
            child.kill('SIGKILL');
        } catch {
            // The browser process already exited.
        }
        await delay(100);
        rmSync(userDataDir, { recursive: true, force: true });
    };

    try {
        const portFile = join(userDataDir, 'DevToolsActivePort');
        const deadline = Date.now() + timeoutMs;
        let port = null;

        while (Date.now() < deadline) {
            if (child.exitCode !== null) {
                throw new Error(`Chrome exited before publishing a DevTools port: ${stderr.trim().slice(-500)}`);
            }

            if (existsSync(portFile)) {
                const lines = readFileSync(portFile, 'utf8').trim().split(/\r?\n/);
                if (lines[0] && /^\d+$/.test(lines[0])) {
                    port = Number(lines[0]);
                    break;
                }
            }

            await delay(100);
        }

        if (!port) {
            throw new Error(`Timed out waiting for Chrome DevTools port: ${stderr.trim().slice(-500)}`);
        }

        const target = await waitForJsonList(port, timeoutMs);
        const client = new CdpClient(target.webSocketDebuggerUrl);
        await client.connect();

        return { child, client, cleanup };
    } catch (error) {
        await cleanup();
        throw error;
    }
}

function withTimeout(promise, timeoutMs, message) {
    let timer;

    return Promise.race([
        promise.finally(() => clearTimeout(timer)),
        new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(message)), timeoutMs);
        }),
    ]);
}

async function evaluate(client, expression, timeoutMs) {
    const response = await withTimeout(
        client.send('Runtime.evaluate', {
            expression,
            awaitPromise: true,
            returnByValue: true,
        }),
        timeoutMs,
        'Timed out evaluating JavaScript in the browser',
    );

    if (response.exceptionDetails) {
        const details = response.exceptionDetails.exception?.description
            ?? response.exceptionDetails.text
            ?? 'unknown error';

        throw new Error(`Browser evaluation failed: ${details}`);
    }

    return response.result?.value;
}

async function navigate(client, url, timeoutMs) {
    const loaded = client.waitForEvent('Page.loadEventFired', timeoutMs);
    const result = await client.send('Page.navigate', { url });

    if (result.errorText) {
        throw new Error(`Browser navigation failed for ${url}: ${result.errorText}`);
    }

    await loaded;
}

const NO_REGISTRATION_EXPRESSION = `(async () => {
    if (!('serviceWorker' in navigator)) {
        return { serviceWorkerAvailable: false, controller: false, scopes: [] };
    }

    const registrations = await navigator.serviceWorker.getRegistrations();

    return {
        serviceWorkerAvailable: true,
        controller: Boolean(navigator.serviceWorker.controller),
        scopes: registrations.map((registration) => registration.scope),
    };
})()`;

const REGISTRATION_EXPRESSION = `(async () => {
    if (!('serviceWorker' in navigator)) {
        return { serviceWorkerAvailable: false };
    }

    const timeoutMs = 15000;
    const ready = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out waiting for navigator.serviceWorker.ready')), timeoutMs)),
    ]);
    const registration = await navigator.serviceWorker.getRegistration('/sw.js');

    return {
        serviceWorkerAvailable: true,
        secureContext: window.isSecureContext === true,
        found: Boolean(registration),
        readyScope: ready ? ready.scope : null,
        scope: registration ? registration.scope : null,
        expectedScope: new URL('/', location.href).href,
        active: Boolean(registration && registration.active),
        meta: document.querySelector('meta[name="pwa-sw-enabled"]')?.getAttribute('content') ?? null,
        href: location.href,
    };
})()`;

const CACHE_STATE_EXPRESSION = `(async () => {
    const names = await caches.keys();
    const paths = [];

    for (const name of names) {
        const cache = await caches.open(name);

        for (const request of await cache.keys()) {
            const url = new URL(request.url);
            paths.push(url.pathname);
        }
    }

    return { names, paths };
})()`;

export async function runPwaBrowserSmoke(baseUrl, options = {}) {
    const timeoutMs = options.timeoutMs ?? 30000;
    const origin = new URL(baseUrl).origin;
    const normalizedBase = String(baseUrl).replace(/\/+$/, '');
    const browser = await launchHeadlessBrowser({
        timeoutMs: Math.max(15000, Math.min(timeoutMs, 30000)),
        args: options.browserArgs,
    });

    try {
        const { client } = browser;
        await client.send('Page.enable');
        await client.send('Runtime.enable');
        await client.send('Network.enable');
        await client.send('Network.setUserAgentOverride', {
            userAgent: PWA_SMOKE_USER_AGENT,
        });
        await client.send('Network.setExtraHTTPHeaders', {
            headers: { 'X-Pinggy-No-Screen': 'true' },
        });

        for (const path of ['/login', '/register']) {
            const url = `${normalizedBase}${path}`;
            await navigate(client, url, timeoutMs);
            const result = await evaluate(client, NO_REGISTRATION_EXPRESSION, timeoutMs);
            validateNoServiceWorkerRegistration(result, url);
        }

        const email = `pwa-smoke-${Date.now()}-${Math.floor(Math.random() * 100000)}@example.com`;
        const password = 'smoke-password-123';
        const registration = await evaluate(client, `(async () => {
            const form = document.querySelector('form[data-auth-form="register"]') || document.querySelector('form[action*="/register"]');
            if (!form) {
                throw new Error('Register form not found');
            }

            const data = new FormData(form);
            data.set('name', 'PWA Smoke');
            data.set('email', ${JSON.stringify(email)});
            data.set('role', 'client');
            data.set('password', ${JSON.stringify(password)});
            data.set('password_confirmation', ${JSON.stringify(password)});

            const response = await fetch(form.action, {
                method: 'POST',
                body: new URLSearchParams(data),
                credentials: 'same-origin',
                redirect: 'follow',
                headers: { Accept: 'text/html' },
            });

            return {
                status: response.status,
                url: response.url,
            };
        })()`, timeoutMs);

        if (registration.status !== 200 || !new URL(registration.url).pathname.startsWith('/client')) {
            throw new Error(
                `PWA smoke failed: could not register a smoke client (HTTP ${registration.status}, ended at ${registration.url})`,
            );
        }

        const clientUrl = `${normalizedBase}/client`;
        await navigate(client, clientUrl, timeoutMs);
        const result = await evaluate(client, REGISTRATION_EXPRESSION, timeoutMs);
        validateServiceWorkerRegistration(result, origin);

        if (result.meta !== '1') {
            throw new Error(`PWA smoke failed: expected pwa-sw-enabled meta content "1", got ${JSON.stringify(result.meta)}`);
        }

        const cacheState = await evaluate(client, CACHE_STATE_EXPRESSION, timeoutMs);
        validateOfflineCacheState(cacheState);

        return {
            baseUrl: normalizedBase,
            clientUrl,
            scope: result.scope,
            cacheNames: cacheState.names,
        };
    } finally {
        browser.client.close();
        await browser.cleanup();
    }
}
