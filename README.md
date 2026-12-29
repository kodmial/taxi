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

CI runs two independent coverage gates and requires at least 80% line coverage for each:

- PHP: `php artisan test --coverage --min=80 --coverage-clover=coverage/php/clover.xml --coverage-html=coverage/php/html`.
  The source scope is `app/` (configured in `phpunit.xml`); `config/`, `bootstrap/`, `database/`, `routes/`, `vendor/`, and `tests/` are excluded.
- JavaScript: `npm run test:coverage` (Vitest with V8 provider). Scope is `resources/js/**/*.js`, excluding `**/*.test.js` and explicitly listed bootstrap files such as `resources/js/bootstrap.js`.

Coverage reports are written to `coverage/php/clover.xml`, `coverage/php/html`, and `coverage/js` and uploaded as CI artifacts even when a gate fails. `coverage/` is gitignored. A high score in one gate does not compensate for a low score in the other.

**Definition of Done (DoD):** new or changed behavior must be covered by tests. The 80% threshold is a global aggregated CI gate, not a per-task quota.
