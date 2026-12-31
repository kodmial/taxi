<?php

namespace Tests\Unit;

use PHPUnit\Framework\TestCase;
use Symfony\Component\Process\Process;

class TestHostingWorkflowTest extends TestCase
{
    private string $root;

    /** @var array<string, mixed>|null */
    private ?array $parsedWorkflow = null;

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

    public function test_workflow_jobs_and_steps_are_structured_and_ordered_with_resolvable_ids(): void
    {
        $workflow = $this->read('.github/workflows/test-hosting.yml');

        $this->assertMatchesRegularExpression('/^name: Temporary test hosting$/m', $workflow);
        $this->assertMatchesRegularExpression('/^on:\n  workflow_dispatch:/m', $workflow);
        $this->assertMatchesRegularExpression('/^permissions:\n  contents: read$/m', $workflow);
        $this->assertMatchesRegularExpression('/^jobs:\n  build:\n/m', $workflow);
        $this->assertMatchesRegularExpression('/^  publish-assets:\n/m', $workflow);
        $this->assertMatchesRegularExpression('/^  host:\n/m', $workflow);
        $this->assertMatchesRegularExpression('/^    runs-on: ubuntu-latest$/m', $workflow);
        $this->assertMatchesRegularExpression('/^    timeout-minutes: 350$/m', $workflow);
        $this->assertMatchesRegularExpression('/^    steps:\n      - name: Validate duration input$/m', $workflow);

        $this->assertSame([
            'Checkout',
            'Setup Node.js',
            'Install Node dependencies',
            'Build frontend',
            'Upload frontend build artifact',
        ], array_keys($this->workflowSteps($workflow, 'build')));

        $this->assertSame([
            'Checkout',
            'Download frontend build artifact',
            'Publish frontend assets to immutable CDN ref',
        ], array_keys($this->workflowSteps($workflow, 'publish-assets')));

        $steps = $this->workflowSteps($workflow, 'host');
        $expectedOrder = [
            'Validate duration input',
            'Checkout',
            'Download frontend build artifact',
            'Setup PHP',
            'Install PHP dependencies',
            'Generate APP_KEY if missing',
            'Prepare ephemeral SQLite database',
            'Start Laravel application',
            'Start tunnel with Cloudflare quick tunnel and Tunnelmole fallback',
            'Verify public URL',
            'Publish test hosting URL',
            'Upload tunnel URL artifact',
            'Keep test hosting alive for requested duration',
            'Upload final tunnel URL artifact',
            'Stop tunnel and remove ephemeral database',
        ];

        $this->assertSame($expectedOrder, array_keys($steps));

        $this->assertStringContainsString('        id: duration', $steps['Validate duration input']);
        $this->assertStringContainsString('        id: tunnel', $steps['Start tunnel with Cloudflare quick tunnel and Tunnelmole fallback']);
        $this->assertStringContainsString('if: always()', $steps['Upload final tunnel URL artifact']);
        $this->assertStringContainsString('if: always()', $steps['Stop tunnel and remove ephemeral database']);
        $this->assertStringNotContainsString('if: always()', $steps['Keep test hosting alive for requested duration']);
    }

    public function test_workflow_yaml_parses_and_all_shell_blocks_pass_syntax_check(): void
    {
        $workflow = $this->parsedWorkflow();

        $this->assertSame('Temporary test hosting', $workflow['name']);
        $this->assertSame('read', $workflow['permissions']['contents']);
        $this->assertSame('ubuntu-latest', $workflow['jobs']['host']['runs-on']);
        $this->assertSame([
            'Validate duration input',
            'Checkout',
            'Download frontend build artifact',
            'Setup PHP',
            'Install PHP dependencies',
            'Generate APP_KEY if missing',
            'Prepare ephemeral SQLite database',
            'Start Laravel application',
            'Start tunnel with Cloudflare quick tunnel and Tunnelmole fallback',
            'Verify public URL',
            'Publish test hosting URL',
            'Upload tunnel URL artifact',
            'Keep test hosting alive for requested duration',
            'Upload final tunnel URL artifact',
            'Stop tunnel and remove ephemeral database',
        ], array_column($workflow['jobs']['host']['steps'], 'name'));
        $this->assertSame([
            'Checkout',
            'Setup Node.js',
            'Install Node dependencies',
            'Build frontend',
            'Upload frontend build artifact',
        ], array_column($workflow['jobs']['build']['steps'], 'name'));
        $this->assertSame([
            'Checkout',
            'Download frontend build artifact',
            'Publish frontend assets to immutable CDN ref',
        ], array_column($workflow['jobs']['publish-assets']['steps'], 'name'));

        $checked = 0;
        foreach (['build', 'publish-assets', 'host'] as $jobName) {
            foreach ($workflow['jobs'][$jobName]['steps'] as $step) {
                if (! isset($step['run'])) {
                    continue;
                }

                $syntax = new Process(['bash', '-n']);
                $syntax->setInput($step['run']);
                $syntax->mustRun();
                $checked++;
            }
        }

        $this->assertGreaterThanOrEqual(10, $checked);
    }

