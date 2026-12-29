<?php

namespace Tests\Unit;

use PHPUnit\Framework\TestCase;

class TestHostingWorkflowTest extends TestCase
{
    private string $root;

    protected function setUp(): void
    {
        parent::setUp();
        $this->root = dirname(__DIR__, 2);
    }

    public function test_workflow_is_manual_with_bounded_duration_and_timeout(): void
    {
        $workflow = $this->read('.github/workflows/test-hosting.yml');

        $this->assertStringContainsString('workflow_dispatch:', $workflow);
        $this->assertStringContainsString('workflow_call:', $workflow);
        $this->assertStringContainsString('duration_hours:', $workflow);
        $this->assertMatchesRegularExpression('/default: \'4\'/', $workflow);
        $this->assertStringContainsString('^[1-5]$', $workflow);
        $this->assertStringContainsString('timeout-minutes: 350', $workflow);
        $this->assertStringContainsString('runs-on: ubuntu-latest', $workflow);
        $this->assertStringContainsString('outputs:', $workflow);
        $this->assertStringContainsString('base_url: ${{ steps.tunnel.outputs.base_url }}', $workflow);
        $this->assertStringContainsString('value: ${{ jobs.host.outputs.base_url }}', $workflow);
    }

    public function test_workflow_builds_and_starts_app_and_cloudflared_tunnel(): void
    {
        $workflow = $this->read('.github/workflows/test-hosting.yml');

        $this->assertStringContainsString('composer install --prefer-dist --no-interaction --no-progress', $workflow);
        $this->assertStringContainsString('npm ci', $workflow);
        $this->assertStringContainsString('npm run build', $workflow);
        $this->assertStringContainsString('php-version: \'8.4\'', $workflow);
        $this->assertStringContainsString("node-version: '20'", $workflow);
        $this->assertStringContainsString('DB_CONNECTION: sqlite', $workflow);
        $this->assertStringContainsString('DB_DATABASE: ${{ github.workspace }}/database/database.sqlite', $workflow);
        $this->assertStringContainsString('touch "$GITHUB_WORKSPACE/database/database.sqlite"', $workflow);
        $this->assertStringContainsString('php artisan migrate --force', $workflow);
        $this->assertStringContainsString('APP_KEY=base64:$(openssl rand -base64 32)', $workflow);
        $this->assertStringContainsString('php artisan serve --host=127.0.0.1 --port=8000', $workflow);
        $this->assertStringContainsString('cloudflared tunnel --url http://127.0.0.1:8000 --no-autoupdate', $workflow);
        $this->assertStringContainsString('https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64', $workflow);
        $this->assertStringContainsString('https://[a-z0-9-]+\.trycloudflare\.com', $workflow);
        $this->assertStringContainsString('Timed out waiting for cloudflared to publish a public URL', $workflow);
        $this->assertStringContainsString('echo "APP_URL=$url" >> "$GITHUB_ENV"', $workflow);
        $this->assertStringContainsString('echo "ASSET_URL=$url" >> "$GITHUB_ENV"', $workflow);
    }

    public function test_workflow_verifies_public_health_and_root_before_and_during_hold(): void
    {
        $workflow = $this->read('.github/workflows/test-hosting.yml');

        $this->assertStringContainsString('http://127.0.0.1:8000/health', $workflow);
        $this->assertStringContainsString('"$BASE_URL/health"', $workflow);
        $this->assertStringContainsString('($data["status"] ?? null) === "ok"', $workflow);
        $this->assertStringContainsString('"$BASE_URL/"', $workflow);
        $this->assertStringContainsString('root_status', $workflow);
        $this->assertStringContainsString('Public health check failed with HTTP $status', $workflow);
        $this->assertStringContainsString('DURATION_SECONDS', $workflow);
        $this->assertStringContainsString('sleep 60', $workflow);
        $this->assertStringContainsString('Laravel server exited unexpectedly', $workflow);
        $this->assertStringContainsString('cloudflared tunnel exited unexpectedly', $workflow);
    }

    public function test_workflow_publishes_url_summary_and_artifact(): void
    {
        $workflow = $this->read('.github/workflows/test-hosting.yml');

        $this->assertStringContainsString('$GITHUB_STEP_SUMMARY', $workflow);
        $this->assertStringContainsString('echo "Public URL: $BASE_URL"', $workflow);
        $this->assertStringContainsString('echo "Tunnel URL: $url"', $workflow);
        $this->assertStringContainsString('> .test-hosting/tunnel-url.txt', $workflow);
        $this->assertStringContainsString('uses: actions/upload-artifact@v4', $workflow);
        $this->assertStringContainsString('name: tunnel-url', $workflow);
        $this->assertStringContainsString('path: .test-hosting/tunnel-url.txt', $workflow);
        $this->assertStringContainsString('if-no-files-found: error', $workflow);
    }

    public function test_workflow_always_cleans_up_tunnel_php_and_ephemeral_sqlite(): void
    {
        $workflow = $this->read('.github/workflows/test-hosting.yml');

        $this->assertStringContainsString('- name: Stop tunnel and remove ephemeral database', $workflow);
        $this->assertStringContainsString('if: always()', $workflow);
        $this->assertStringContainsString('kill "$pid"', $workflow);
        $this->assertStringContainsString('trap cleanup EXIT', $workflow);
        $this->assertStringContainsString("trap 'cleanup; exit 1' TERM INT", $workflow);
        $this->assertStringContainsString("pkill -f 'cloudflared tunnel --url http://127.0.0.1:8000'", $workflow);
        $this->assertStringContainsString("pkill -f 'php -S 127.0.0.1:8000'", $workflow);
        $this->assertStringContainsString("pkill -f 'artisan serve --host=127.0.0.1 --port=8000'", $workflow);
        $this->assertStringContainsString('rm -f "$GITHUB_WORKSPACE/database/database.sqlite"', $workflow);
        $this->assertStringContainsString('rm -rf .test-hosting', $workflow);
        $this->assertStringNotContainsString('render', strtolower($workflow));
        $this->assertStringNotContainsString('secrets.', $workflow);
    }

    public function test_application_supports_public_asset_url_and_trusted_local_proxy(): void
    {
        $config = $this->read('config/app.php');
        $bootstrap = $this->read('bootstrap/app.php');

        $this->assertStringContainsString("'asset_url' => env('ASSET_URL'),", $config);
        $this->assertStringContainsString("env('TRUSTED_PROXIES')", $bootstrap);
        $this->assertStringContainsString('$middleware->trustProxies(at: trim($trustedProxies))', $bootstrap);
    }

    public function test_readme_documents_manual_run_url_locations_and_limitations(): void
    {
        $readme = $this->read('README.md');

        $this->assertStringContainsString('## Temporary test hosting (GitHub Actions)', $readme);
        $this->assertStringContainsString('Temporary test hosting', $readme);
        $this->assertStringContainsString('duration_hours', $readme);
        $this->assertStringContainsString('tunnel-url', $readme);
        $this->assertStringContainsString('$GITHUB_STEP_SUMMARY', $readme);
        $this->assertStringContainsString('base_url', $readme);
        $this->assertStringContainsString('not production', $readme);
        $this->assertStringContainsString('ephemeral', $readme);
    }

    private function read(string $relativePath): string
    {
        $contents = file_get_contents($this->root.'/'.$relativePath);
        $this->assertIsString($contents, $relativePath);

        return $contents;
    }
}
