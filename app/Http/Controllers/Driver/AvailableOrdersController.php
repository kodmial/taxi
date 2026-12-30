<?php

namespace App\Http\Controllers\Driver;

use App\Enums\OrderStatus;
use App\Http\Controllers\Controller;
use App\Models\Order;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class AvailableOrdersController extends Controller
{
    /**
     * List new orders available to the authenticated driver.
     */
    public function index(Request $request): JsonResponse
    {
        /** @var User $driver */
        $driver = $request->user();

        if (! $this->isDriverAvailable($driver)) {
            return response()->json([]);
        }

        $orders = Order::query()
            ->availableForDriver()
            ->orderBy('id')
            ->get()
            ->map(fn (Order $order): array => [
                'id' => (int) $order->id,
                'pickup_address' => (string) $order->pickup_address,
                'pickup_lat' => (float) $order->pickup_lat,
                'pickup_lng' => (float) $order->pickup_lng,
                'destination_address' => (string) $order->destination_address,
                'destination_lat' => (float) $order->destination_lat,
                'destination_lng' => (float) $order->destination_lng,
                'status' => OrderStatus::New->value,
                'updated_at' => $order->updated_at?->toISOString(),
            ])
            ->values()
            ->all();

        return response()->json($orders);
    }

    /**
     * Determine whether the driver is online and has no active order.
     */
    private function isDriverAvailable(User $driver): bool
    {
        if (! $driver->is_online) {
            return false;
        }

        return ! Order::query()
            ->where('driver_id', $driver->getKey())
            ->whereIn('status', [
                OrderStatus::New->value,
                OrderStatus::Accepted->value,
                OrderStatus::Arrived->value,
                OrderStatus::InProgress->value,
            ])
            ->exists();
    }
}
