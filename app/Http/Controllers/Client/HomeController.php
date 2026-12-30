<?php

namespace App\Http\Controllers\Client;

use App\Http\Controllers\Controller;
use App\Models\Order;
use App\Models\User;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\View\View;

class HomeController extends Controller
{
    /**
     * Display the client home page or redirect to the active order screen.
     */
    public function index(Request $request): View|RedirectResponse
    {
        /** @var User $client */
        $client = $request->user();

        if (Order::query()->activeForClient($client->getKey())->exists()) {
            return redirect()->route('client.orders.active');
        }

        return view('client.home');
    }
}
