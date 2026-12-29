<?php

namespace App\Http\Controllers;

use Illuminate\Encryption\Encrypter;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use Throwable;

class HealthController extends Controller
{
    public function __invoke(): JsonResponse
    {
        $checks = [
            'db' => $this->runCheck(fn (): bool => $this->databaseIsAvailable()),
            'app_key' => $this->runCheck(fn (): bool => $this->appKeyIsValid()),
            'storage' => $this->runCheck(fn (): bool => $this->storageIsWritable()),
        ];

        $healthy = ! in_array('error', $checks, true);

        return response()->json([
            'status' => $healthy ? 'ok' : 'error',
            'checks' => $checks,
        ], $healthy ? 200 : 503);
    }

    private function runCheck(callable $check): string
    {
        try {
            return $check() ? 'ok' : 'error';
        } catch (Throwable) {
            return 'error';
        }
    }

    private function databaseIsAvailable(): bool
    {
        DB::select('select 1');

        return true;
    }

    private function appKeyIsValid(): bool
    {
        $key = config('app.key');

        if (! is_string($key) || $key === '') {
            return false;
        }

        if (str_starts_with($key, 'base64:')) {
            $key = base64_decode(substr($key, 7), true);

            if ($key === false) {
                return false;
            }
        }

        $cipher = config('app.cipher', 'AES-256-CBC');

        return is_string($cipher) && Encrypter::supported($key, $cipher);
    }

    private function storageIsWritable(): bool
    {
        $paths = [
            storage_path(),
            storage_path('app'),
            storage_path('app/private'),
            storage_path('app/public'),
            storage_path('framework'),
            storage_path('framework/cache'),
            storage_path('framework/cache/data'),
            storage_path('framework/cache/locks'),
            storage_path('framework/sessions'),
            storage_path('framework/testing'),
            storage_path('framework/views'),
            storage_path('logs'),
        ];

        $localDiskRoot = config('filesystems.disks.local.root');

        if (is_string($localDiskRoot) && $localDiskRoot !== '') {
            $paths[] = $localDiskRoot;
        }

        foreach (array_unique($paths) as $path) {
            clearstatcache(true, $path);

            if (! is_dir($path) || ! is_writable($path)) {
                return false;
            }
        }

        $probe = tempnam(storage_path('framework'), 'health-');

        if ($probe === false) {
            return false;
        }

        try {
            return file_put_contents($probe, 'ok') === 2;
        } finally {
            @unlink($probe);
        }
    }
}
