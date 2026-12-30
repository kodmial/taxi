#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const SW_VERSION_PLACEHOLDER = '__SW_VERSION__';
export const SW_TEMPLATE_PATH = 'resources/pwa/sw.js';
export const SW_OUTPUT_PATH = 'public/sw.js';

export function readPackageVersion(rootDir = ROOT_DIR) {
    const packageJson = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf8'));

    if (typeof packageJson.version !== 'string' || packageJson.version.trim() === '') {
        throw new Error('package.json must define a non-empty version');
    }

    return packageJson.version.trim();
}

export function readGitShortSha(rootDir = ROOT_DIR) {
    const envSha = (process.env.SW_GIT_SHA ?? process.env.GITHUB_SHA ?? '').trim().slice(0, 7);

    if (envSha !== '') {
        return envSha;
    }

    try {
        const sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
            cwd: rootDir,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();

        if (sha === '') {
            throw new Error('git rev-parse returned an empty SHA');
        }

        return sha;
    } catch (error) {
        throw new Error('Unable to determine git SHA for the service worker; set SW_GIT_SHA or build from a git checkout', { cause: error });
    }
}

export function composeSwVersion(version, gitSha) {
    if (typeof version !== 'string' || version.trim() === '') {
        throw new Error('version is required');
    }

    if (typeof gitSha !== 'string' || gitSha.trim() === '') {
        throw new Error('gitSha is required');
    }

    return `${version.trim()}-${gitSha.trim()}`;
}

export function renderServiceWorker(template, swVersion) {
    if (!template.includes(SW_VERSION_PLACEHOLDER)) {
        throw new Error(`Service worker template is missing ${SW_VERSION_PLACEHOLDER}`);
    }

    if (typeof swVersion !== 'string' || swVersion.trim() === '') {
        throw new Error('swVersion is required');
    }

    return template.replaceAll(SW_VERSION_PLACEHOLDER, swVersion.trim());
}

export function buildServiceWorker(options = {}) {
    const rootDir = options.rootDir ?? ROOT_DIR;
    const templatePath = resolve(rootDir, options.templatePath ?? SW_TEMPLATE_PATH);
    const outputPath = resolve(rootDir, options.outputPath ?? SW_OUTPUT_PATH);
    const version = options.version ?? readPackageVersion(rootDir);
    const gitSha = options.gitSha ?? readGitShortSha(rootDir);
    const swVersion = composeSwVersion(version, gitSha);
    const template = readFileSync(templatePath, 'utf8');
    const rendered = renderServiceWorker(template, swVersion);

    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, rendered);

    return { version: swVersion, outputPath };
}

export function serviceWorkerPlugin(options = {}) {
    return {
        name: 'taxi-service-worker',
        apply: 'build',
        buildStart() {
            buildServiceWorker(options);
        },
    };
}

const entrypoint = process.argv[1] ? resolve(process.argv[1]) : '';

if (entrypoint === fileURLToPath(import.meta.url)) {
    const result = buildServiceWorker();
    console.log(`Built public/sw.js with version ${result.version}`);
}
