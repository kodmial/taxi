<?php

namespace App\Http\Controllers\Driver;

use App\Enums\OrderStatus;
use App\Http\Controllers\Controller;
use App\Models\Order;
use App\Models\User;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\View\View;

class ActiveOrderController extends Controller
{
    /**
     * Display the active order assigned to the authenticated driver.
     */
    public function show(Request $request): View|RedirectResponse
    {
        /** @var User $driver */
        $driver = $request->user();

        $order = Order::query()
            ->activeForDriver($driver->getKey())
            ->with(['client.location'])
            ->orderByDesc('updated_at')
            ->orderByDesc('id')
            ->first();

        if ($order === null) {
            return redirect()->route('driver.home');
        }

        return view('driver.orders.active', [
            'order' => $order,
            'routeNavigation' => $this->routeNavigationData($order),
        ]);
    }

    /**
     * Build the server-side route target payload for the selected order status.
     *
     * Driver coordinates are intentionally not included here: they are resolved
     * on the client from the shared geolocation state.
     *
     * @return array{
     *     available: bool,
     *     status: string,
     *     target_lat: float|null,
     *     target_lng: float|null,
     *     target_address: string|null,
     *     pickup_lat: float|null,
     *     pickup_lng: float|null,
     *     pickup_address: string|null,
     *     destination_lat: float|null,
     *     destination_lng: float|null,
     *     destination_address: string|null
     * }
     */
    private function routeNavigationData(Order $order): array
    {
        $status = $order->status->value;
        $available = in_array($status, [
            OrderStatus::Accepted->value,
            OrderStatus::Arrived->value,
            OrderStatus::InProgress->value,
        ], true);
        $useDestination = $status === OrderStatus::InProgress->value;

        return [
            'available' => $available,
            'status' => $status,
            'target_lat' => $available
                ? ($useDestination ? $order->destination_lat : $order->pickup_lat)
                : null,
            'target_lng' => $available
                ? ($useDestination ? $order->destination_lng : $order->pickup_lng)
                : null,
            'target_address' => $available
                ? ($useDestination ? $order->destination_address : $order->pickup_address)
                : null,
            'pickup_lat' => $order->pickup_lat,
            'pickup_lng' => $order->pickup_lng,
            'pickup_address' => $order->pickup_address,
            'destination_lat' => $order->destination_lat,
            'destination_lng' => $order->destination_lng,
            'destination_address' => $order->destination_address,
        ];
    }
}
