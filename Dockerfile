# syntax=docker/dockerfile:1

FROM node:20-bookworm-slim AS assets

ARG SW_GIT_SHA
ENV SW_GIT_SHA=${SW_GIT_SHA}

WORKDIR /app

COPY package.json package-lock.json ./
COPY scripts ./scripts
RUN npm ci
COPY . .
RUN npm run build

FROM php:8.4-cli-bookworm AS runtime

ENV COMPOSER_ALLOW_SUPERUSER=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        libicu-dev \
        libonig-dev \
        libsqlite3-dev \
        unzip \
    && docker-php-ext-install -j"$(nproc)" bcmath intl mbstring \
    && rm -rf /var/lib/apt/lists/*

RUN groupadd -g 1000 app && useradd -m -u 1000 -g app app

COPY --from=composer:2 /usr/bin/composer /usr/local/bin/composer

WORKDIR /var/www/html

COPY composer.json composer.lock ./
RUN composer install \
    --no-dev \
    --prefer-dist \
    --no-interaction \
    --no-progress \
    --no-scripts \
    --no-autoloader

COPY . .
COPY --from=assets /app/public/build ./public/build
COPY --from=assets /app/public/sw.js ./public/sw.js

RUN composer dump-autoload --no-dev --optimize --no-scripts \
    && chmod +x docker/entrypoint.sh

ENV APP_ENV=production \
    APP_DEBUG=false \
    DB_CONNECTION=sqlite \
    DB_DATABASE=/var/lib/taxi/database.sqlite \
    PORT=8000 \
    PHP_CLI_SERVER_WORKERS=4

RUN mkdir -p /var/lib/taxi \
    && chown -R app:app /var/www/html \
    && chown -R app:app /var/lib/taxi

VOLUME ["/var/lib/taxi"]

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD curl -fsS "http://127.0.0.1:${PORT}/health" >/dev/null || exit 1

USER app

ENTRYPOINT ["docker/entrypoint.sh"]