    public function test_workflow_steps_file_is_published_while_hosting_job_is_still_running(): void
    {
        $workflow = $this->read('.github/workflows/test-hosting.yml');
        $steps = $this->workflowSteps($workflow, 'host');

        $upload = $steps['Upload tunnel URL artifact'];

        $this->assertStringContainsString('> .test-hosting/tunnel-url.txt', $steps['Publish test hosting URL']);
        $this->assertStringContainsString('uses: actions/upload-artifact@v4', $upload);
        $this->assertStringContainsString('path: .test-hosting/tunnel-url.txt', $upload);
        $this->assertStringContainsString('while this run is still active', $workflow);
    }

    public function test_workflow_always_overwrites_final_tunnel_url_artifact_and_documents_live_url_limitation(): void
    {
        $workflow = $this->read('.github/workflows/test-hosting.yml');
        $steps = $this->workflowSteps($workflow, 'host');
        $final = $steps['Upload final tunnel URL artifact'];
        $readme = $this->read('README.md');

        $this->assertStringContainsString('if: always()', $final);
        $this->assertStringContainsString('uses: actions/upload-artifact@v4', $final);
        $this->assertStringContainsString('name: tunnel-url', $final);
        $this->assertStringContainsString('path: .test-hosting/tunnel-url.txt', $final);
        $this->assertStringContainsString('overwrite: true', $final);
        $this->assertStringNotContainsString('overwrite: true', $steps['Upload tunnel URL artifact']);

        $holdPos = strpos($workflow, '- name: Keep test hosting alive for requested duration');
        $finalPos = strpos($workflow, '- name: Upload final tunnel URL artifact');
        $stopPos = strpos($workflow, '- name: Stop tunnel and remove ephemeral database');
        $this->assertNotFalse($holdPos);
        $this->assertNotFalse($finalPos);
        $this->assertNotFalse($stopPos);
        $this->assertLessThan($finalPos, $holdPos, 'Final artifact upload must run after hold');
        $this->assertLessThan($stopPos, $finalPos, 'Final artifact upload must run before cleanup removes .test-hosting');

        $this->assertStringContainsString('Upload final tunnel URL artifact', $readme);
        $this->assertStringContainsString('live hold step log notice', $readme);
        $this->assertStringContainsString('::notice title=Test hosting URL::<url>', $readme);
        $this->assertStringContainsString('emits an immediate live GitHub Actions notice', $readme);
        $this->assertStringNotContainsString('job summary for the current URL', $readme);
        $this->assertStringNotContainsString('appends the new URL to the job summary immediately', $workflow);
    }

    public function test_workflow_builds_and_starts_app_with_cdn_assets_and_tunnel_fallback(): void
    {
        $workflow = $this->read('.github/workflows/test-hosting.yml');
        $script = $this->read('scripts/test-hosting-tunnel.sh');
        $source = $workflow."\n".$script;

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
        $this->assertStringContainsString('ASSET_URL: ${{ needs.publish-assets.outputs.asset_url }}', $workflow);
        $this->assertStringContainsString('ASSET_REF: ${{ needs.publish-assets.outputs.asset_ref }}', $workflow);
        $this->assertStringContainsString('php artisan serve --host=127.0.0.1 --port=8000', $workflow);
        $this->assertStringContainsString('CLOUDFLARED_VERSION: "2026.12.2"', $workflow);
        $this->assertStringContainsString('CLOUDFLARED_SHA256: "758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2"', $workflow);
        $this->assertStringContainsString('https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}/cloudflared-linux-amd64', $source);
        $this->assertStringNotContainsString('releases/latest', $source);
        $this->assertStringContainsString('--proto =https --tlsv1.2', $source);
        $this->assertStringContainsString('echo "${CLOUDFLARED_SHA256}  $CLOUDFLARED_BIN" | sha256sum -c -', $script);
        $this->assertStringContainsString('"$CLOUDFLARED_BIN" tunnel --url "http://127.0.0.1:${APP_PORT}" --no-autoupdate', $script);
        $this->assertStringContainsString('https://[a-z0-9-]+\.trycloudflare\.com', $script);
        $this->assertStringContainsString("grep -Ev '^https://api\\.trycloudflare\\.com$'", $script);
        $this->assertStringNotContainsString('https://api.trycloudflare.com', $source);
        $this->assertStringContainsString('Timed out waiting for Cloudflare tunnel to publish a public URL', $script);
        $this->assertStringContainsString('Cloudflare tunnel exited before publishing a public URL', $script);
        $this->assertStringContainsString('cloudflare-dns.com/dns-query?name=${host}&type=A', $script);
        $this->assertStringNotContainsString('pinggy', strtolower($source));
        $this->assertStringContainsString('npm install -g tunnelmole', $script);
        $this->assertStringContainsString('tunnelmole', $script);
        $this->assertStringContainsString('https://[a-zA-Z0-9.-]+\.tunnelmole\.net', $script);
        $this->assertStringContainsString('Tunnelmole tunnel exited before publishing a public URL', $script);
        $this->assertStringContainsString('falling back to Tunnelmole', $script);
        $this->assertStringContainsString('echo "APP_URL=$url" >> "$GITHUB_ENV"', $script);
        $this->assertStringNotContainsString('echo "ASSET_URL=$url" >> "$GITHUB_ENV"', $source);
    }

