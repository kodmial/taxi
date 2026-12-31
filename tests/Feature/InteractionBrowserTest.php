<?php

namespace Tests\Feature;

use App\Models\DriverProfile;
use App\Models\Order;
use App\Models\User;
use App\Models\UserLocation;
use Illuminate\Support\Facades\DB;
use Symfony\Component\Process\Process;
use Tests\TestCase;

class InteractionBrowserTest extends TestCase
{
    private string $tempDir = '';

    /** @var array<int, Process> */
    private array $servers = [];

    /** @var array<int, resource> */
    private array $reservedSockets = [];

    protected function tearDown(): void
    {
        $this->stopServers();
        $this->releaseReservedSockets();
        $this->cleanupTempDir();

        parent::tearDown();
    }

    public function test_real_browser_interactions_run_with_isolated_database_and_servers(): void
    {
        $manifestPath = public_path('build/manifest.json');
        $specPath = base_path('tests/Browser/interaction.test.ts');
        $playwrightCli = base_path('node_modules/@playwright/test/cli.js');
        $playwrightPackage = base_path('node_modules/playwright/package.json');

        if (! is_file($manifestPath) || ! is_file($specPath) || ! is_file($playwrightCli) || ! is_file($playwrightPackage)) {
            $message = 'Built Vite assets, Playwright, and the browser interaction spec are required.';

            // Never let CI report green while none of the browser interaction checks actually run.
            if (filter_var(getenv('CI'), FILTER_VALIDATE_BOOLEAN)) {
                $this->fail($message);
            }

            $this->markTestSkipped($message);
        }

        $this->tempDir = sys_get_temp_dir().'/taxi-interaction-'.bin2hex(random_bytes(6));
        $this->assertTrue(mkdir($this->tempDir, 0700, true), 'Could not create the browser test temporary directory.');

        $databasePath = $this->tempDir.'/database.sqlite';
        $resultsPath = $this->tempDir.'/playwright-results';
        $originalSqliteDatabase = config('database.connections.sqlite.database');
        $originalDefaultConnection = config('database.default');

        try {
            config()->set('database.default', 'sqlite');
            config()->set('database.connections.sqlite.database', $databasePath);
            DB::purge('sqlite');
            touch($databasePath);

            $this->artisan('migrate', ['--force' => true])->assertExitCode(0);
            $this->seedFixtures();

            DB::disconnect('sqlite');
            DB::purge('sqlite');

            $keyPort = $this->reservePort();
            $keyBaseUrl = "http://127.0.0.1:{$keyPort}";
            $this->startServer($keyPort, $databasePath, 'test-map-key');

            $noKeyPort = $this->reservePort();
            $noKeyBaseUrl = "http://127.0.0.1:{$noKeyPort}";
            $this->startServer($noKeyPort, $databasePath, '');

            $node = new Process(
                [
                    'node',
                    $playwrightCli,
                    'test',
                    'tests/Browser/interaction.test.ts',
                    '--workers=1',
                    '--reporter=list',
                    '--output='.$resultsPath,
                ],
                base_path(),
                $this->processEnvironment([
                    'PLAYWRIGHT_BASE_URL' => $keyBaseUrl,
                    'PLAYWRIGHT_NO_KEY_BASE_URL' => $noKeyBaseUrl,
                    'CI' => '1',
                ]),
            );
            $node->setTimeout(null);
            $node->start();

            $deadline = microtime(true) + 240;

            while ($node->isRunning()) {
                $this->drainServers();

                if (microtime(true) > $deadline) {
                    $node->stop(1);
                    $this->fail('Browser interaction check timed out after 240 seconds.');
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
        } finally {
            $this->stopServers();
            $this->releaseReservedSockets();

            config()->set('database.default', $originalDefaultConnection);
            config()->set('database.connections.sqlite.database', $originalSqliteDatabase);
            DB::purge('sqlite');

            $this->cleanupTempDir();
        }
    }

    private function seedFixtures(): void
    {
        User::factory()->client()->create(['email' => 'client-geo@example.test']);
        User::factory()->client()->create(['email' => 'client-order@example.test']);
        User::factory()->client()->create(['email' => 'client-nokey@example.test']);

        User::factory()
            ->driver()
            ->withVehicleProfile()
            ->create([
                'email' => 'driver-online@example.test',
                'is_online' => false,
            ]);

        $driverOrders = User::factory()
            ->driver()
            ->withVehicleProfile()
            ->create([
                'email' => 'driver-orders@example.test',
                'is_online' => true,
            ]);

        $orderClient = User::factory()->client()->create(['email' => 'order-client@example.test']);
        UserLocation::factory()->create([
            'user_id' => $orderClient->id,
            'latitude' => 55.7501,
            'longitude' => 37.6001,
        ]);

        Order::factory()
            ->accepted()
            ->for($orderClient, 'client')
            ->for($driverOrders, 'driver')
            ->create([
                'pickup_address' => 'Pickup Street, 1',
                'pickup_lat' => 55.7558,
                'pickup_lng' => 37.6173,
                'destination_address' => 'Destination Avenue, 2',
                'destination_lat' => 55.7600,
                'destination_lng' => 37.6300,
            ]);

        $this->assertDatabaseHas('users', ['email' => 'driver-orders@example.test', 'is_online' => true]);
        $this->assertTrue(DriverProfile::where('user_id', $driverOrders->id)->exists());
    }

    private function reservePort(): int
    {
        $socket = @stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr);

        if ($socket === false) {
            $this->releaseReservedSockets();
            $this->fail("Could not reserve a loopback port: {$errstr} ({$errno})");
        }

        $name = (string) stream_socket_get_name($socket, false);
        $separator = strrpos($name, ':');
        $port = (int) substr($name, $separator + 1);
        $this->reservedSockets[] = $socket;

        return $port;
    }

    /**
     * Close every reservation socket before spawning a server. Reserved
     * listener sockets must never be inherited by a child php -S process,
     * otherwise that child keeps the port bound to an unaccepted backlog.
     */
    private function releaseReservedSockets(): void
    {
        foreach ($this->reservedSockets as $socket) {
            if (is_resource($socket)) {
                fclose($socket);
            }
        }

        $this->reservedSockets = [];
    }

    private function startServer(int $port, string $databasePath, string $mapKey): void
    {
        $router = base_path('vendor/laravel/framework/src/Illuminate/Foundation/resources/server.php');
        $this->assertFileExists($router, 'Laravel built-in server router is required.');

        $environment = $this->processEnvironment([
            'APP_ENV' => 'testing',
            'APP_KEY' => (string) config('app.key'),
            'APP_DEBUG' => 'false',
            'APP_URL' => "http://127.0.0.1:{$port}",
            'APP_LOCALE' => 'ru',
            'APP_FALLBACK_LOCALE' => 'en',
            'APP_FAKER_LOCALE' => 'en_US',
            'ASSET_URL' => '',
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
        ]);

        $this->releaseReservedSockets();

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

            if ($this->serverResponds($port)) {
                usleep(50000);
                $process->getIncrementalErrorOutput();

                if ($process->isRunning()) {
                    return;
                }

                continue;
            }

            usleep(100000);
        }

        $this->fail(
            "PHP server did not respond on port {$port}: "
            .trim($process->getErrorOutput()."\n".$process->getOutput()),
        );
    }

