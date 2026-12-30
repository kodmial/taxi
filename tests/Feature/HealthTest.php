<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Cache\RateLimiting\Limit;
use Tests\TestCase;

class HealthTest extends TestCase
{
    public function test_health_returns_ok_when_all_checks_pass(): void
    {
        $response = $this->get('/health');

        $response->assertOk()
            ->assertHeader('Content-Type', 'application/json')
            ->assertExactJson(['status' => 'ok']);
    }

    public function test_health_reports_database_failure_without_leaking_details(): void
    {
        $databasePath = '/nonexistent/taxi-health-test.sqlite';
        config(['database.connections.sqlite.database' => $databasePath]);
        DB::purge('sqlite');

        $response = $this->get('/health');

        $response->assertStatus(503)
            ->assertExactJson(['status' => 'error'])
            ->assertDontSee($databasePath)
            ->assertDontSee('SQLSTATE')
            ->assertDontSee('Exception');
    }

    public function test_health_reports_missing_app_key(): void
    {
        config(['app.key' => null]);

        $this->get('/health')
            ->assertStatus(503)
            ->assertExactJson(['status' => 'error']);
    }

    public function test_health_reports_invalid_app_key_without_leaking_it(): void
    {
        foreach (
            ['short-secret-key', 'base64:not-valid-base64-secret', 'base64:'.base64_encode('too-short')] as $invalidKey
        ) {
            config(['app.key' => $invalidKey]);

            $response = $this->get('/health');

            $response->assertStatus(503)
                ->assertExactJson(['status' => 'error'])
                ->assertDontSee($invalidKey)
                ->assertDontSee('Encryption');
        }
    }

    public function test_health_reports_unwritable_storage_without_leaking_paths(): void
    {
        $unavailableStorage = tempnam(sys_get_temp_dir(), 'taxi-storage-');
        $this->assertIsString($unavailableStorage);
        $originalStoragePath = $this->app->storagePath();

        $this->app->useStoragePath($unavailableStorage);

        try {
            $response = $this->get('/health');

            $response->assertStatus(503)
                ->assertExactJson(['status' => 'error'])
                ->assertDontSee($unavailableStorage)
                ->assertDontSee('Exception');
        } finally {
            $this->app->useStoragePath($originalStoragePath);
            @unlink($unavailableStorage);
        }
    }

    public function test_health_reports_unwritable_storage_directory(): void
    {
        $root = sys_get_temp_dir().'/taxi-health-'.bin2hex(random_bytes(6));
        $directories = [
            'app/private',
            'app/public',
            'framework/cache/data',
            'framework/cache/locks',
            'framework/sessions',
            'framework/testing',
            'framework/views',
            'logs',
        ];

        mkdir($root, 0755, true);
        foreach ($directories as $directory) {
            mkdir($root.'/'.$directory, 0755, true);
        }

        $originalStoragePath = $this->app->storagePath();
        $logsPath = $root.'/logs';
        chmod($logsPath, 0555);

        if (is_writable($logsPath)) {
            rmdir($logsPath);
            file_put_contents($logsPath, 'not a directory');
        }

        $this->app->useStoragePath($root);

        try {
            $this->get('/health')
                ->assertStatus(503)
                ->assertExactJson(['status' => 'error']);
        } finally {
            $this->app->useStoragePath($originalStoragePath);
            @chmod($logsPath, 0755);
            $this->removeDirectory($root);
        }
    }

    public function test_health_reports_all_failed_checks_together(): void
    {
        config([
            'app.key' => '',
            'database.connections.sqlite.database' => '/nonexistent/taxi-all-fail.sqlite',
        ]);
        DB::purge('sqlite');

        $unavailableStorage = tempnam(sys_get_temp_dir(), 'taxi-storage-');
        $this->assertIsString($unavailableStorage);
        $originalStoragePath = $this->app->storagePath();
        $this->app->useStoragePath($unavailableStorage);

        try {
            $response = $this->get('/health');

            $response->assertStatus(503)
                ->assertExactJson(['status' => 'error']);
        } finally {
            $this->app->useStoragePath($originalStoragePath);
            @unlink($unavailableStorage);
        }
    }

    public function test_health_is_throttled_returns_429_with_retry_after(): void
    {
        // Isolate the health rate limiter to avoid order-dependent failures
        // from state persisting across tests (or when this test runs before other /health tests).
        RateLimiter::for('health', function (Request $request) {
            return Limit::perMinute(60)->by($request->ip());
        });

        // Send 61 requests to trigger throttling (60 per minute limit + 1)
        for ($i = 0; $i < 61; $i++) {
            $this->get('/health');
        }

        $response = $this->get('/health');

        $response->assertStatus(429)
            ->assertHeader('Retry-After');
    }

    private function removeDirectory(string $path): void
    {
        if (is_file($path) || is_link($path)) {
            @unlink($path);

            return;
        }

        if (! is_dir($path)) {
            return;
        }

        foreach (scandir($path) ?: [] as $entry) {
            if ($entry === '.' || $entry === '..') {
                continue;
            }

            $this->removeDirectory($path.'/'.$entry);
        }

        @rmdir($path);
    }
}