<?php

namespace App\Http\Controllers\Client;

use App\Http\Controllers\Controller;
use Illuminate\View\View;

class ActiveOrderController extends Controller
{
    /**
     * Display the placeholder for the client's active order screen.
     */
    public function show(): View
    {
        return view('client.orders.active');
    }
}
