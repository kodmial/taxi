#!/bin/sh
set -eu

PORT="${PORT:-8000}"
DB_CONNECTION="${DB_CONNECTION:-sqlite}"
DB_DATABASE="${DB_DATABASE:-/var/lib/taxi/database.sqlite}"
APP_URL="${APP_URL:-http://localhost:${PORT}}"
PHP_CLI_SERVER_WORKERS="${PHP_CLI_SERVER_WORKERS:-4}"

export PORT DB_CONNECTION DB_DATABASE APP_URL PHP_CLI_SERVER_WORKERS

if [ -z "${APP_KEY:-}" ]; then
    echo "APP_KEY must be set to run the Taxi container" >&2
    exit 1
fi

mkdir -p "$(dirname "$DB_DATABASE")" \
    storage/app/private \
    storage/app/public \
    storage/framework/cache/data \
    storage/framework/cache/locks \
    storage/framework/sessions \
    storage/framework/testing \
    storage/framework/views \
    storage/logs \
    bootstrap/cache
touch "$DB_DATABASE"
chmod -R ug+rwX storage bootstrap/cache "$(dirname "$DB_DATABASE")" 2>/dev/null || true

php artisan config:clear
php artisan migrate --force
php artisan config:cache
php artisan route:cache
php artisan view:cache

exec php artisan serve --host=0.0.0.0 --port="$PORT"
