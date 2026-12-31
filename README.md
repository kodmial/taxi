# Taxi

Taxi PWA built with Laravel, SQLite, Blade, Tailwind CSS, and Vite.

## Requirements

- PHP 8.3+ with `pdo_sqlite` and `sqlite3`
- Composer
- Node.js 20+ and npm

## Setup

```sh
cp .env.example .env
composer install
php artisan key:generate
touch database/database.sqlite
php artisan migrate
npm ci
npm run build
```

Add your Yandex Maps API key to `YANDEX_MAPS_API_KEY` in `.env` when needed.

## Yandex Maps

The reusable map module consists of the `x-map` Blade component and
`resources/js/yandex-maps.js`. The component reads the API key from
`config('services.yandex_maps.key')` (`YANDEX_MAPS_API_KEY`); the JS loader can
also fall back to `VITE_YANDEX_MAPS_API_KEY`. When no key is configured, the
component and loader render an accessible configuration error instead of
failing.

```blade
<x-map
    id="ride-map"
    :center="[55.751244, 37.618423]"
    :zoom="14"
    :markers="[['id' => 'driver-1', 'coords' => [55.751244, 37.618423]]]"
/>
```

The module exports `loadYandexMaps`, `createYandexMap`, `initMapElements`, and
the fixed controller API `addMarker`, `updateMarker`, `removeMarker`, and
`centerMap` (also available as controller methods).

The `x-address` Blade component renders the pickup and destination address
form used by ORDER-05. It uses the same `YANDEX_MAPS_API_KEY` as `x-map` and
populates `pickup_address`, `pickup_lat`, `pickup_lng`, `destination_address`,
`destination_lat`, and `destination_lng`. Address fields support Yandex
Geocoder suggestions, map point selection with reverse geocoding, automatic
pickup lookup from geolocation, and manual editing when geolocation is denied.
The JavaScript helpers live in `resources/js/address.js` and are initialized by
`initAddressForms`.

## Order cancellation (ORDER-07)

The domain contract lives in `App\Services\OrderCancellationService`:

```php
$cancelled = app(OrderCancellationService::class)->cancel($order, $actor);
```

`cancel()` accepts only the order's client or its assigned driver (other actors
receive an authorization error), transitions the order to `cancelled` through
`OrderStatusService` (ORDER-02), and relies on the active-order invariant
(ORDER-03) so the client and driver slots are released atomically. Cancellation
is allowed from `new`, `accepted`, `arrived`, and `in_progress`; `completed` and
`cancelled` orders raise a transition conflict.

Both endpoints run on the `web` stack with session, CSRF, `auth`, and role
middleware:

- `POST /client/orders/{order}/cancel` — client cancels their own order.
- `POST /driver/orders/{order}/cancel` — driver cancels their assigned order.

JSON clients send `Accept: application/json` and a CSRF token via
`X-CSRF-TOKEN`, using the plain `<meta name="csrf-token">` value. Alternatively,
`X-XSRF-TOKEN` must be the URL-decoded value of Laravel's encrypted
`XSRF-TOKEN` cookie; the plain meta token is not accepted in that header. A successful
JSON cancellation returns `200` with a role-specific payload: the client endpoint
keeps `{"order": {"id": ..., "status": "cancelled"}, "status": "cancelled"}`
(PAX-03) while the driver endpoint returns the exact CANCEL-01 contract
`{"status": "cancelled", "redirect": "/driver"}`; HTML requests redirect to the
actor's home (`/client` or `/driver`).
Status codes follow one matrix: `401` for guests, `403` for a foreign order or
wrong role, `404` for a missing/invalid order ID, `409` for a status conflict
or race, `422` for a malformed payload, and `419` for a CSRF failure. Guest HTML
navigation still redirects `302` to `/login`.

The client active order page shows a mobile confirmation prompt before posting
to `/client/orders/{order}/cancel`, then returns to `/client` on success so the
client can create a new order. The button is only rendered for the client's own
active orders and is hidden or disabled once the order is terminal.

The driver active order page `/driver/orders/active` shows the same confirmed
cancel button for the assigned driver (CANCEL-01). Without confirmation no
request is sent; on success the JavaScript stops the active-order polling,
clears the active state, and follows the `redirect` field back to `/driver`,
where the available orders list is restored while the driver is online and
free. Errors keep the order active and are shown next to the button.

## Rate limiting (SEC-03)

