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

# Create directories the app user needs write access to.
# Ownership is pre-set in the Dockerfile RUN steps (app:app).
# We only mkdir; chown is not performed from here to keep the script
# runnable as the non-root app user.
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

# Ensure the SQLite database file exists; this is needed for the
# first run so that php artisan migrate can connect to it.
# If the file already exists this is a no-op; if it does not exist
# it will be created with default permissions (the app user should
# be able to write to the directory thanks to the Dockerfile chown).
touch "$DB_DATABASE" 2>/dev/null || true

php artisan config:clear
php artisan migrate --force
php artisan config:cache
php artisan route:cache
php artisan view:cache

exec php artisan serve --host=0.0.0.0 --port="$PORT"