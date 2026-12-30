<?php

namespace Tests\Feature;

use App\Models\Order;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Symfony\Component\Process\Process;
use Tests\TestCase;

class PwaServiceWorkerTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
    }

    public function test_public_service_worker_is_built_with_package_version_and_git_sha(): void
    {
        $package = json_decode((string) file_get_contents(base_path('package.json')), true, 512, JSON_THROW_ON_ERROR);
        $version = $package['version'] ?? null;
        $this->assertIsString($version);
        $this->assertNotSame('', trim($version));

        $git = new Process(['git', 'rev-parse', '--short', 'HEAD'], base_path());
        $git->mustRun();
        $sha = trim($git->getOutput());
        $this->assertMatchesRegularExpression('/^[0-9a-f]+$/', $sha);

        $path = public_path('sw.js');
        $this->assertFileExists($path);

        $sw = (string) file_get_contents($path);
        $packageVersion = preg_quote(trim($version), '/');

        $this->assertStringNotContainsString('__SW_VERSION__', $sw);
        $this->assertMatchesRegularExpression("/const SW_VERSION = '{$packageVersion}-[0-9a-f]+';/", $sw);
        $this->assertMatchesRegularExpression("/const CACHE_NAME = 'taxi-static-{$packageVersion}-[0-9a-f]+';/", $sw);
        $this->assertStringContainsString("const OFFLINE_URL = '/offline.html';", $sw);
        $this->assertStringContainsString("const STATIC_ASSET_PREFIX = '/build/assets/';", $sw);

        $builtVersion = null;
        $builtCache = null;
        if (preg_match("/const SW_VERSION = '([^']+)';/", $sw, $versionMatch) === 1
            && preg_match("/const CACHE_NAME = '([^']+)';/", $sw, $cacheMatch) === 1) {
            $builtVersion = $versionMatch[1];
            $builtCache = $cacheMatch[1];
        }
        $this->assertIsString($builtVersion);
        $this->assertIsString($builtCache);
        $this->assertSame('taxi-static-'.$builtVersion, $builtCache);
        $this->assertStringStartsWith(trim($version).'-', $builtVersion);

        $template = (string) file_get_contents(resource_path('pwa/sw.js'));
        $this->assertStringContainsString('__SW_VERSION__', $template);
    }

    public function test_service_worker_contract_only_caches_static_assets_and_offline_page(): void
    {
        $sw = (string) file_get_contents(public_path('sw.js'));

        $this->assertStringContainsString("addEventListener('install'", $sw);
        $this->assertStringContainsString("addEventListener('activate'", $sw);
        $this->assertStringContainsString("addEventListener('fetch'", $sw);
        $this->assertStringContainsString("request.method !== 'GET'", $sw);
        $this->assertStringContainsString("request.mode === 'navigate'", $sw);
        $this->assertStringContainsString("cache.match(OFFLINE_URL)", $sw);
        $this->assertStringContainsString("key !== CACHE_NAME", $sw);
        $this->assertStringContainsString('caches.delete(key)', $sw);
        $this->assertStringContainsString("response.redirected !== true", $sw);
        $this->assertStringNotContainsString('/api/', $sw);
        $this->assertStringNotContainsString('/login', $sw);
        $this->assertStringNotContainsString('/register', $sw);
    }

    public function test_service_worker_and_offline_page_are_served_with_expected_mime_types(): void
    {
        $swFile = (string) file_get_contents(public_path('sw.js'));
        $swResponse = $this->get('/sw.js');

        $swResponse->assertOk();
        $this->assertSame('application/javascript', $swResponse->headers->get('Content-Type'));
        $this->assertStringContainsString('no-cache', (string) $swResponse->headers->get('Cache-Control'));
        $this->assertSame($swFile, $swResponse->getContent());

        $offlineFile = (string) file_get_contents(public_path('offline.html'));
        $offlineResponse = $this->get('/offline.html');

        $offlineResponse->assertOk();
        $this->assertStringStartsWith('text/html', (string) $offlineResponse->headers->get('Content-Type'));
        $this->assertSame($offlineFile, $offlineResponse->getContent());
    }

    public function test_offline_page_is_static_and_contains_no_private_data_or_app_shell(): void
    {
        $path = public_path('offline.html');
        $this->assertFileExists($path);

        $html = (string) file_get_contents($path);

        $this->assertStringContainsString('<!DOCTYPE html>', $html);
        $this->assertStringContainsString('name="viewport"', $html);
        $this->assertStringContainsString('viewport-fit=cover', $html);
        $this->assertStringContainsString('Нет подключения', $html);
        $this->assertStringNotContainsString('csrf-token', $html);
        $this->assertStringNotContainsString('_token', $html);
        $this->assertStringNotContainsString('/api/', $html);
        $this->assertStringNotContainsString('orders', $html);
        $this->assertStringNotContainsString('XSRF', $html);
        $this->assertStringNotContainsString('csrf', strtolower($html));
        $this->assertStringNotContainsString('<script', strtolower($html));
    }

    public function test_client_and_driver_pages_render_the_service_worker_flag_meta(): void
    {
        $this->assertTrue((bool) config('pwa.sw_enabled'));

        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();

        foreach ([
            [$client, '/client'],
            [$driver, '/driver'],
            [$driver, '/driver/profile'],
        ] as [$user, $url]) {
            $html = $this->actingAs($user)->get($url)->assertOk()->getContent();

            $this->assertStringContainsString(
                '<meta name="pwa-sw-enabled" content="1">',
                $html,
                $url,
            );
        }

        Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create();

        $html = $this->actingAs($driver)->get('/driver/orders/active')->assertOk()->getContent();

        $this->assertStringContainsString(
            '<meta name="pwa-sw-enabled" content="1">',
            $html,
            '/driver/orders/active',
        );
    }

    public function test_pwa_sw_enabled_false_renders_disabled_meta_conflicting_with_no_registration_contract(): void
    {
        config()->set('pwa.sw_enabled', false);

        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();

        foreach ([
            [$client, '/client'],
            [$driver, '/driver'],
        ] as [$user, $url]) {
            $html = $this->actingAs($user)->get($url)->assertOk()->getContent();

            $this->assertStringContainsString(
                '<meta name="pwa-sw-enabled" content="0">',
                $html,
                $url,
            );
            $this->assertStringNotContainsString(
                '<meta name="pwa-sw-enabled" content="1">',
                $html,
                $url,
            );
        }
    }

    public function test_meta_rendering_does_not_depend_on_app_env(): void
    {
        $client = User::factory()->client()->create();

        foreach (['local', 'testing', 'staging', 'production'] as $environment) {
            config()->set('app.env', $environment);
            config()->set('pwa.sw_enabled', true);

            $html = $this->actingAs($client)->get('/client')->assertOk()->getContent();
            $this->assertStringContainsString('<meta name="pwa-sw-enabled" content="1">', $html, $environment);

            config()->set('pwa.sw_enabled', false);
            $html = $this->actingAs($client)->get('/client')->assertOk()->getContent();
            $this->assertStringContainsString('<meta name="pwa-sw-enabled" content="0">', $html, $environment);
        }
    }

    public function test_login_and_register_pages_do_not_enable_service_worker_registration(): void
    {
        foreach (['/login', '/register'] as $url) {
            $html = $this->get($url)->assertOk()->getContent();

            $this->assertStringNotContainsString('pwa-sw-enabled', $html, $url);
            $this->assertStringNotContainsString('<meta name="pwa-sw-enabled" content="1">', $html, $url);
        }
    }

    public function test_pwa_sw_enabled_environment_flag_defaults_true_and_can_disable(): void
    {
        $envDirectory = sys_get_temp_dir().'/taxi-pwa-env-'.bin2hex(random_bytes(8));
        mkdir($envDirectory, 0700, true);

        try {
            foreach ([
                ['', true],
                ['true', true],
                ['1', true],
                ['false', false],
                ['0', false],
            ] as [$value, $expected]) {
                $environment = [
                    'APP_ENV' => 'testing',
                    'APP_KEY' => 'base64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
                    'CACHE_STORE' => 'array',
                    'SESSION_DRIVER' => 'array',
                    'PWA_SW_ENABLED' => false,
                    'TAXI_TEST_ENV_PATH' => $envDirectory,
                ];

                if ($value !== '') {
                    $environment['PWA_SW_ENABLED'] = $value;
                }

                $script = <<<'PHP'
require 'vendor/autoload.php';
$app = require 'bootstrap/app.php';
$app->useEnvironmentPath(getenv('TAXI_TEST_ENV_PATH'));
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
echo json_encode(config('pwa.sw_enabled'));
PHP;

                $process = new Process(['php', '-r', $script], base_path(), $environment);
                $process->mustRun();

                $this->assertSame($expected, json_decode($process->getOutput(), true, 512, JSON_THROW_ON_ERROR), "PWA_SW_ENABLED={$value}");
            }
        } finally {
            @rmdir($envDirectory);
        }
    }
}