Authenticated mutations (every `POST`, `PUT`, `PATCH`, or `DELETE` route that
runs behind the `auth` or `role:*` middleware, including `PUT /api/location`,
`POST /api/orders`, order cancels/accept/arrive/start/complete, online/offline,
profile store/update, and logout) are limited to 30 requests per user per minute.
The limit key is the authenticated user id, falling back to the request IP.

Polling GET `GET /api/orders/active` and `GET /api/orders/available` are limited
to 120 requests per user per minute, with the same key and `429` behavior.

The limiters are named (`authenticated-mutations` and `order-polling`) and are
registered in `app/Providers/AppServiceProvider.php` with `RateLimiter::for(...)`.
When a limit is exceeded the request is rejected with `429`, a `Retry-After`
header containing the number of seconds until the limit resets, and
`X-RateLimit-*` limit headers. JSON/API requests receive a JSON payload;
HTML requests receive a plain HTML page. The rejected request never reaches
the controller, so no order, status, or profile change happens.

The existing login/register throttles are unchanged.

## Development

```sh
php artisan serve
npm run dev
```

## Tests

```sh
php artisan test
npm test
npm run test:coverage
```

**Temporary CI workflow token constraint:** repository automation's token cannot push changes to `.github/workflows/**` (it lacks GitHub's `workflow` scope), so feature PRs must not edit workflow files. As a temporary workaround, wire new checks through existing commands in `package.json` (`postinstall`, `build`, `test:coverage`) so the current CI workflow runs them without workflow edits; guard expensive setup (for example, install Playwright Chromium only when `CI` is set) and prefer a dedicated E2E script invoked from a CI-visible npm script without coupling coverage results to slow or flaky browser runs. Remove this workaround once the token scope is corrected.

CI runs two independent coverage gates and requires at least 80% line coverage for each:

- PHP: `php artisan test --coverage --min=80 --coverage-clover=coverage/php/clover.xml --coverage-html=coverage/php/html`.
  The source scope is `app/` (configured in `phpunit.xml`); `config/`, `bootstrap/`, `database/`, `routes/`, `vendor/`, and `tests/` are excluded.
- JavaScript: `npm run test:coverage` (Vitest with V8 provider). Scope is `resources/js/**/*.js`, excluding `**/*.test.js` and explicitly listed bootstrap files such as `resources/js/bootstrap.js`.

Coverage reports are written to `coverage/php/clover.xml`, `coverage/php/html`, and `coverage/js` and uploaded as CI artifacts even when a gate fails. `coverage/` is gitignored. A high score in one gate does not compensate for a low score in the other.

**Definition of Done (DoD):** new or changed behavior must be covered by tests. The 80% threshold is a global aggregated CI gate, not a per-task quota.

## Mobile UI (UI-01)

Mobile screens use a full-screen Yandex.Taxi-inspired layout: a full-bleed map
with an absolute bottom sheet/card, overlay map status, large thumb-zone actions
(minimum 44x44 px), and `env(safe-area-inset-*)` padding for notched devices.
The INFRA-02 design tokens live in `resources/css/app.css`.

Playwright covers these routes and states at 360, 390, and 430 px widths:

- `/login` and `/register`
- `/client` (no active order)
- `/client/orders/active` (accepted and newly created orders; no-active orders redirect to `/client`)
- `/driver` (offline, online, and active order redirecting to `/driver/orders/active`)
- `/driver/orders/active` (accepted, arrived, and in-progress orders)
- `/driver/profile` (empty and filled vehicle profiles)

The test verifies no horizontal scroll, visible/clickable critical controls,
thumb-zone CTA bounds, safe-area/full-screen map classes, and compares every
screen against committed screenshot baselines in `tests/Browser/baselines/`.

```sh
# Runs as part of the PHP test/coverage gate and via the dedicated script
php artisan test --filter=MobileUiPlaywrightTest
npm run test:mobile-ui

# Regenerate committed baselines after intentional UI changes, then review the diff
npm run update:mobile-ui-baselines
```

`npm ci`/`npm install` runs the guarded `postinstall` helper
(`scripts/ensure-playwright-browser.mjs`): it reuses a system Chrome/Chromium
when available and only downloads Playwright Chromium on CI when no browser is
installed. This keeps the check wired into existing CI commands without editing
`.github/workflows/**`.

## Location button browser checks

`LocationButtonPagesTest` asserts that all four map pages (`/client`,
`/client/orders/active`, `/driver`, `/driver/orders/active`) render the
accessible `data-map-location-button` control with the Russian label
`Моё местоположение`.

