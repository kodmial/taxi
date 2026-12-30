<?php

namespace App\Http\Controllers\Driver;

use App\Http\Controllers\Controller;
use App\Models\Order;
use App\Models\User;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\View\View;

class HomeController extends Controller
{
    /**
     * Display the driver home page or redirect to the active order screen.
     */
    public function index(Request $request): View|RedirectResponse
    {
        /** @var User $driver */
        $driver = $request->user();

        if (Order::query()->activeForDriver($driver->getKey())->exists()) {
            return redirect()->route('driver.orders.active');
        }

        return view('driver.home', [
            'isOnline' => (bool) $driver->fresh()->is_online,
        ]);
    }
}
