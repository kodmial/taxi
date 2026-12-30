<?php

use App\Enums\OrderStatus;
use App\Models\Order;
use Illuminate\Contracts\Console\Kernel;

$basePath = dirname(__DIR__, 2);

require $basePath.'/vendor/autoload.php';

[$script, $role, $clientId, $driverId, $syncDirectory] = $argv;

$app = require $basePath.'/bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

if ($role === 'holder') {
    Order::saving(function () use ($syncDirectory): void {
        touch($syncDirectory.'/holder-checked');

        $deadline = microtime(true) + 10;

        while (! file_exists($syncDirectory.'/release')) {
            if (microtime(true) >= $deadline) {
                throw new RuntimeException('Timed out waiting for the race release signal.');
            }

            usleep(10_000);
        }
    });
} else {
    touch($syncDirectory.'/contender-started');
}

try {
    $order = Order::query()->create([
        'client_id' => (int) $clientId,
        'driver_id' => $driverId !== '' ? (int) $driverId : null,
        'pickup_address' => 'Pickup',
        'pickup_lat' => 55.75,
        'pickup_lng' => 37.62,
        'destination_address' => 'Destination',
        'destination_lat' => 55.8,
        'destination_lng' => 37.7,
        'status' => OrderStatus::New,
    ]);

    $result = [
        'result' => 'created',
        'id' => $order->getKey(),
    ];
} catch (Throwable $exception) {
    $result = [
        'result' => $exception::class,
        'message' => $exception->getMessage(),
    ];
}

echo json_encode($result, JSON_THROW_ON_ERROR);
