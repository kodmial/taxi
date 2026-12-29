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

## Development

```sh
php artisan serve
npm run dev
```

## Tests

```sh
php artisan test
```
