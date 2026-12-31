<?php

namespace Tests\Feature;

use App\Models\DriverProfile;
use App\Models\Order;
use App\Models\User;
use App\Models\UserLocation;
use Illuminate\Support\Facades\DB;
use Symfony\Component\Process\Process;
use Tests\TestCase;

class LocationButtonBrowserTest extends TestCase
{
    private string $tempDir = '';

    /** @var array<int, Process> */
    private array $servers = [];

    protected function tearDown(): void
    {
        $this->stopServers();
        $this->cleanupTempDir();

        parent::tearDown();
    }

    public function test_real_map_routes_run_the_location_button_browser_check(): void
    {
        $manifestPath = public_path('build/manifest.json');
        $scriptPath = base_path('scripts/location-button-check.mjs');
        $playwrightPackage = base_path('node_modules/playwright/package.json');

        if (! is_file($manifestPath) || ! is_file($scriptPath) || ! is_file($playwrightPackage)) {
            $message = 'Built Vite assets, Playwright, and the location button check script are required.';

            // Never let CI report green while none of the browser location checks actually run.
            if (filter_var(getenv('CI'), FILTER_VALIDATE_BOOLEAN)) {
                $this->fail($message);
            }

            $this->markTestSkipped($message);
        }

        $this->tempDir = sys_get_temp_dir().'/taxi-location-button-'.bin2hex(random_bytes(6));
        $this->assertTrue(mkdir($this->tempDir, 0700, true), 'Could not create the browser test temporary directory.');

        $databasePath = $this->tempDir.'/database.sqlite';
        $configPath = $this->tempDir.'/config.json';
        $originalSqliteDatabase = config('database.connections.sqlite.database');
        $originalDefaultConnection = config('database.default');

        try {
            config()->set('database.default', 'sqlite');
            config()->set('database.connections.sqlite.database', $databasePath);
            DB::purge('sqlite');
            touch($databasePath);

            $this->artisan('migrate', ['--force' => true])->assertExitCode(0);

            $this->seedRoutes();

            DB::disconnect('sqlite');
            DB::purge('sqlite');

            [$keyPort, $noKeyPort] = $this->reservePorts();
            $keyBaseUrl = "http://127.0.0.1:{$keyPort}";
            $noKeyBaseUrl = "http://127.0.0.1:{$noKeyPort}";

            $this->startServer($keyPort, $databasePath, 'test-map-key');
            $this->startServer($noKeyPort, $databasePath, '');

            $config = [
                'keyBaseUrl' => $keyBaseUrl,
                'noKeyBaseUrl' => $noKeyBaseUrl,
                'routes' => [
                    ['name' => 'client-home', 'route' => '/client', 'email' => 'client-home@example.test'],
                    ['name' => 'client-active-order', 'route' => '/client/orders/active', 'email' => 'client-active@example.test'],
                    ['name' => 'driver-home', 'route' => '/driver', 'email' => 'driver-home@example.test'],
                    ['name' => 'driver-active-order', 'route' => '/driver/orders/active', 'email' => 'driver-active@example.test'],
                ],
                'viewports' => [
                    ['width' => 360, 'height' => 800],
                    ['width' => 390, 'height' => 844],
                    ['width' => 430, 'height' => 932],
                ],
            ];

            file_put_contents($configPath, json_encode($config, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES));

            $node = new Process(['node', $scriptPath, '--config', $configPath], base_path());
            $node->setTimeout(null);
            $node->start();

            $deadline = microtime(true) + 240;

            while ($node->isRunning()) {
                $this->drainServers();

                if (microtime(true) > $deadline) {
                    $node->stop(1);
                    $this->fail('Location button browser check timed out after 240 seconds.');
                }

                usleep(50000);
            }

            $exitCode = $node->wait();
            $this->drainServers();

            $this->assertSame(
                0,
                $exitCode,
                trim($node->getErrorOutput()."\n".$node->getOutput()),
            );

            $summary = json_decode(trim($node->getOutput()), true);
            $this->assertIsArray($summary, $node->getOutput());
            $this->assertSame(4, $summary['routes'] ?? null);
            $this->assertTrue($summary['noKey'] ?? false);
            $this->assertSame([360, 390, 430], array_column($summary['viewports'] ?? [], 'width'));
            $this->assertSame(
                ['client-home', 'client-active-order', 'driver-home', 'driver-active-order'],
                array_column($summary['interactions'] ?? [], 'name'),
            );

            foreach ($summary['interactions'] ?? [] as $interaction) {
                $this->assertTrue($interaction['layout'] ?? false, 'Layout check did not pass for '.($interaction['name'] ?? 'unknown'));
                $this->assertTrue($interaction['csp'] ?? false, 'CSP check did not pass for '.($interaction['name'] ?? 'unknown'));
                $this->assertTrue($interaction['errorCleared'] ?? false, 'Error recovery check did not pass for '.($interaction['name'] ?? 'unknown'));
                $this->assertTrue($interaction['pendingGuard'] ?? false, 'Pending guard check did not pass for '.($interaction['name'] ?? 'unknown'));
                $this->assertTrue($interaction['staleWatchRejected'] ?? false, 'Stale watch check did not pass for '.($interaction['name'] ?? 'unknown'));
                $this->assertTrue($interaction['freshWatchApplied'] ?? false, 'Fresh watch check did not pass for '.($interaction['name'] ?? 'unknown'));
            }
        } finally {
            $this->stopServers();

            config()->set('database.default', $originalDefaultConnection);
            config()->set('database.connections.sqlite.database', $originalSqliteDatabase);
            DB::purge('sqlite');

            $this->cleanupTempDir();
        }
    }

