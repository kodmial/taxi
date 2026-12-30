<?php

namespace App\Http\Controllers\Client;

use App\Http\Controllers\Controller;
use App\Models\Order;
use App\Models\User;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\View\View;

class ActiveOrderController extends Controller
{
    /**
     * Display the active order belonging to the authenticated client.
     */
    public function show(Request $request): View|RedirectResponse
    {
        /** @var User $client */
        $client = $request->user();

        $order = Order::query()
            ->activeForClient($client->getKey())
            ->with(['driver.driverProfile', 'driver.location'])
            ->orderByDesc('updated_at')
            ->orderByDesc('id')
            ->first();

        if ($order === null) {
            return redirect()->route('client.home');
        }

        return view('client.orders.active', [
            'order' => $order,
        ]);
    }
}
