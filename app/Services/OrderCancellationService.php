<?php

namespace App\Services;

use App\Enums\OrderStatus;
use App\Exceptions\InvalidOrderTransitionException;
use App\Models\Order;
use App\Models\User;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Support\Facades\Gate;

/**
 * Domain service for cancelling an order on behalf of its client or assigned driver.
 *
 * Contract:
 * - cancel(Order $order, User $actor): Order
 * - The actor must be the order's client or the driver assigned to the order;
 *   otherwise an AuthorizationException is thrown (HTTP 403).
 * - Cancellation is only allowed from active ORDER-02 statuses: new, accepted,
 *   arrived, and in_progress. Terminal or otherwise invalid transitions throw
 *   InvalidOrderTransitionException (HTTP 409).
 * - The status change is applied atomically through OrderStatusService, and the
 *   ORDER-03 active-order invariant releases the client and driver active slots
 *   because cancelled is not an active status.
 */
class OrderCancellationService
{
    public function __construct(
        private readonly OrderStatusService $statusService,
    ) {}

    /**
     * Cancel the order for the authenticated client or assigned driver.
     *
     * @throws AuthorizationException
     * @throws InvalidOrderTransitionException
     */
    public function cancel(Order $order, User $actor): Order
    {
        Gate::forUser($actor)->authorize('cancel', $order);

        return $this->statusService->transition($order, OrderStatus::Cancelled);
    }
}
