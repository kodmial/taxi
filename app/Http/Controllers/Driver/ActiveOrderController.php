<?php

namespace App\Http\Controllers\Driver;

use App\Http\Controllers\Controller;
use Illuminate\View\View;

class ActiveOrderController extends Controller
{
    /**
     * Display the placeholder for the driver's active order screen.
     */
    public function show(): View
    {
        return view('driver.orders.active');
    }
}
