<?php

namespace Tests\Unit;

use PHPUnit\Framework\TestCase;
use Symfony\Component\Process\Process;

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

    public function test_workflow_steps_are_structured_and_ordered_with_resolvable_ids(): void
    {
        $workflow = $this->read('.github/workflows/test-hosting.yml');

        $this->assertMatchesRegularExpression('/^name: Temporary test hosting$/m', $workflow);
        $this->assertMatchesRegularExpression('/^on:\n  workflow_dispatch:/m', $workflow);
        $this->assertMatchesRegularExpression('/^permissions:\n  contents: write$/m', $workflow);
        $this->assertMatchesRegularExpression('/^jobs:\n  host:\n/m', $workflow);
        $this->assertMatchesRegularExpression('/^    runs-on: ubuntu-latest$/m', $workflow);
        $this->assertMatchesRegularExpression('/^    timeout-minutes: 350$/m', $workflow);
        $this->assertMatchesRegularExpression('/^    steps:\n      - name: Validate duration input$/m', $workflow);

        $steps = $this->workflowSteps($workflow);
        $expectedOrder = [
            'Validate duration input',
            'Checkout',
            'Setup PHP',
            'Setup Node.js',
            'Install PHP dependencies',
            'Install Node dependencies',
            'Build frontend',
            'Publish frontend assets to CDN branch',
            'Generate APP_KEY if missing',
            'Prepare ephemeral SQLite database',
            'Start tunnel with Cloudflare quick tunnel and Tunnelmole fallback',
            'Start Laravel application',
            'Verify public URL',
            'Publish test hosting URL',
            'Upload tunnel URL artifact',
            'Keep test hosting alive for requested duration',
            'Stop tunnel and remove ephemeral database',
        ];

        $stepNames = array_keys($steps);
        $this->assertSame($expectedOrder, $stepNames);

        $this->assertStringContainsString('        id: duration', $steps['Validate duration input']);
        $this->assertStringContainsString('        id: tunnel', $steps['Start tunnel with Cloudflare quick tunnel and Tunnelmole fallback']);
        $this->assertStringContainsString('if: always()', $steps['Stop tunnel and remove ephemeral database']);
        $this->assertStringNotContainsString('if: always()', $steps['Keep test hosting alive for requested duration']);
    }

    public function test_workflow_yaml_parses_and_all_shell_blocks_pass_syntax_check(): void
    {
        $workflowPath = $this->root.'/.github/workflows/test-hosting.yml';
        $parse = new Process([
            'ruby',
            '-ryaml',
            '-rjson',
            '-e',
            'puts JSON.generate(YAML.load_file(ARGV[0]))',
            $workflowPath,
        ]);
        $parse->mustRun();

        $workflow = json_decode($parse->getOutput(), true, 512, JSON_THROW_ON_ERROR);

        $this->assertSame('Temporary test hosting', $workflow['name']);
        $this->assertSame('ubuntu-latest', $workflow['jobs']['host']['runs-on']);
        $steps = $workflow['jobs']['host']['steps'];
        $this->assertSame([
            'Validate duration input',
            'Checkout',
            'Setup PHP',
            'Setup Node.js',
            'Install PHP dependencies',
            'Install Node dependencies',
            'Build frontend',
            'Publish frontend assets to CDN branch',
            'Generate APP_KEY if missing',
            'Prepare ephemeral SQLite database',
            'Start tunnel with Cloudflare quick tunnel and Tunnelmole fallback',
            'Start Laravel application',
            'Verify public URL',
            'Publish test hosting URL',
            'Upload tunnel URL artifact',
            'Keep test hosting alive for requested duration',
            'Stop tunnel and remove ephemeral database',
        ], array_column($steps, 'name'));

        $checked = 0;
        foreach ($steps as $step) {
            if (! isset($step['run'])) {
                continue;
            }

            $syntax = new Process(['bash', '-n']);
            $syntax->setInput($step['run']);
            $syntax->mustRun();
            $checked++;
        }

        $this->assertGreaterThanOrEqual(10, $checked);
    }

    public function test_workflow_steps_file_is_published_while_hosting_job_is_still_running(): void
    {
        $workflow = $this->read('.github/workflows/test-hosting.yml');
        $steps = $this->workflowSteps($workflow);

        $upload = $steps['Upload tunnel URL artifact'];

        $this->assertStringContainsString('> .test-hosting/tunnel-url.txt', $steps['Publish test hosting URL']);
        $this->assertStringContainsString('uses: actions/upload-artifact@v4', $upload);
        $this->assertStringContainsString('path: .test-hosting/tunnel-url.txt', $upload);
        $this->assertStringContainsString('while this run is still active', $workflow);
    }

    public function test_workflow_builds_and_starts_app_with_cdn_assets_and_tunnel_fallback(): void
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
        $this->assertStringContainsString('YANDEX_MAPS_API_KEY: ${{ secrets.YANDEX_MAPS_API_KEY }}', $workflow);
        $this->assertStringContainsString('ASSET_URL: https://cdn.jsdelivr.net/gh/${{ github.repository }}@assets-build', $workflow);
        $this->assertStringContainsString('php artisan serve --host=127.0.0.1 --port=8000', $workflow);
        $this->assertStringContainsString('https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64', $workflow);
        $this->assertStringContainsString('"$RUNNER_TEMP/cloudflared" tunnel --url http://127.0.0.1:8000 --no-autoupdate', $workflow);
        $this->assertStringContainsString('https://[a-z0-9-]+\.trycloudflare\.com', $workflow);
        $this->assertStringContainsString('Timed out waiting for Cloudflare tunnel to publish a public URL', $workflow);
        $this->assertStringContainsString('Cloudflare tunnel exited before publishing a public URL', $workflow);
        $this->assertStringContainsString('cloudflare-dns.com/dns-query?name=${host}&type=A', $workflow);
        $this->assertStringContainsString('npm install -g tunnelmole', $workflow);
        $this->assertStringContainsString('tunnelmole 8000', $workflow);
        $this->assertStringContainsString('https://[a-zA-Z0-9.-]+\.tunnelmole\.net', $workflow);
        $this->assertStringContainsString('Tunnelmole tunnel exited before publishing a public URL', $workflow);
        $this->assertStringContainsString('falling back to Tunnelmole', $workflow);
        $this->assertStringContainsString('echo "APP_URL=$url" >> "$GITHUB_ENV"', $workflow);
        $this->assertStringNotContainsString('echo "ASSET_URL=$url" >> "$GITHUB_ENV"', $workflow);
    }

    public function test_workflow_publishes_frontend_build_to_cdn_branch(): void
    {
        $workflow = $this->read('.github/workflows/test-hosting.yml');
        $steps = $this->workflowSteps($workflow);
        $publish = $steps['Publish frontend assets to CDN branch'];

        $this->assertStringContainsString('cp -a public/build/. "$assets_dir/build/"', $publish);
        $this->assertStringContainsString('manifest.json', $publish);
        $this->assertStringContainsString('git checkout -q --orphan assets-build', $publish);
        $this->assertStringContainsString('HEAD:refs/heads/assets-build', $publish);
        $this->assertStringContainsString('x-access-token:${GITHUB_TOKEN}@github.com/${GITHUB_REPOSITORY}.git', $publish);
        $this->assertStringContainsString('cdn.jsdelivr.net/gh/${GITHUB_REPOSITORY}', $workflow);
        $this->assertStringContainsString('GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}', $publish);
    }

    public function test_workflow_verifies_public_health_and_root_before_and_during_hold(): void
    {
        $workflow = $this->read('.github/workflows/test-hosting.yml');

        $this->assertStringContainsString('http://127.0.0.1:8000/health', $workflow);
        $this->assertStringContainsString('"$BASE_URL/health"', $workflow);
        $this->assertStringContainsString('($data["status"] ?? null) === "ok"', $workflow);
        $this->assertStringContainsString('"$BASE_URL/"', $workflow);
        $this->assertStringContainsString('MOBILE_USER_AGENT', $workflow);
        $this->assertStringContainsString('-A "$MOBILE_USER_AGENT"', $workflow);
        $this->assertStringNotContainsString('X-Pinggy-No-Screen', $workflow);
        $this->assertStringContainsString('root_status', $workflow);
        $this->assertStringContainsString('root_has_shell', $workflow);
        $this->assertStringContainsString('grep -Eq \'data-role=|id="main-content"|app-shell\'', $workflow);
        $this->assertStringContainsString('Public health check failed with HTTP $status', $workflow);
        $this->assertStringContainsString('DURATION_SECONDS', $workflow);
        $this->assertStringContainsString('healthy=false', $workflow);
        $this->assertStringContainsString('for _ in $(seq 1 12); do', $workflow);
        $this->assertStringContainsString('sleep 15', $workflow);
        $this->assertStringContainsString('sleep 60', $workflow);
        $this->assertStringContainsString('Laravel server exited unexpectedly', $workflow);
        $this->assertStringContainsString('Public tunnel exited unexpectedly', $workflow);
        $this->assertStringContainsString('Cloudflare quick tunnel unavailable; falling back to Tunnelmole', $workflow);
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
        $this->assertStringContainsString("pkill -f 'tunnelmole 8000'", $workflow);
        $this->assertStringContainsString("pkill -f 'php -S 127.0.0.1:8000'", $workflow);
        $this->assertStringContainsString("pkill -f 'artisan serve --host=127.0.0.1 --port=8000'", $workflow);
        $this->assertStringContainsString('rm -f "$GITHUB_WORKSPACE/database/database.sqlite"', $workflow);
        $this->assertStringContainsString('rm -rf .test-hosting', $workflow);
        $this->assertStringNotContainsString('render', strtolower($workflow));
        $this->assertStringNotContainsString('echo "$YANDEX_MAPS_API_KEY"', $workflow);
        $this->assertStringNotContainsString('echo "${YANDEX_MAPS_API_KEY}"', $workflow);
    }

    public function test_application_supports_public_asset_url_and_trusted_local_proxy(): void
    {
        $config = $this->read('config/app.php');
        $bootstrap = $this->read('bootstrap/app.php');
        $provider = $this->read('app/Providers/AppServiceProvider.php');

        $this->assertStringContainsString("'asset_url' => env('ASSET_URL'),", $config);
        $this->assertStringContainsString("'trusted_proxies' => env('TRUSTED_PROXIES'),", $config);
        $this->assertStringNotContainsString("env('TRUSTED_PROXIES')", $bootstrap);
        $this->assertStringContainsString("config('app.trusted_proxies')", $provider);
        $this->assertStringContainsString("explode(',', \$trustedProxies)", $provider);
        $this->assertStringContainsString('TrustProxies::at($trustedProxies)', $provider);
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
        $this->assertStringContainsString('while the run is active', $readme);
        $this->assertStringContainsString('explicit input', $readme);
        $this->assertStringContainsString('not production', $readme);
        $this->assertStringContainsString('ephemeral', $readme);
        $this->assertStringContainsString('cloudflared', $readme);
        $this->assertStringContainsString('trycloudflare.com', $readme);
        $this->assertStringContainsString('Tunnelmole fallback', $readme);
    }

    /**
     * @return array<string, string>
     */
    private function workflowSteps(string $workflow): array
    {
        preg_match_all('/^      - name: (.+)$/m', $workflow, $matches, PREG_OFFSET_CAPTURE);

        $steps = [];
        $count = count($matches[0]);
        for ($i = 0; $i < $count; $i++) {
            $name = trim($matches[1][$i][0]);
            $start = $matches[0][$i][1];
            $end = $i + 1 < $count ? $matches[0][$i + 1][1] : strlen($workflow);
            $this->assertArrayNotHasKey($name, $steps, 'Duplicate workflow step name: '.$name);
            $steps[$name] = substr($workflow, $start, $end - $start);
        }

        return $steps;
    }

    private function read(string $relativePath): string
    {
        $contents = file_get_contents($this->root.'/'.$relativePath);
        $this->assertIsString($contents, $relativePath);

        return $contents;
    }
}