`LocationButtonBrowserTest` starts two temporary Laravel built-in servers on
loopback ports with a shared SQLite database: one with a Yandex Maps key and one
without. It logs in through the real `/login` route and runs
`scripts/location-button-check.mjs` against the four real map pages and the
missing-map-key page. The Playwright check verifies HTTP/CSP headers, layout and
hit-testing at 360, 390, and 430 px widths, visible geolocation and map errors,
the `aria-disabled` in-flight guard, clearing errors after success, backend
location updates, and rejection of stale watch positions. Browsers are stubbed
only for geolocation and the Yandex Maps SDK; routing, auth, Blade, assets, and
session cookies come from the real servers.

```sh
# Runs as part of the PHP test/coverage gate and via the PHP filter
php artisan test --filter=LocationButtonPagesTest
php artisan test --filter=LocationButtonBrowserTest

# Run the Node check directly against a config JSON (see the feature test)
node scripts/location-button-check.mjs --config /path/to/config.json
```

## Temporary test hosting (GitHub Actions)

A manual workflow runs the whole Laravel app with a production Vite build and a
public HTTPS URL so it can be opened from a phone or installed as a PWA. It uses
GitHub Actions only: no VPS, SSH server access, GHCR, or Render. The optional
`YANDEX_MAPS_API_KEY` repository secret supplies the browser map key without
being printed in workflow logs.

