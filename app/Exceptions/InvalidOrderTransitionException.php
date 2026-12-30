<?php

namespace App\Exceptions;

use App\Enums\OrderStatus;
use DomainException;

class InvalidOrderTransitionException extends DomainException
{
    public static function from(OrderStatus $from, OrderStatus $to): self
    {
        return new self("Order status cannot transition from '{$from->value}' to '{$to->value}'.");
    }
}