    private function seedRoutes(): void
    {
        $clientHome = User::factory()->client()->create(['email' => 'client-home@example.test']);

        $driverHome = User::factory()->driver()->create(['email' => 'driver-home@example.test']);

        $activeClient = User::factory()->client()->create(['email' => 'client-active@example.test']);
        $activeDriver = User::factory()->driver()->create([
            'email' => 'driver-active@example.test',
            'is_online' => true,
        ]);

        DriverProfile::factory()->create(['user_id' => $activeDriver->id]);
        UserLocation::factory()->create([
            'user_id' => $activeDriver->id,
            'latitude' => 55.7600,
            'longitude' => 37.6200,
        ]);

        Order::factory()
            ->accepted()
            ->for($activeClient, 'client')
            ->for($activeDriver, 'driver')
            ->create([
                'pickup_address' => 'Pickup Street, 1',
                'destination_address' => 'Destination Avenue, 2',
            ]);
    }

    private function reservePorts(): array
    {
        $sockets = [];
        $ports = [];

        for ($i = 0; $i < 2; $i++) {
            $socket = @stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr);

            if ($socket === false) {
                foreach ($sockets as $opened) {
                    fclose($opened);
                }

                $this->fail("Could not reserve a loopback port: {$errstr} ({$errno})");
            }

            $name = stream_socket_get_name($socket, false);
            $separator = strrpos((string) $name, ':');
            $ports[] = (int) substr((string) $name, $separator + 1);
            $sockets[] = $socket;
        }

        foreach ($sockets as $socket) {
            fclose($socket);
        }

        return $ports;
    }

    private function startServer(int $port, string $databasePath, string $mapKey): void
    {
        $router = base_path('vendor/laravel/framework/src/Illuminate/Foundation/resources/server.php');
        $this->assertFileExists($router, 'Laravel built-in server router is required.');

        $environment = [
            'APP_ENV' => 'testing',
            'APP_KEY' => (string) config('app.key'),
            'APP_DEBUG' => 'false',
            'APP_URL' => "http://127.0.0.1:{$port}",
            'APP_LOCALE' => 'ru',
            'APP_FALLBACK_LOCALE' => 'en',
            'APP_FAKER_LOCALE' => 'en_US',
            'DB_CONNECTION' => 'sqlite',
            'DB_DATABASE' => $databasePath,
            'DB_URL' => '',
            'SESSION_DRIVER' => 'database',
            'SESSION_SECURE_COOKIE' => 'false',
            'CACHE_STORE' => 'array',
            'QUEUE_CONNECTION' => 'sync',
            'MAIL_MAILER' => 'array',
            'BROADCAST_CONNECTION' => 'null',
            'BCRYPT_ROUNDS' => '4',
            'LOG_CHANNEL' => 'stderr',
            'LOG_LEVEL' => 'error',
            'YANDEX_MAPS_API_KEY' => $mapKey,
            'VITE_YANDEX_MAPS_API_KEY' => '',
        ];

        $process = new Process(
            [PHP_BINARY, '-S', "127.0.0.1:{$port}", $router],
            public_path(),
            $environment,
            null,
            null,
        );
        $process->start();
        $this->servers[] = $process;

        $deadline = microtime(true) + 15;

        while (microtime(true) < $deadline) {
            $process->getIncrementalOutput();
            $process->getIncrementalErrorOutput();

            if (! $process->isRunning()) {
                $this->fail(
                    "PHP server failed to start on port {$port} (exit {$process->getExitCode()}): "
                    .trim($process->getErrorOutput()."\n".$process->getOutput()),
                );
            }

            $connection = @fsockopen('127.0.0.1', $port, $errno, $errstr, 0.2);

            if (is_resource($connection)) {
                fclose($connection);

                return;
            }

            usleep(100000);
        }

        $this->fail(
            "PHP server did not accept connections on port {$port}: "
            .trim($process->getErrorOutput()."\n".$process->getOutput()),
        );
    }

    private function drainServers(): void
    {
        foreach ($this->servers as $server) {
            $server->getIncrementalOutput();
            $server->getIncrementalErrorOutput();
        }
    }

    private function stopServers(): void
    {
        foreach ($this->servers as $server) {
            try {
                if ($server->isRunning()) {
                    $server->stop(1);
                }
            } catch (\Throwable) {
                // Best-effort cleanup of temporary test servers.
            }
        }

        $this->servers = [];
    }

    private function cleanupTempDir(): void
    {
        if ($this->tempDir === '' || ! is_dir($this->tempDir)) {
            return;
        }

        foreach (glob($this->tempDir.'/*') ?: [] as $path) {
            if (is_file($path)) {
                @unlink($path);
            }
        }

        @rmdir($this->tempDir);
        $this->tempDir = '';
    }
}
