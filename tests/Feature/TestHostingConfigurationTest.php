<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\URL;
use Symfony\Component\Process\Process;
use Tests\TestCase;

class TestHostingConfigurationTest extends TestCase
{
    public function test_asset_url_is_exposed_through_laravel_asset_helper(): void
    {
        config(['app.asset_url' => 'https://demo.trycloudflare.com']);

        $this->assertSame(
            'https://demo.trycloudflare.com/build/assets/app.css',
            asset('build/assets/app.css'),
        );
        $this->assertSame(
            'https://demo.trycloudflare.com/build/assets/app.js',
            URL::asset('build/assets/app.js'),
        );
    }

    public function test_asset_url_config_is_loaded_from_environment(): void
    {
        $previous = [
            'ASSET_URL' => $_ENV['ASSET_URL'] ?? null,
            'server' => $_SERVER['ASSET_URL'] ?? null,
        ];
        $previousPutenv = getenv('ASSET_URL');

        $_ENV['ASSET_URL'] = 'https://env.trycloudflare.com';
        $_SERVER['ASSET_URL'] = 'https://env.trycloudflare.com';
        putenv('ASSET_URL=https://env.trycloudflare.com');

        try {
            $config = require dirname(__DIR__, 2).'/config/app.php';

            $this->assertSame('https://env.trycloudflare.com', $config['asset_url']);
        } finally {
            if ($previous['ASSET_URL'] === null) {
                unset($_ENV['ASSET_URL']);
            } else {
                $_ENV['ASSET_URL'] = $previous['ASSET_URL'];
            }
            if ($previous['server'] === null) {
                unset($_SERVER['ASSET_URL']);
            } else {
                $_SERVER['ASSET_URL'] = $previous['server'];
            }
            $previousPutenv === false
                ? putenv('ASSET_URL')
                : putenv('ASSET_URL='.$previousPutenv);
        }
    }

    public function test_trusted_proxy_configuration_honors_forwarded_cloudflare_headers(): void
    {
        $result = $this->handleThroughHttpKernel('127.0.0.1');

        $this->assertSame(200, $result['status']);
        $this->assertTrue($result['secure']);
        $this->assertSame('demo.trycloudflare.com', $result['host']);
        $this->assertSame('https://demo.trycloudflare.com', $result['url']);
    }

    public function test_trusted_proxy_configuration_ignores_forwarded_headers_when_disabled(): void
    {
        $result = $this->handleThroughHttpKernel('');

        $this->assertSame(200, $result['status']);
        $this->assertFalse($result['secure']);
        $this->assertSame('127.0.0.1', $result['host']);
        $this->assertSame('http://127.0.0.1:8000', $result['url']);
    }

    public function test_trusted_proxy_configuration_does_not_trust_unlisted_proxy(): void
    {
        $result = $this->handleThroughHttpKernel('10.0.0.1');

        $this->assertSame(200, $result['status']);
        $this->assertFalse($result['secure']);
        $this->assertSame('127.0.0.1', $result['host']);
    }

    public function test_trusted_proxy_configuration_accepts_comma_separated_list(): void
    {
        $result = $this->handleThroughHttpKernel('127.0.0.1, 10.0.0.1');

        $this->assertSame(200, $result['status']);
        $this->assertTrue($result['secure']);
        $this->assertSame('demo.trycloudflare.com', $result['host']);
        $this->assertSame('https://demo.trycloudflare.com', $result['url']);
    }

    public function test_trusted_proxy_configuration_loads_from_dotenv_after_application_bootstrap(): void
    {
        $environmentDirectory = sys_get_temp_dir().'/taxi-env-'.bin2hex(random_bytes(8));
        mkdir($environmentDirectory, 0700, true);
        file_put_contents($environmentDirectory.'/.env.testing', "TRUSTED_PROXIES=127.0.0.1\n");

        try {
            $result = $this->handleThroughHttpKernel(null, $environmentDirectory);

            $this->assertSame(200, $result['status']);
            $this->assertTrue($result['secure']);
            $this->assertSame('demo.trycloudflare.com', $result['host']);
            $this->assertSame('https://demo.trycloudflare.com', $result['url']);
        } finally {
            @unlink($environmentDirectory.'/.env.testing');
            @rmdir($environmentDirectory);
        }
    }

    /**
     * @return array{status: int, secure: bool, host: string, url: string}
     */
    private function handleThroughHttpKernel(?string $trustedProxies, ?string $environmentPath = null): array
    {
        $root = dirname(__DIR__, 2);
        $bootstrap = var_export($root.'/bootstrap/app.php', true);
        $autoload = var_export($root.'/vendor/autoload.php', true);
        $clearTrustedProxies = $trustedProxies === null
            ? "putenv('TRUSTED_PROXIES');\nunset(\$_ENV['TRUSTED_PROXIES'], \$_SERVER['TRUSTED_PROXIES']);\n"
            : '';
        $useEnvironmentPath = $environmentPath === null
            ? ''
            : '$app->useEnvironmentPath('.var_export($environmentPath, true).");\n";

        $script = <<<PHP
{$clearTrustedProxies}require {$autoload};
\$app = require {$bootstrap};
{$useEnvironmentPath}\$kernel = \$app->make(Illuminate\\Contracts\\Http\\Kernel::class);
\$request = Illuminate\\Http\\Request::create('/up', 'GET', [], [], [], [
    'REMOTE_ADDR' => '127.0.0.1',
    'HTTP_HOST' => '127.0.0.1:8000',
    'HTTP_X_FORWARDED_PROTO' => 'https',
    'HTTP_X_FORWARDED_HOST' => 'demo.trycloudflare.com',
]);
\$response = \$kernel->handle(\$request);
echo json_encode([
    'status' => \$response->getStatusCode(),
    'secure' => \$request->isSecure(),
    'host' => \$request->getHost(),
    'url' => \$request->getSchemeAndHttpHost(),
]);
PHP;

        $environment = [
            'APP_ENV' => 'testing',
            'APP_KEY' => 'base64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
            'CACHE_STORE' => 'array',
            'SESSION_DRIVER' => 'array',
        ];

        if ($trustedProxies !== null) {
            $environment['TRUSTED_PROXIES'] = $trustedProxies;
        }

        $process = new Process(['php', '-r', $script], $root, $environment);
        $process->mustRun();

        $payload = $process->getOutput();
        $this->assertJson($payload);

        $result = json_decode($payload, true, 512, JSON_THROW_ON_ERROR);
        $this->assertIsArray($result);
        $this->assertSame(['status', 'secure', 'host', 'url'], array_keys($result));
        $this->assertIsInt($result['status']);
        $this->assertIsBool($result['secure']);
        $this->assertIsString($result['host']);
        $this->assertIsString($result['url']);

        return $result;
    }
}
