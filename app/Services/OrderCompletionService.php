<?php

namespace App\Services;

use App\Enums\OrderStatus;
use App\Exceptions\InvalidOrderTransitionException;
use App\Models\Order;
use App\Models\User;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Support\Facades\Gate;

/**
 * Domain service for completing an order trip by its assigned driver.
 *
 * Contract:
 * - complete(Order $order, User $driver): Order
 * - Only the driver assigned to the order may complete the trip; any other actor
 *   receives an AuthorizationException (HTTP 403).
 * - The transition must be in_progress -> completed. Every other source status,
 *   including self-transitions and terminal states, throws
 *   InvalidOrderTransitionException (HTTP 409) without persisting changes.
 * - The status change is applied atomically through OrderStatusService.
 * - Completing the trip never touches the driver's is_online flag: the driver
 *   stays on the line and becomes free again because the order is no longer
 *   active.
 */
class OrderCompletionService
{
    public function __construct(
        private readonly OrderStatusService $statusService,
    ) {}

    /**
     * Complete the trip for the authenticated assigned driver.
     *
     * @throws AuthorizationException
     * @throws InvalidOrderTransitionException
     */
    public function complete(Order $order, User $driver): Order
    {
        Gate::forUser($driver)->authorize('transition', $order);

        return $this->statusService->transition($order, OrderStatus::Completed);
    }
}
