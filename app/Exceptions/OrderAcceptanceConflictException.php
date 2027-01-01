<?php

namespace App\Exceptions;

use DomainException;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class OrderAcceptanceConflictException extends DomainException
{
    public static function offline(): self
    {
        return new self(__('Driver must be online to accept an order.'));
    }

    public static function unavailable(): self
    {
        return new self(__('Order is not available for acceptance.'));
    }

    /**
     * Render the exception as an HTTP 409 conflict response.
     */
    public function render(Request $request): Response
    {
        if ($request->expectsJson() || $request->is('api/*')) {
            return response()->json(['message' => __('Driver must be online to accept an order.')], 409);
        }

        return response(__('Driver must be online to accept an order.'), 409);
    }
}