    public function test_workflow_pins_and_verifies_cloudflared_before_execution_and_excludes_api_host(): void
    {
        $workflow = $this->parsedWorkflow();
        $hostEnv = $workflow['jobs']['host']['env'];

        $this->assertSame('2026.12.2', $hostEnv['CLOUDFLARED_VERSION']);
        $this->assertSame('758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2', $hostEnv['CLOUDFLARED_SHA256']);

        $tunnel = $this->read('scripts/test-hosting-tunnel.sh');

        $curlPos = strpos($tunnel, 'curl -fsSL --proto =https --tlsv1.2');
        $verifyPos = strpos($tunnel, 'sha256sum -c -');
        $chmodPos = strpos($tunnel, 'chmod +x "$CLOUDFLARED_BIN"');

        $this->assertNotFalse($curlPos);
        $this->assertNotFalse($verifyPos);
        $this->assertNotFalse($chmodPos);
        $this->assertStringContainsString('releases/download/${CLOUDFLARED_VERSION}/cloudflared-linux-amd64', $tunnel);
        $this->assertStringNotContainsString('releases/latest', $tunnel);
        $this->assertStringContainsString('rm -f "$CLOUDFLARED_BIN"', $tunnel);
        $this->assertLessThan($verifyPos, $curlPos, 'cloudflared must be downloaded before checksum verification');
        $this->assertLessThan($chmodPos, $verifyPos, 'cloudflared checksum must be verified before chmod +x');

        $base = $this->makeTempDir('taxi-tunnel-url-');

        try {
            mkdir($base.'/storage/logs', 0777, true);
            file_put_contents($base.'/storage/logs/tunnel.log', implode("\n", [
                'ERR failed to request https://api.trycloudflare.com/v1/tunnel',
                'INF |  https://api.trycloudflare.com  |',
                'INF |  https://quiet-river-demo.trycloudflare.com  |',
            ])."\n");

            preg_match('/candidate=\$\((.*?\|\| true)\)/s', $tunnel, $matches);
            $this->assertNotEmpty($matches[1] ?? '', 'Missing tunnel URL extraction pipeline');

            $logFile = $base.'/storage/logs/tunnel.log';
            $process = new Process(
                ['bash', '-c', 'export LOG_FILE='.escapeshellarg($logFile)."\ncandidate=$(".$matches[1].")\nprintf '%s' \"\$candidate\""],
                $base
            );
            $process->mustRun();

            $this->assertSame('https://quiet-river-demo.trycloudflare.com', $process->getOutput());
        } finally {
            $this->removeDirectory($base);
        }
    }

    public function test_workflow_publishes_frontend_build_to_immutable_cdn_ref(): void
    {
        $workflow = $this->read('.github/workflows/test-hosting.yml');
        $publish = $this->workflowSteps($workflow, 'publish-assets');
        $step = $publish['Publish frontend assets to immutable CDN ref'];

        $this->assertStringContainsString('asset_ref="assets-build-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"', $step);
        $this->assertStringContainsString('git checkout -q --orphan "$asset_ref"', $step);
        $this->assertStringContainsString('HEAD:refs/heads/${asset_ref}', $step);
        $this->assertStringContainsString('https://cdn.jsdelivr.net/gh/${GITHUB_REPOSITORY}@${asset_ref}', $step);
        $this->assertStringContainsString('cdn.jsdelivr.net/gh/${GITHUB_REPOSITORY}', $workflow);
        $this->assertStringContainsString('GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}', $step);
        $this->assertStringContainsString('credential.helper', $step);
        $this->assertStringContainsString('find . -type f', $step);
        $this->assertStringContainsString('if [ ! -f "$assets_dir/build/manifest.json" ]', $step);
        $this->assertStringContainsString('asset_ref=$asset_ref', $step);
        $this->assertStringContainsString('asset_url=$asset_url', $step);

        $this->assertStringNotContainsString('--force', $step);
        $this->assertStringNotContainsString('@assets-build', $workflow);
        $this->assertStringNotContainsString('x-access-token:${GITHUB_TOKEN}@', $workflow);
        $this->assertStringNotContainsString('HEAD:refs/heads/assets-build ', $step);
    }

