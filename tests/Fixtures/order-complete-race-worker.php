<?php

use App\Models\Order;
use App\Models\User;
use App\Services\OrderCompletionService;
use Illuminate\Contracts\Console\Kernel;

$basePath = dirname(__DIR__, 2);

require $basePath.'/vendor/autoload.php';

[$script, $worker, $orderId, $driverId, $syncDirectory] = $argv;

$app = require $basePath.'/bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

$order = Order::query()->findOrFail((int) $orderId);
$driver = User::query()->findOrFail((int) $driverId);

touch($syncDirectory.'/ready-'.$worker);

$deadline = microtime(true) + 10;

while (! file_exists($syncDirectory.'/release')) {
    if (microtime(true) >= $deadline) {
        throw new RuntimeException('Timed out waiting for the race release signal.');
    }

    usleep(10_000);
}

try {
    $completed = $app->make(OrderCompletionService::class)->complete($order, $driver);

    $result = [
        'result' => 'completed',
        'id' => $completed->getKey(),
        'status' => $completed->status->value,
    ];
} catch (Throwable $exception) {
    $result = [
        'result' => $exception::class,
        'message' => $exception->getMessage(),
    ];
}

echo json_encode($result, JSON_THROW_ON_ERROR);
