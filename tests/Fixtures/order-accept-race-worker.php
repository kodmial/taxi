<?php

use App\Models\Order;
use App\Models\User;
use App\Services\OrderAcceptanceService;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;

$basePath = dirname(__DIR__, 2);

require $basePath.'/vendor/autoload.php';

[$script, $role, $orderId, $driverId, $syncDirectory] = $argv;

$app = require $basePath.'/bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

if ($role === 'holder') {
    $paused = false;

    Order::retrieved(function (Order $order) use ($syncDirectory, &$paused): void {
        if ($paused) {
            return;
        }

        $paused = true;

        // lockForUpdate() is a no-op on SQLite, so acquire an explicit write
        // lock on the order row before signalling that the holder is ready.
        DB::table('orders')
            ->where('id', $order->getKey())
            ->update(['updated_at' => DB::raw('updated_at')]);

        touch($syncDirectory.'/holder-locked');

        $deadline = microtime(true) + 10;

        while (! file_exists($syncDirectory.'/release')) {
            if (microtime(true) >= $deadline) {
                throw new RuntimeException('Timed out waiting for the race release signal.');
            }

            usleep(10_000);
        }
    });
} else {
    $paused = false;

    Order::retrieved(function (Order $order) use ($syncDirectory, &$paused): void {
        if ($paused) {
            return;
        }

        $paused = true;

        touch($syncDirectory.'/contender-order-lock');
    });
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