    public function test_workflow_uses_least_privilege_and_isolates_token_to_publish_job(): void
    {
        $workflow = $this->read('.github/workflows/test-hosting.yml');
        $parsed = $this->parsedWorkflow();

        $this->assertSame('read', $parsed['permissions']['contents']);
        $this->assertArrayNotHasKey('permissions', $parsed['jobs']['build']);
        $this->assertArrayNotHasKey('permissions', $parsed['jobs']['host']);
        $this->assertSame('write', $parsed['jobs']['publish-assets']['permissions']['contents']);

        $this->assertSame('build', $parsed['jobs']['publish-assets']['needs']);
        $this->assertContains('build', $parsed['jobs']['host']['needs']);
        $this->assertContains('publish-assets', $parsed['jobs']['host']['needs']);
        $this->assertSame('${{ steps.publish.outputs.asset_ref }}', $parsed['jobs']['publish-assets']['outputs']['asset_ref']);
        $this->assertSame('${{ steps.publish.outputs.asset_url }}', $parsed['jobs']['publish-assets']['outputs']['asset_url']);
        $this->assertSame('${{ needs.publish-assets.outputs.asset_url }}', $parsed['jobs']['host']['env']['ASSET_URL']);
        $this->assertSame('${{ needs.publish-assets.outputs.asset_ref }}', $parsed['jobs']['host']['env']['ASSET_REF']);

        $publishBlock = $this->jobBlock($workflow, 'publish-assets');
        $this->assertStringContainsString('actions/download-artifact@v4', $publishBlock);
        $this->assertStringContainsString('name: frontend-build', $publishBlock);
        $this->assertStringNotContainsString('setup-php', $publishBlock);
        $this->assertStringNotContainsString('setup-node', $publishBlock);
        $this->assertStringNotContainsString('composer install', $publishBlock);
        $this->assertStringNotContainsString('npm ci', $publishBlock);
        $this->assertStringNotContainsString('npm run build', $publishBlock);

        $this->assertSame(1, substr_count($workflow, 'secrets.GITHUB_TOKEN'));
        $this->assertStringNotContainsString('secrets.GITHUB_TOKEN', $this->jobBlock($workflow, 'build'));
        $this->assertStringNotContainsString('secrets.GITHUB_TOKEN', $this->jobBlock($workflow, 'host'));

        foreach (['build', 'publish-assets', 'host'] as $jobName) {
            foreach ($parsed['jobs'][$jobName]['steps'] as $step) {
                if (str_starts_with($step['uses'] ?? '', 'actions/checkout@')) {
                    $this->assertFalse($step['with']['persist-credentials'] ?? true, $jobName.' checkout must not persist credentials');
                }
            }
        }

        $this->assertStringContainsString('name: frontend-build', $this->jobBlock($workflow, 'build'));
        $this->assertStringContainsString('path: public/build', $this->jobBlock($workflow, 'build'));
        $this->assertStringContainsString('path: public/build', $this->jobBlock($workflow, 'host'));
    }

