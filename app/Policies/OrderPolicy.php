<?php

namespace App\Policies;

use App\Enums\OrderStatus;
use App\Models\Order;
use App\Models\User;
use Illuminate\Auth\Access\Response;

class OrderPolicy
{
    /**
     * Determine whether the user can view the order.
     */
    public function view(User $user, Order $order): bool
    {
        return $this->ownsOrder($user, $order) || $this->isAssignedDriver($user, $order);
    }

    /**
     * Determine whether the user can create orders.
     */
    public function create(User $user): bool
    {
        return $user->role === User::ROLE_CLIENT;
    }

    /**
     * Determine whether the user can cancel the order.
     */
    public function cancel(User $user, Order $order): bool
    {
        return $this->ownsOrder($user, $order) || $this->isAssignedDriver($user, $order);
    }

    /**
     * Determine whether the user can accept the order.
     *
     * Any driver may attempt to accept an available order. Assignment and the
     * atomic status check are handled when accepting the order; an order that
     * is already assigned or no longer new is a state conflict.
     */
    public function accept(User $user, Order $order): bool|Response
    {
        if ($user->role !== User::ROLE_DRIVER) {
            return false;
        }

        if ($order->driver_id !== null || $order->status !== OrderStatus::New) {
            return Response::denyWithStatus(409, 'Order is not available for acceptance.');
        }

        return true;
    }

    /**
     * Determine whether the user can transition the order to another status.
     */
    public function transition(User $user, Order $order): bool
    {
        return $this->isAssignedDriver($user, $order);
    }

    /**
     * Determine whether the user placed the order as a client.
     */
    private function ownsOrder(User $user, Order $order): bool
    {
        return $user->role === User::ROLE_CLIENT
            && $user->id !== null
            && $order->client_id !== null
            && (string) $order->client_id === (string) $user->id;
    }

    /**
     * Determine whether the user is the driver assigned to the order.
     */
    private function isAssignedDriver(User $user, Order $order): bool
    {
        return $user->role === User::ROLE_DRIVER
            && $user->id !== null
            && $order->driver_id !== null
            && (string) $order->driver_id === (string) $user->id;
    }
}
