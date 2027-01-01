<?php

namespace App\Exceptions;

use App\Enums\OrderStatus;
use DomainException;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class InvalidOrderTransitionException extends DomainException
{
    public static function from(OrderStatus $from, OrderStatus $to): self
    {
        return new self("Order status cannot transition from '{$from->value}' to '{$to->value}'.");
    }

    /**
     * Render the exception as an HTTP 409 conflict response.
     */
    public function render(Request $request): Response
    {
        if ($request->expectsJson() || $request->isJson() || $request->is('api/*')) {
            return response()->json(['message' => __('Невозможный переход статуса заказа.')], 409);
        }

        return response(__('Невозможный переход статуса заказа.'), 409);
    }
}