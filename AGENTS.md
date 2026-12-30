# AGENTS.md — taxi

## CI workflow and token constraint

Repository automation pushes with an OAuth token that lacks GitHub's `workflow` scope. GitHub rejects pushes containing changes under `.github/workflows/**`. Do not modify workflow files in feature PRs.

This is a temporary workaround, not a general CI pattern. If an issue needs a new CI check, wire it through existing `package.json` hooks that CI already invokes (`postinstall`, `build`, `test:coverage`) and document the commands in README. Guard expensive setup (for example, download Playwright Chromium only when `CI` is set). Prefer a dedicated E2E test script, invoke it from CI-visible npm scripts when required, and avoid coupling coverage results to slow or flaky browser runs where possible. Remove this workaround once the token scope is corrected.
