<?php

namespace App\Services;

use App\Enums\OrderStatus;
use App\Exceptions\InvalidOrderTransitionException;
use App\Models\Order;
use Illuminate\Support\Facades\DB;

class OrderStatusService
{
    /**
     * Allowed status transitions keyed by the current status.
     *
     * @var array<string, list<OrderStatus>>
     */
    private const TRANSITIONS = [
        'new' => [OrderStatus::Accepted, OrderStatus::Cancelled],
        'accepted' => [OrderStatus::Arrived, OrderStatus::Cancelled],
        'arrived' => [OrderStatus::InProgress, OrderStatus::Cancelled],
        'in_progress' => [OrderStatus::Completed, OrderStatus::Cancelled],
        'completed' => [],
        'cancelled' => [],
    ];

    /**
     * Transition the order to the requested status.
     *
     * @throws InvalidOrderTransitionException
     */
    public function transition(Order $order, OrderStatus $to): Order
    {
        return DB::transaction(function () use ($order, $to) {
            $fresh = Order::query()
                ->lockForUpdate()
                ->findOrFail($order->getKey());

            $from = $fresh->status;

            if (! $from instanceof OrderStatus || ! $this->canTransition($from, $to)) {
                throw InvalidOrderTransitionException::from(
                    $from instanceof OrderStatus ? $from : OrderStatus::New,
                    $to
                );
            }

            $fresh->status = $to;
            $fresh->save();

            $order->setRawAttributes($fresh->getAttributes(), true);

            return $order;
        });
    }

    public function canTransition(OrderStatus $from, OrderStatus $to): bool
    {
        return in_array($to, self::TRANSITIONS[$from->value] ?? [], true);
    }
}