    /**
     * Confirm the launched PHP server actually accepts and answers an HTTP
     * request (a raw TCP connect could succeed through an inherited backlog).
     */
    private function serverResponds(int $port): bool
    {
        $connection = @stream_socket_client("tcp://127.0.0.1:{$port}", $errno, $errstr, 0.2);

        if (! is_resource($connection)) {
            return false;
        }

        stream_set_timeout($connection, 1);
        $request = "GET /up HTTP/1.1\r\nHost: 127.0.0.1:{$port}\r\nConnection: close\r\n\r\n";
        @fwrite($connection, $request);
        $statusLine = @fgets($connection);
        fclose($connection);

        return is_string($statusLine) && preg_match('#^HTTP/1\.[01] 200\b#', $statusLine) === 1;
    }

    private function processEnvironment(array $overrides): array
    {
        $inherited = getenv();

        if (! is_array($inherited)) {
            $inherited = [];
        }

        return array_merge($inherited, $overrides);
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

        $iterator = new \RecursiveIteratorIterator(
            new \RecursiveDirectoryIterator($this->tempDir, \FilesystemIterator::SKIP_DOTS),
            \RecursiveIteratorIterator::CHILD_FIRST,
        );

        foreach ($iterator as $item) {
            if ($item->isDir() && ! $item->isLink()) {
                @rmdir($item->getPathname());
            } else {
                @unlink($item->getPathname());
            }
        }

        @rmdir($this->tempDir);
        $this->tempDir = '';
    }
}
