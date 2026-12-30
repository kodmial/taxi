<?php

use App\Models\Order;
use App\Models\User;
use App\Services\OrderAcceptanceService;
use Illuminate\Contracts\Console\Kernel;

$basePath = dirname(__DIR__, 2);

require $basePath.'/vendor/autoload.php';

[$script, $role, $orderId, $driverId, $syncDirectory] = $argv;

$app = require $basePath.'/bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

touch($syncDirectory.'/'.$role.'-ready');

$deadline = microtime(true) + 10;

while (! file_exists($syncDirectory.'/start')) {
    if (microtime(true) >= $deadline) {
        throw new RuntimeException('Timed out waiting for the race start signal.');
    }

    usleep(10_000);
}

try {
    $order = Order::withoutEvents(fn () => Order::query()->findOrFail((int) $orderId));
    $driver = User::withoutEvents(fn () => User::query()->findOrFail((int) $driverId));

    $accepted = $app->make(OrderAcceptanceService::class)->accept($order, $driver);

    $result = [
        'result' => 'accepted',
        'status' => $accepted->status?->value,
        'driver_id' => $accepted->driver_id,
    ];
} catch (Throwable $exception) {
    $result = [
        'result' => $exception::class,
        'message' => $exception->getMessage(),
    ];
}

echo json_encode($result, JSON_THROW_ON_ERROR);
