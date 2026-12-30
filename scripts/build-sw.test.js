import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    buildServiceWorker,
    composeSwVersion,
    readGitShortSha,
    readPackageVersion,
    renderServiceWorker,
    SW_VERSION_PLACEHOLDER,
} from './build-sw.mjs';

function cacheName(fromSw) {
    const match = fromSw.match(/const CACHE_NAME = '([^']+)'/);
    expect(match).not.toBeNull();
    return match[1];
}

describe('service worker build versioning', () => {
    it('composes the cache version from package version and short git SHA', () => {
        const packageJson = JSON.parse(readFileSync('package.json', 'utf8'));
        const version = readPackageVersion();

        expect(version).toBe(packageJson.version);
        expect(version).not.toBe('');
        expect(readGitShortSha()).toMatch(/^[0-9a-f]+$/);
        expect(composeSwVersion('2.1.0', 'abc1234')).toBe('2.1.0-abc1234');
        expect(() => composeSwVersion('', 'abc1234')).toThrow(/version is required/);
        expect(() => composeSwVersion('2.1.0', '')).toThrow(/gitSha is required/);
    });

    it('derives a unique non-git version when git is unavailable', () => {
        const directory = mkdtempSync(join(tmpdir(), 'taxi-sw-nogit-'));
        const originalSwGitSha = process.env.SW_GIT_SHA;
        const originalGithubSha = process.env.GITHUB_SHA;

        delete process.env.SW_GIT_SHA;
        delete process.env.GITHUB_SHA;

        try {
            const first = readGitShortSha(directory);
            const second = readGitShortSha(directory);

            expect(first).toMatch(/^[0-9a-f]+$/);
            expect(second).toMatch(/^[0-9a-f]+$/);
            expect(first).not.toBe('local');
            expect(first).not.toBe(second);
        } finally {
            if (originalSwGitSha === undefined) {
                delete process.env.SW_GIT_SHA;
            } else {
                process.env.SW_GIT_SHA = originalSwGitSha;
            }

            if (originalGithubSha === undefined) {
                delete process.env.GITHUB_SHA;
            } else {
                process.env.GITHUB_SHA = originalGithubSha;
            }

            rmSync(directory, { recursive: true, force: true });
        }
    });

    it('substitutes __SW_VERSION__ into the service worker and cache name', () => {
        const template = `const CACHE_NAME = 'taxi-static-${SW_VERSION_PLACEHOLDER}';`;
        const rendered = renderServiceWorker(template, '1.2.3-deadbee');

        expect(rendered).toBe("const CACHE_NAME = 'taxi-static-1.2.3-deadbee';");
        expect(rendered).not.toContain(SW_VERSION_PLACEHOLDER);
        expect(() => renderServiceWorker('const x = 1;', '1.0.0-a')).toThrow(/missing __SW_VERSION__/);
        expect(() => renderServiceWorker(template, '')).toThrow(/swVersion is required/);
    });

    it('changes the cache name when the version or git SHA changes and writes public/sw.js', () => {
        const directory = mkdtempSync(join(tmpdir(), 'taxi-sw-build-'));

        try {
            writeFileSync(
                join(directory, 'package.json'),
                JSON.stringify({ version: '3.4.5' }),
            );
            writeFileSync(
                join(directory, 'sw.template.js'),
                "const CACHE_NAME = 'taxi-static-__SW_VERSION__';",
            );

            const first = buildServiceWorker({
                rootDir: directory,
                templatePath: 'sw.template.js',
                outputPath: 'public/sw.js',
                gitSha: 'aaaaaaa',
            });
            const firstContent = readFileSync(join(directory, 'public/sw.js'), 'utf8');
            const second = buildServiceWorker({
                rootDir: directory,
                templatePath: 'sw.template.js',
                outputPath: 'public/sw.js',
                gitSha: 'bbbbbbb',
            });

            expect(first.version).toBe('3.4.5-aaaaaaa');
            expect(second.version).toBe('3.4.5-bbbbbbb');
            expect(cacheName(firstContent)).toBe('taxi-static-3.4.5-aaaaaaa');
            expect(cacheName(readFileSync(join(directory, 'public/sw.js'), 'utf8'))).toBe('taxi-static-3.4.5-bbbbbbb');
            expect(cacheName(firstContent)).not.toBe(cacheName(readFileSync(join(directory, 'public/sw.js'), 'utf8')));

            writeFileSync(join(directory, 'package.json'), JSON.stringify({ version: '4.0.0' }));
            const third = buildServiceWorker({
                rootDir: directory,
                templatePath: 'sw.template.js',
                outputPath: 'public/sw.js',
                gitSha: 'bbbbbbb',
            });
            expect(third.version).toBe('4.0.0-bbbbbbb');
            expect(cacheName(readFileSync(join(directory, 'public/sw.js'), 'utf8'))).toBe('taxi-static-4.0.0-bbbbbbb');
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    });

    it('builds public/sw.js with the current package version and git SHA', () => {
        const directory = mkdtempSync(join(tmpdir(), 'taxi-sw-current-'));
        const expected = composeSwVersion(readPackageVersion(), readGitShortSha());

        try {
            const result = buildServiceWorker({
                rootDir: process.cwd(),
                outputPath: join(directory, 'sw.js'),
            });
            const built = readFileSync(join(directory, 'sw.js'), 'utf8');

            expect(result.version).toBe(expected);
            expect(built).toContain(expected);
            expect(built).not.toContain(SW_VERSION_PLACEHOLDER);
            expect(cacheName(built)).toBe(`taxi-static-${expected}`);

            const committed = readFileSync('public/sw.js', 'utf8');
            expect(committed).not.toContain(SW_VERSION_PLACEHOLDER);
            expect(cacheName(committed)).toMatch(
                new RegExp(`^taxi-static-${readPackageVersion().replaceAll('.', '\\.')}-[0-9a-f]+$`),
            );
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    });
});
