# AGENTS.md — taxi

## CI workflow file constraint

Repository automation pushes with an OAuth token that lacks the GitHub `workflow` scope. Any push containing changes under `.github/workflows/**` is rejected by GitHub.

Do not modify `.github/workflows/**` in feature PRs or implementation commits. Integrate new checks through existing commands in `package.json` (`postinstall`, `build`, `test:coverage`, etc.) so the current CI workflow runs them without workflow edits.

For Playwright E2E work, add Playwright to `devDependencies`, install Chromium from a `postinstall` script, and run the E2E suite from an existing npm test script used by CI (such as `test:coverage`). Document the commands in README under Tests.
