<?php

namespace App\Services;

use App\Enums\OrderStatus;
use App\Exceptions\InvalidOrderTransitionException;
use App\Models\Order;
use App\Models\User;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Support\Facades\Gate;

/**
 * Domain service for starting an order trip by its assigned driver.
 *
 * Contract:
 * - start(Order $order, User $driver): Order
 * - Only the driver assigned to the order may start the trip; any other actor
 *   receives an AuthorizationException (HTTP 403).
 * - The transition must be arrived -> in_progress. Every other source status,
 *   including self-transitions and terminal states, throws
 *   InvalidOrderTransitionException (HTTP 409) without persisting changes.
 * - The status change is applied atomically through OrderStatusService.
 */
class OrderStartService
{
    public function __construct(
        private readonly OrderStatusService $statusService,
    ) {}

    /**
     * Start the trip for the authenticated assigned driver.
     *
     * @throws AuthorizationException
     * @throws InvalidOrderTransitionException
     */
    public function start(Order $order, User $driver): Order
    {
        Gate::forUser($driver)->authorize('transition', $order);

        return $this->statusService->transition($order, OrderStatus::InProgress);
    }
}
