<?php

namespace App\Services;

use App\Enums\OrderStatus;
use App\Exceptions\ActiveOrderExistsException;
use App\Exceptions\IncompleteDriverProfileException;
use App\Exceptions\OrderAcceptanceConflictException;
use App\Models\Order;
use App\Models\User;
use Illuminate\Database\UniqueConstraintViolationException;

class OrderAcceptanceService
{
    public function __construct(private readonly OrderStatusService $statuses) {}

    /**
     * Atomically accept an order for the given driver.
     *
     * The driver must be online, free of active orders, and must have a
     * complete vehicle profile, and the order must still be new and
     * unassigned. The state checks, driver assignment, and status transition
     * happen in one transaction and are retried on database contention so only
     * one concurrent acceptance can win.
     */
    public function accept(Order $order, User $driver): Order
    {
        $connection = $order->getConnection();

        return $connection->transaction(function () use ($order, $driver): Order {
            $lockedDriver = User::query()
                ->whereKey($driver->getKey())
                ->lockForUpdate()
                ->firstOrFail();

            if (! $lockedDriver->is_online) {
                throw OrderAcceptanceConflictException::offline();
            }

            $lockedOrder = Order::query()
                ->whereKey($order->getKey())
                ->lockForUpdate()
                ->firstOrFail();

            if ($lockedOrder->driver_id !== null || $lockedOrder->status !== OrderStatus::New) {
                throw OrderAcceptanceConflictException::unavailable();
            }

            if (Order::query()->activeForDriver($lockedDriver->getKey())->exists()) {
                throw ActiveOrderExistsException::forDriver($lockedDriver->getKey());
            }

            if (! $lockedDriver->hasCompleteDriverProfile()) {
                throw IncompleteDriverProfileException::forAcceptance();
            }

            try {
                $updated = Order::query()
                    ->whereKey($lockedOrder->getKey())
                    ->whereNull('driver_id')
                    ->where('status', OrderStatus::New->value)
                    ->update(['driver_id' => $lockedDriver->getKey()]);

                if ($updated === 0) {
                    throw OrderAcceptanceConflictException::unavailable();
                }

                $lockedOrder->refresh();

                $this->statuses->transition($lockedOrder, OrderStatus::Accepted);
            } catch (UniqueConstraintViolationException $exception) {
                if ($this->isActiveDriverConflict($exception)) {
                    throw ActiveOrderExistsException::forDriver($lockedDriver->getKey());
                }

                throw $exception;
            }

            $order->setRawAttributes($lockedOrder->getAttributes(), true);

            return $lockedOrder;
        }, 10);
    }

    /**
     * Determine whether a unique constraint failure came from the active-driver guard.
     */
    private function isActiveDriverConflict(UniqueConstraintViolationException $exception): bool
    {
        return in_array('driver_id', $exception->columns, true)
            || $exception->index === 'orders_active_driver_unique'
            || str_contains($exception->getMessage(), 'orders_active_driver_unique')
            || str_contains($exception->getMessage(), 'orders.driver_id');
    }
}