1. Open the repository on GitHub, go to **Actions**, select **Temporary test hosting**, and click **Run workflow**.
2. Optionally set `duration_hours` (integer from `1` to `5`, default `4`). The job has a 350-minute timeout, leaving margin under the six-hour GitHub Actions limit.
3. Wait for the "Publish test hosting URL" step. The URL is printed in the "Tunnel URL"/"Public URL" step logs and as a live `::notice` workflow command, added to the job summary (`$GITHUB_STEP_SUMMARY`), uploaded as the `tunnel-url` artifact (`tunnel-url.txt`), and exposed as the job/workflow output `base_url` for the smoke workflow (#10).
4. The URL published at start is available while the run is active through the step output, job summary, `tunnel-url` artifact, and live step log notice. The `base_url` job/workflow output is finalized only when the hosting job finishes, so a live smoke workflow (#10) must consume the live log notice, artifact, or summary, or receive the URL as an explicit input while this run is active rather than waiting for the hosting job output after cleanup.
5. If the supervisor restarts the tunnel with a new URL during the hold step, it emits an immediate live GitHub Actions notice (`::notice title=Test hosting URL::<url>`) in the hold step log, which is the external visibility path while the hold is running. It also updates the URL file and appends the new URL to the job summary file; GitHub Actions renders the job summary only after the hold step ends. GitHub Actions can only upload artifacts from workflow steps, so the `tunnel-url` artifact keeps the URL uploaded at the start until the always-final `Upload final tunnel URL artifact` step overwrites it when the job ends. While the run is active after a switch, read the live hold step log notice for the current URL; the job summary and artifact are refreshed at the end of the hold/job rather than during it.

Limitations: the URL is a temporary tunnel that stops working when the job
ends, fails, is cancelled, or reaches `duration_hours`. The workflow first
uses a Cloudflare quick tunnel (`cloudflared`, `trycloudflare.com`) and waits
up to about six minutes for its public DNS record to resolve via Cloudflare
DoH; fresh quick-tunnel hostnames can take roughly three minutes to appear.
If that still fails, it uses a Tunnelmole fallback (`tunnelmole.net`) that
serves the application directly without a browser caution page. The hosting
workflow verifies `/` with a real mobile Chrome User-Agent and no bypass
headers, so a provider warning page fails the check.
The SQLite database is created inside the job and is discarded during cleanup,
so data is ephemeral and not shared between runs. This is a test/demo
environment, not production. `APP_URL` is set dynamically to the tunnel origin.
The frontend build is uploaded as an artifact, then a separate `publish-assets`
job publishes it once to the immutable per-run branch
`assets-build-<run_id>-<run_attempt>` (no force-push; old branches keep every
file) and verifies every file from `build/` (including all manifest assets) on
jsDelivr before exposing the immutable ref/URL to the host job. `ASSET_URL`
points to the fast jsDelivr CDN at that per-run branch, so large assets do not
travel through the throttled quick tunnel. Workflow permissions default to
`contents: read`; only the dependency-free publish job gets `contents: write`,
with `persist-credentials: false` on checkouts and the token supplied through a
credential helper instead of a command-line URL. `TRUSTED_PROXIES=127.0.0.1`
lets Laravel honor the tunnel's forwarded protocol for the local tunnel client.

## Service worker and offline page (PWA-04)

The production build generates `public/sw.js` from `resources/pwa/sw.js` and
substitutes `__SW_VERSION__` with the `package.json` version and the short git
SHA into the `taxi-static-<version>-<sha>` cache name. `PWA_SW_ENABLED`
(`pwa.sw_enabled`, default `true`) is rendered as
`<meta name="pwa-sw-enabled" content="1|0">` on client and driver pages. The
browser registers `/sw.js` only in a production Vite build, on an HTTPS secure
context, on a public non-loopback host (`localhost`, `127.0.0.1`, `[::1]` are
excluded), when the meta flag is `1`, and when `navigator.serviceWorker` exists.
Registration uses no explicit scope, so the scope is the origin root `/`.
`/login` and `/register` do not register a service worker.

The worker caches only same-origin `/build/assets/*` (versioned, cache-first) and the static
public `/offline.html` fallback. Online navigations always use the network;
failed offline navigations return only `/offline.html`. HTML responses, `/api/*`,
auth responses, redirects, non-200 responses and non-GET requests are never
cached. Old caches are deleted on activation.

## Smoke test (GitHub Actions)

The manual **Smoke test temporary hosting** workflow checks a running temporary
test host from GitHub Actions with a mobile User-Agent. It does not use Render,
a VPS, or repository secrets. The PWA smoke checks originally tracked in #42
(`/sw.js`, its active root-scope registration, and Cache Storage restrictions)
are part of this smoke run; the web app manifest and icons remain covered by the
PWA feature tests.

1. Open **Actions → Smoke test temporary hosting → Run workflow** and pass the
   public `base_url` from the hosting run. Alternatively, pass `hosting_run_id`
   to read the `tunnel-url` artifact or the `base_url` job output from the
   temporary hosting workflow, or pass `step_summary` text/file containing the URL.
2. The workflow resolves the URL and runs `node scripts/smoke-check.mjs --base-url "$BASE_URL"`.
   The script can also be run locally against a deployed URL:

   ```sh
   node scripts/smoke-check.mjs --base-url https://your-tunnel.trycloudflare.com
   ```

The smoke check requests `/health`, `/`, `/login`, and `/register` with a mobile
User-Agent. It requires `/health` to return HTTP 200 with JSON `status=ok`,
checks `/` for an HTML shell marker, extracts and downloads each Vite asset from
`/build/assets/` with HTTP 200 and a non-empty body, checks `/sw.js` returns
HTTP 200 with a JavaScript MIME type, verifies the login (email/password) and
registration (role selection) fields, and checks HTML doctype and mobile
viewport metadata. It then launches headless Chrome, verifies `/login` and
`/register` do not register a service worker, registers a smoke client, opens
`/client`, and requires `navigator.serviceWorker.ready`, an active
`getRegistration('/sw.js')` registration with the origin-root scope, and cache
storage restricted to `/offline.html` and `/build/assets/*`. It exits non-zero on
HTTP 5xx, a timeout, a missing shell marker, broken assets, invalid required
fields, a bad `/sw.js` response, or missing/incorrect service worker
registration, reporting the URL, HTTP status, and body fragment. Successful
output is also appended to `$GITHUB_STEP_SUMMARY` in GitHub Actions.

## Docker (production image)

The repository includes a production `Dockerfile` with Node and Composer build
stages, production PHP dependencies, a built Vite bundle, an entrypoint, and a
healthcheck. The image is self-contained and does not require any hosting
platform account or external database.

```sh
docker build -t taxi:local . --build-arg SW_GIT_SHA="$(git rev-parse --short HEAD)"
docker run --rm -p 8000:8000 \
  -e APP_KEY="base64:$(openssl rand -base64 32)" \
  -v taxi-data:/var/lib/taxi \
  taxi:local
```

The entrypoint creates the SQLite directory, runs `php artisan migrate --force`,
builds the config, route, and view caches, and starts Laravel on
`0.0.0.0:$PORT` (default `8000`). Set `PORT` and remap the host port to override
it, for example `-e PORT=8080 -p 18080:8080`. The database lives at
`/var/lib/taxi/database.sqlite` on the `/var/lib/taxi` volume, so records survive
container restarts and recreated containers that reuse the same volume.
`GET /health` returns HTTP 200 with JSON `status=ok`; the image healthcheck uses
that endpoint.

CI runs `bash scripts/docker-smoke-test.sh` in the **Docker production smoke**
job. The script builds the image, starts a container with a volume, verifies
`GET /health`, generated config/route/view caches, writes a SQLite record,
recreates the container with the same volume, and verifies the record persisted.

