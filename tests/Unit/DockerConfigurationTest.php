<?php

namespace Tests\Unit;

use PHPUnit\Framework\TestCase;
use Symfony\Component\Process\Process;

class DockerConfigurationTest extends TestCase
{
    private string $root;

    protected function setUp(): void
    {
        parent::setUp();
        $this->root = dirname(__DIR__, 2);
    }

    public function test_dockerfile_defines_production_image_with_persistent_sqlite_volume_and_healthcheck(): void
    {
        $dockerfile = $this->read('Dockerfile');

        $this->assertStringContainsString('FROM node:20-bookworm-slim AS assets', $dockerfile);
        $this->assertStringContainsString('RUN npm ci', $dockerfile);
        $this->assertStringContainsString('RUN npm run build', $dockerfile);
        $this->assertStringContainsString('FROM php:8.4-cli-bookworm AS runtime', $dockerfile);
        $this->assertStringContainsString('docker-php-ext-install', $dockerfile);
        $this->assertStringContainsString('bcmath intl mbstring', $dockerfile);
        $this->assertStringContainsString('composer install', $dockerfile);
        $this->assertStringContainsString('--no-dev', $dockerfile);
        $this->assertStringContainsString('COPY --from=assets /app/public/build ./public/build', $dockerfile);
        $this->assertStringContainsString('APP_ENV=production', $dockerfile);
        $this->assertStringContainsString('APP_DEBUG=false', $dockerfile);
        $this->assertStringContainsString('DB_CONNECTION=sqlite', $dockerfile);
        $this->assertStringContainsString('DB_DATABASE=/var/lib/taxi/database.sqlite', $dockerfile);
        $this->assertStringContainsString('PORT=8000', $dockerfile);
        $this->assertStringContainsString('PHP_CLI_SERVER_WORKERS=4', $dockerfile);
        $this->assertStringContainsString('VOLUME ["/var/lib/taxi"]', $dockerfile);
        $this->assertStringContainsString('EXPOSE 8000', $dockerfile);
        $this->assertStringContainsString('HEALTHCHECK', $dockerfile);
        $this->assertStringContainsString('http://127.0.0.1:${PORT}/health', $dockerfile);
        $this->assertStringContainsString('ENTRYPOINT ["docker/entrypoint.sh"]', $dockerfile);
        $this->assertStringNotContainsStringIgnoringCase('render', $dockerfile);
    }

    public function test_entrypoint_is_idempotent_and_starts_application_on_neutral_port(): void
    {
        $entrypoint = $this->read('docker/entrypoint.sh');

        $this->assertTrue(is_executable($this->root.'/docker/entrypoint.sh'));
        $this->assertStringContainsString('PORT="${PORT:-8000}"', $entrypoint);
        $this->assertStringContainsString('DB_DATABASE="${DB_DATABASE:-/var/lib/taxi/database.sqlite}"', $entrypoint);
        $this->assertStringContainsString('PHP_CLI_SERVER_WORKERS="${PHP_CLI_SERVER_WORKERS:-4}"', $entrypoint);
        $this->assertStringContainsString('mkdir -p "$(dirname "$DB_DATABASE")"', $entrypoint);
        foreach (['storage/app/private', 'storage/app/public', 'storage/framework/cache/data', 'storage/framework/cache/locks', 'storage/framework/sessions', 'storage/framework/views', 'storage/logs'] as $directory) {
            $this->assertStringContainsString($directory, $entrypoint);
        }
        $this->assertStringContainsString('touch "$DB_DATABASE"', $entrypoint);
        $this->assertStringContainsString('php artisan migrate --force', $entrypoint);
        $this->assertStringContainsString('php artisan config:cache', $entrypoint);
        $this->assertStringContainsString('php artisan route:cache', $entrypoint);
        $this->assertStringContainsString('php artisan view:cache', $entrypoint);
        $this->assertStringContainsString('exec php artisan serve --host=0.0.0.0 --port="$PORT"', $entrypoint);
        $this->assertStringContainsString('APP_KEY must be set', $entrypoint);
        $this->assertStringNotContainsStringIgnoringCase('render', $entrypoint);

        $syntax = new Process(['sh', '-n', $this->root.'/docker/entrypoint.sh']);
        $syntax->mustRun();
    }

    public function test_ci_runs_docker_smoke_script_that_checks_health_caches_and_persistence(): void
    {
        $ci = $this->read('.github/workflows/ci.yml');
        $script = $this->read('scripts/docker-smoke-test.sh');

        $this->assertStringContainsString('  docker:', $ci);
        $this->assertStringContainsString('name: Docker production smoke', $ci);
        $this->assertStringContainsString('bash scripts/docker-smoke-test.sh', $ci);
        $this->assertTrue(is_executable($this->root.'/scripts/docker-smoke-test.sh'));

        $this->assertStringContainsString('docker build -t "$IMAGE" "$ROOT_DIR"', $script);
        $this->assertStringContainsString('-v "${VOLUME_DIR}:/var/lib/taxi"', $script);
        $this->assertStringContainsString('APP_KEY', $script);
        $this->assertStringContainsString('GET /health returned 200', $script);
        $this->assertStringContainsString('status=ok', $script);
        $this->assertStringContainsString('bootstrap/cache/config.php', $script);
        $this->assertStringContainsString('routes-*.php', $script);
        $this->assertStringContainsString('storage/framework/views', $script);
        $this->assertStringContainsString('smoke_persistence', $script);
        $this->assertStringContainsString('docker rm -f "$CONTAINER"', $script);
        $this->assertStringContainsString('start_container', $script);
        $this->assertStringContainsString('trap cleanup EXIT', $script);
        $this->assertStringNotContainsStringIgnoringCase('render', $script);

        $syntax = new Process(['bash', '-n', $this->root.'/scripts/docker-smoke-test.sh']);
        $syntax->mustRun();
    }

    public function test_dockerignore_excludes_local_dependencies_secrets_and_build_noise(): void
    {
        $ignore = $this->read('.dockerignore');

        foreach (['.git', 'node_modules', 'vendor', 'public/build', 'storage', '.env', '.env.*', 'tests', 'phpunit.xml'] as $pattern) {
            $this->assertMatchesRegularExpression('/^'.preg_quote($pattern, '/').'$/m', $ignore);
        }
    }

    public function test_readme_documents_docker_build_run_volume_and_ci_smoke(): void
    {
        $readme = $this->read('README.md');

        $this->assertStringContainsString('## Docker (production image)', $readme);
        $this->assertStringContainsString('docker build -t taxi:local .', $readme);
        $this->assertStringContainsString('docker run --rm -p 8000:8000', $readme);
        $this->assertStringContainsString('-e APP_KEY=', $readme);
        $this->assertStringContainsString('-v taxi-data:/var/lib/taxi', $readme);
        $this->assertStringContainsString('/var/lib/taxi/database.sqlite', $readme);
        $this->assertStringContainsString('GET /health', $readme);
        $this->assertStringContainsString('bash scripts/docker-smoke-test.sh', $readme);
        $this->assertStringContainsString('Docker production smoke', $readme);
        $this->assertStringContainsString('-e PORT=8080 -p 18080:8080', $readme);
    }

    private function read(string $relativePath): string
    {
        $contents = file_get_contents($this->root.'/'.$relativePath);
        $this->assertIsString($contents, $relativePath);

        return $contents;
    }
}
