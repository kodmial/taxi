# AGENTS.md — taxi

## CI workflow and token constraint

Repository automation pushes with an OAuth token that lacks GitHub's `workflow` scope. GitHub rejects pushes containing changes under `.github/workflows/**`. Do not modify workflow files in feature PRs.

This is a temporary workaround, not a general CI pattern. If an issue needs a new CI check, wire it through existing `package.json` hooks that CI already invokes (`postinstall`, `build`, `test:coverage`) and document the commands in README. Guard expensive setup (for example, download Playwright Chromium only when `CI` is set). Prefer a dedicated E2E test script, invoke it from CI-visible npm scripts when required, and avoid coupling coverage results to slow or flaky browser runs where possible. Remove this workaround once the token scope is corrected.

## Localization / test verification

Run the repository PHP suite before finishing: `php artisan test`. It uses sqlite in-memory configured in phpunit.xml; do not classify failures as a missing-database environment problem. Every existing PHP, JS and browser test that asserts an English UI or server string must be updated to the new Russian expectation in the same change. CI requires `php artisan test --coverage --min=80` and `npm run test:coverage` to pass; never leave failing tests as expected.


## Localization / test verification (issue #141)

- `lang/ru.json` MUST be a flat JSON object whose keys are the exact English literal strings passed to `__()` / `trans()` in PHP and Blade (for example `"Active order": "Активный заказ"`). Do NOT nest `auth`, `passwords`, `validation`, or `ui` namespaces inside `lang/ru.json`; those translations belong in `lang/ru/*.php`.
- Extend the existing `lang/ru/auth.php`, `passwords.php`, and `validation.php` files; do not replace or remove their existing translations.
- Run and fix the FULL suites before finishing: `php artisan test` and `npm run test:coverage`. Every test must pass; never leave failures as expected. Tests use the sqlite `:memory:` database configured in `phpunit.xml`; do not classify failures as a missing MySQL/database environment problem. Fix the actual code or test expectation.
- Update every existing PHP, JS, and browser test that asserts an English UI or server string to assert the new Russian expectation in the same change. Do not weaken, skip, or delete tests.
- Keep the default locale `ru` in `config/app.php` and render `<html lang="ru">`.
- Known regression from the previous attempt: two JS tests failed with `redirectToLogin is not defined`. Keep `redirectToLogin` defined and imported wherever it is used; verify ALL existing 406 JS tests pass (`npm run test:coverage`).
- Preserve canonical machine order status values in `data-order-status` attributes and API payloads; translate only visible labels and messages.
- Add tests required by issue #141 for locale and `<html lang="ru">`, `lang/ru.json` key coverage/parity, Russian server auth/validation/409/422/429 messages, order status label mapping, and JS strings.
- Do not modify `PRODUCT_CONTRACT.md`, `.github/workflows/**`, or Continuum workflow files.
