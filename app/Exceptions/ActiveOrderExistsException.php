<?php

namespace App\Exceptions;

use DomainException;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class ActiveOrderExistsException extends DomainException
{
    public static function forClient(int|string $clientId): self
    {
        return new self(__('Client already has an active order.'));
    }

    public static function forDriver(int|string $driverId): self
    {
        return new self(__('Driver already has an active order.'));
    }

    /**
     * Render the exception as an HTTP 409 conflict response.
     */
    public function render(Request $request): Response
    {
        if ($request->expectsJson() || $request->is('api/*')) {
            return response()->json(['message' => __('Client already has an active order.')], 409);
        }

        return response(__('Client already has an active order.'), 409);
    }
}