<?php

namespace App\Http\Controllers\Driver;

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
        ]);
    }
}