    public function test_publish_script_uses_unique_immutable_refs_and_token_credential_helper(): void
    {
        $script = $this->publishScript();
        $base = $this->makeTempDir('taxi-publish-success-');

        try {
            $bin = $base.'/bin';
            mkdir($bin, 0777, true);
            $this->writeExecutable($bin.'/git', "#!/bin/sh\nprintf '%s\\n' \"\$*\" >> \"\$GIT_LOG\"\nexit 0\n");
            $this->writeExecutable($bin.'/curl', <<<'SH'
#!/bin/sh
printf '%s\n' "$*" >> "$CURL_LOG"
url=""
for arg in "$@"; do
  url="$arg"
done
status=200
if [ -n "${CURL_FAIL_PATTERN:-}" ]; then
  case "$url" in
    *"$CURL_FAIL_PATTERN"*) status=404 ;;
  esac
fi
printf '%s' "$status"
SH);
            $this->writeExecutable($bin.'/sleep', "#!/bin/sh\nexit 0\n");

            $first = $this->runPublishScenario($base, $bin, $script, '1001', '1');
            $second = $this->runPublishScenario($base, $bin, $script, '1001', '2');

            $this->assertSame('assets-build-1001-1', $first['ref']);
            $this->assertSame('assets-build-1001-2', $second['ref']);
            $this->assertSame('https://cdn.jsdelivr.net/gh/kodmial/taxi@assets-build-1001-1', $first['url']);
            $this->assertSame('https://cdn.jsdelivr.net/gh/kodmial/taxi@assets-build-1001-2', $second['url']);
            $this->assertNotSame($first['url'], $second['url']);

            foreach ([$first, $second] as $run) {
                $this->assertTrue($run['process']->isSuccessful(), $run['process']->getErrorOutput());
                $this->assertStringNotContainsString($run['token'], $run['gitLog']);
                $this->assertStringNotContainsString($run['token'], $run['curlLog']);
                $this->assertStringNotContainsString('--force', $run['gitLog']);
                $this->assertStringNotContainsString('x-access-token:'.$run['token'], $run['gitLog']);
                $this->assertStringContainsString('https://github.com/kodmial/taxi.git', $run['gitLog']);
                $this->assertStringContainsString('HEAD:refs/heads/'.$run['ref'], $run['gitLog']);
                $this->assertStringContainsString('credential.helper', $run['gitLog']);
                $this->assertStringContainsString('git-credential-actions', $run['gitLog']);
                $this->assertDoesNotMatchRegularExpression('/refs\/heads\/assets-build(?:\s|$)/', $run['gitLog']);

                foreach (['manifest.json', 'assets/app.js', 'assets/app.css', 'fonts/app.woff2'] as $file) {
                    $this->assertStringContainsString($run['url'].'/build/'.$file, $run['curlLog']);
                }

                $helper = $run['runnerTemp'].'/git-credential-actions';
                $this->assertFileExists($helper);
                $this->assertStringNotContainsString($run['token'], file_get_contents($helper));
                $credential = new Process([$helper, 'get'], null, ['GITHUB_TOKEN' => $run['token']]);
                $credential->mustRun();
                $this->assertStringContainsString('username=x-access-token', $credential->getOutput());
                $this->assertStringContainsString('password='.$run['token'], $credential->getOutput());
            }

            $this->assertStringNotContainsString('@assets-build-1001-2', $first['curlLog']);
        } finally {
            $this->removeDirectory($base);
        }
    }

    public function test_publish_script_fails_when_any_manifest_asset_missing_from_cdn(): void
    {
        $script = $this->publishScript();
        $base = $this->makeTempDir('taxi-publish-missing-asset-');

        try {
            $bin = $base.'/bin';
            mkdir($bin, 0777, true);
            $this->writeExecutable($bin.'/git', "#!/bin/sh\nprintf '%s\\n' \"\$*\" >> \"\$GIT_LOG\"\nexit 0\n");
            $this->writeExecutable($bin.'/curl', <<<'SH'
#!/bin/sh
printf '%s\n' "$*" >> "$CURL_LOG"
url=""
for arg in "$@"; do
  url="$arg"
done
status=200
if [ -n "${CURL_FAIL_PATTERN:-}" ]; then
  case "$url" in
    *"$CURL_FAIL_PATTERN"*) status=404 ;;
  esac
fi
printf '%s' "$status"
SH);
            $this->writeExecutable($bin.'/sleep', "#!/bin/sh\nexit 0\n");

            $run = $this->runPublishScenario($base, $bin, $script, '1002', '1', 'fonts/app.woff2');

            $this->assertFalse($run['process']->isSuccessful());
            $this->assertSame('', $run['ref']);
            $this->assertSame('', $run['url']);
            $this->assertStringContainsString('CDN did not serve all 4 build files', $run['process']->getErrorOutput());

            foreach (['manifest.json', 'assets/app.js', 'assets/app.css', 'fonts/app.woff2'] as $file) {
                $this->assertStringContainsString('@assets-build-1002-1/build/'.$file, $run['curlLog']);
            }
        } finally {
            $this->removeDirectory($base);
        }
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
        $script = $this->read('scripts/test-hosting-tunnel.sh');
        $this->assertStringContainsString('DURATION_SECONDS', $workflow);
        $this->assertStringContainsString('health_ok', $script);
        $this->assertStringContainsString('root_ok', $script);
        $this->assertStringContainsString('restart_tunnel', $script);
        $this->assertStringContainsString('Public health check failed with HTTP error', $script);
        $this->assertStringContainsString('Laravel server exited unexpectedly', $script);
        $this->assertStringContainsString('Public tunnel exited unexpectedly', $script);
        $this->assertStringContainsString('Cloudflare quick tunnel unavailable; falling back to Tunnelmole', $script);
        $this->assertStringContainsString('interruptible_sleep "$POLL_INTERVAL"', $script);
        $this->assertStringContainsString('sleep "$1" &', $script);
        $this->assertStringContainsString('wait "$SLEEP_PID"', $script);
        $this->assertStringContainsString('stop_interruptible_sleep', $script);
        $this->assertStringContainsString('bash scripts/test-hosting-tunnel.sh start', $workflow);
        $this->assertStringContainsString('bash scripts/test-hosting-tunnel.sh hold', $workflow);
        $this->assertStringContainsString('bash scripts/test-hosting-tunnel.sh stop', $workflow);
        $testScript = $this->read('scripts/test-hosting-tunnel.test.sh');
        $this->assertStringContainsString('"$SUPERVISOR" health', $testScript);
        $this->assertStringContainsString('"$SUPERVISOR" restart', $testScript);
        $this->assertStringContainsString('cmd_health', $script);
        $this->assertStringContainsString('cmd_restart', $script);

        $laravelPos = strpos($workflow, '- name: Start Laravel application');
        $tunnelPos = strpos($workflow, '- name: Start tunnel with Cloudflare quick tunnel and Tunnelmole fallback');
        $this->assertNotFalse($laravelPos);
        $this->assertNotFalse($tunnelPos);
        $this->assertLessThan($tunnelPos, $laravelPos, 'Laravel must start before tunnel health wait');
    }

    public function test_tunnel_supervisor_retries_health_escalates_cleanup_and_dumps_diagnostics(): void
    {
        $script = $this->read('scripts/test-hosting-tunnel.sh');
        $testScript = $this->read('scripts/test-hosting-tunnel.test.sh');

        $this->assertStringContainsString('HEALTH_RETRIES="${TUNNEL_HEALTH_RETRIES:-12}"', $script);
        $this->assertStringContainsString('HEALTH_RETRY_DELAY="${TUNNEL_HEALTH_RETRY_DELAY:-15}"', $script);
        $this->assertStringContainsString('wait_for_health()', $script);
        $this->assertStringContainsString('sleep "$HEALTH_RETRY_DELAY"', $script);
        $this->assertStringContainsString('if wait_for_health "$base"; then', $script);
        $this->assertStringContainsString('if ! wait_for_health "$(check_base)"; then', $script);

        $this->assertStringContainsString('trap cleanup_on_exit EXIT', $script);
        $this->assertStringContainsString("trap 'on_hold_signal TERM' TERM", $script);
        $this->assertStringContainsString("trap 'on_hold_signal INT' INT", $script);
        $this->assertStringContainsString('kill -TERM "$pid"', $script);
        $this->assertStringContainsString('kill -KILL "$pid"', $script);
        $this->assertStringContainsString('ps -o stat= -p "$pid"', $script);
        $this->assertStringContainsString('stop_laravel', $script);
        $this->assertStringContainsString('cleanup_resources', $script);

        $this->assertStringContainsString('dump_diagnostics()', $script);
        $this->assertStringContainsString('Tunnel restart failed after 2 attempts', $script);
        $this->assertStringContainsString('Laravel server exited unexpectedly; stopping test hosting', $script);
        $this->assertStringNotContainsString('tunnel.marker', $script);

        $this->assertStringContainsString('wait for health after start', $testScript);
        $this->assertStringContainsString('restart final failure', $testScript);
        $this->assertStringContainsString('hold unrecoverable failure exit 1', $testScript);
        $this->assertStringContainsString('no-change publish_url', $testScript);
        $this->assertStringContainsString('final workflow step', $testScript);
    }

    public function test_workflow_publishes_url_summary_and_artifact(): void
    {
        $workflow = $this->read('.github/workflows/test-hosting.yml');

        $this->assertStringContainsString('$GITHUB_STEP_SUMMARY', $workflow);
        $this->assertStringContainsString('echo "Public URL: $BASE_URL"', $workflow);
        $this->assertStringContainsString('Tunnel URL: $url', $this->read('scripts/test-hosting-tunnel.sh'));
        $this->assertStringContainsString('overwrite: true', $workflow);
        $this->assertStringContainsString('Public URL updated after tunnel restart', $this->read('scripts/test-hosting-tunnel.sh'));
        $this->assertStringContainsString('> .test-hosting/tunnel-url.txt', $workflow);
        $this->assertStringContainsString('uses: actions/upload-artifact@v4', $workflow);
        $this->assertStringContainsString('name: tunnel-url', $workflow);
        $this->assertStringContainsString('path: .test-hosting/tunnel-url.txt', $workflow);
        $this->assertStringContainsString('if-no-files-found: error', $workflow);
    }

    public function test_workflow_emits_live_url_notice_and_truncates_log_only_on_provider_start(): void
    {
        $script = $this->read('scripts/test-hosting-tunnel.sh');
        $workflow = $this->read('.github/workflows/test-hosting.yml');
        $testScript = $this->read('scripts/test-hosting-tunnel.test.sh');
        $readme = $this->read('README.md');

        $this->assertStringContainsString('::notice title=Test hosting URL::%s\n', $script);
        $this->assertSame(2, substr_count($script, 'emit_url_notice "$url"'));
        $this->assertSame(2, substr_count($script, ': > "$LOG_FILE"'));
        $this->assertStringNotContainsString("mkdir -p \"\$STATE_DIR\" \"\$LOG_DIR\" \"\$(dirname \"\$URL_FILE\")\"\n: > \"\$LOG_FILE\"", $script);
        $this->assertStringNotContainsString('Live summary reflects the new URL immediately', $script);
        $this->assertStringContainsString('Test hosting hold active', $script);
        $this->assertStringContainsString('Test hosting hold active', $testScript);
        $this->assertStringContainsString('live URL notice on start and tunnel switch', $testScript);
        $this->assertStringContainsString('tunnel log preserved outside provider start', $testScript);
        $this->assertStringContainsString('live hold step log', $workflow);
        $this->assertStringContainsString('::notice', $readme);
    }

    public function test_workflow_always_cleans_up_tunnel_php_and_ephemeral_sqlite(): void
    {
        $workflow = $this->read('.github/workflows/test-hosting.yml');

        $this->assertStringContainsString('- name: Stop tunnel and remove ephemeral database', $workflow);
        $this->assertStringContainsString('if: always()', $workflow);
        $this->assertStringContainsString('kill "$pid"', $workflow);
        $this->assertStringContainsString('stop_provider', $this->read('scripts/test-hosting-tunnel.sh'));
        $this->assertStringContainsString('bash scripts/test-hosting-tunnel.sh stop', $workflow);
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

    public function test_tunnel_supervisor_script_tests_pass_offline(): void
    {
        $script = $this->read('scripts/test-hosting-tunnel.test.sh');
        $this->assertStringContainsString('ALL TUNNEL SUPERVISOR TESTS PASSED', $script);

        $process = new Process(['bash', 'scripts/test-hosting-tunnel.test.sh'], $this->root);
        $process->setTimeout(120);
        $process->mustRun();

        $this->assertStringContainsString('ALL TUNNEL SUPERVISOR TESTS PASSED', $process->getOutput());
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
        $this->assertStringNotContainsString('Pinggy', $readme);
        $this->assertStringContainsString('assets-build-<run_id>-<run_attempt>', $readme);
        $this->assertStringContainsString('contents: read', $readme);
        $this->assertStringContainsString('contents: write', $readme);
    }

    /**
     * @return array<string, string>
     */
    private function workflowSteps(string $workflow, string $job): array
    {
        $block = $this->jobBlock($workflow, $job);
        preg_match_all('/^      - name: (.+)$/m', $block, $matches, PREG_OFFSET_CAPTURE);

        $steps = [];
        $count = count($matches[0]);
        for ($i = 0; $i < $count; $i++) {
            $name = trim($matches[1][$i][0]);
            $start = $matches[0][$i][1];
            $end = $i + 1 < $count ? $matches[0][$i + 1][1] : strlen($block);
            $this->assertArrayNotHasKey($name, $steps, 'Duplicate workflow step name in '.$job.': '.$name);
            $steps[$name] = substr($block, $start, $end - $start);
        }

        $this->assertNotEmpty($steps, 'No steps found for job '.$job);

        return $steps;
    }

    private function jobBlock(string $workflow, string $job): string
    {
        $jobsOffset = strpos($workflow, "jobs:\n");
        $this->assertNotFalse($jobsOffset, 'Workflow has no jobs section');
        $jobs = substr($workflow, $jobsOffset + strlen("jobs:\n"));

        $pattern = '/^  '.preg_quote($job, '/').':\n(.*?)(?=^  [a-zA-Z0-9_-]+:\n|\z)/ms';
        $this->assertSame(1, preg_match($pattern, $jobs, $matches), 'Missing job block: '.$job);

        return $matches[1];
    }

    /**
     * @return array<string, mixed>
     */
    private function parsedWorkflow(): array
    {
        if ($this->parsedWorkflow !== null) {
            return $this->parsedWorkflow;
        }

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

        $this->parsedWorkflow = json_decode($parse->getOutput(), true, 512, JSON_THROW_ON_ERROR);

        return $this->parsedWorkflow;
    }

    private function publishScript(): string
    {
        foreach ($this->parsedWorkflow()['jobs']['publish-assets']['steps'] as $step) {
            if (($step['name'] ?? '') === 'Publish frontend assets to immutable CDN ref') {
                return $step['run'];
            }
        }

        $this->fail('Missing publish step in workflow');
    }

    /**
     * @return array{process: Process, gitLog: string, curlLog: string, githubOutput: string, runnerTemp: string, token: string, ref: string, url: string}
     */
    private function runPublishScenario(string $base, string $bin, string $script, string $runId, string $attempt, ?string $failPattern = null): array
    {
        $scenario = $base.'/run-'.$runId.'-'.$attempt;
        $runnerTemp = $scenario.'/runner-temp';
        $build = $runnerTemp.'/assets-build/build';
        mkdir($build.'/assets', 0777, true);
        mkdir($build.'/fonts', 0777, true);
        file_put_contents($build.'/manifest.json', json_encode([
            'resources/js/app.js' => ['file' => 'assets/app.js', 'src' => 'resources/js/app.js', 'isEntry' => true],
            'resources/css/app.css' => ['file' => 'assets/app.css', 'src' => 'resources/css/app.css', 'isEntry' => true],
            'resources/fonts/app.woff2' => ['file' => 'fonts/app.woff2', 'src' => 'resources/fonts/app.woff2'],
        ], JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR));
        file_put_contents($build.'/assets/app.js', 'console.log("taxi");');
        file_put_contents($build.'/assets/app.css', 'body{margin:0}');
        file_put_contents($build.'/fonts/app.woff2', 'mock-font');

        $scriptPath = $scenario.'/publish.sh';
        file_put_contents($scriptPath, $script);
        $githubOutput = $scenario.'/github-output';
        $gitLog = $scenario.'/git.log';
        $curlLog = $scenario.'/curl.log';
        $token = 'ghs_mock_secret_token_should_never_appear_in_args';

        $env = array_merge(getenv(), [
            'PATH' => $bin.':'.(getenv('PATH') ?: '/usr/bin:/bin'),
            'RUNNER_TEMP' => $runnerTemp,
            'GITHUB_OUTPUT' => $githubOutput,
            'GITHUB_REPOSITORY' => 'kodmial/taxi',
            'GITHUB_RUN_ID' => $runId,
            'GITHUB_RUN_ATTEMPT' => $attempt,
            'GITHUB_SHA' => '0123456789abcdef0123456789abcdef01234567',
            'GITHUB_TOKEN' => $token,
            'GIT_LOG' => $gitLog,
            'CURL_LOG' => $curlLog,
        ]);
        if ($failPattern !== null) {
            $env['CURL_FAIL_PATTERN'] = $failPattern;
        }

        $process = new Process(['bash', $scriptPath], $scenario, $env);
        $process->run();

        return [
            'process' => $process,
            'gitLog' => is_file($gitLog) ? file_get_contents($gitLog) : '',
            'curlLog' => is_file($curlLog) ? file_get_contents($curlLog) : '',
            'githubOutput' => is_file($githubOutput) ? file_get_contents($githubOutput) : '',
            'runnerTemp' => $runnerTemp,
            'token' => $token,
            'ref' => $this->outputValue($githubOutput, 'asset_ref'),
            'url' => $this->outputValue($githubOutput, 'asset_url'),
        ];
    }

    private function outputValue(string $path, string $key): string
    {
        if (! is_file($path)) {
            return '';
        }

        if (preg_match('/^'.preg_quote($key, '/').'=(.*)$/m', file_get_contents($path), $matches)) {
            return $matches[1];
        }

        return '';
    }

    private function makeTempDir(string $prefix): string
    {
        $dir = sys_get_temp_dir().'/'.$prefix.bin2hex(random_bytes(6));
        mkdir($dir, 0777, true);

        return $dir;
    }

    private function writeExecutable(string $path, string $contents): void
    {
        file_put_contents($path, $contents);
        chmod($path, 0755);
    }

    private function removeDirectory(string $dir): void
    {
        if (! is_dir($dir)) {
            return;
        }

        $iterator = new \RecursiveIteratorIterator(
            new \RecursiveDirectoryIterator($dir, \FilesystemIterator::SKIP_DOTS),
            \RecursiveIteratorIterator::CHILD_FIRST
        );

        foreach ($iterator as $item) {
            $item->isDir() ? rmdir($item->getPathname()) : unlink($item->getPathname());
        }

        rmdir($dir);
    }

    private function read(string $relativePath): string
    {
        $contents = file_get_contents($this->root.'/'.$relativePath);
        $this->assertIsString($contents, $relativePath);

        return $contents;
    }
}
