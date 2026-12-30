<?php

namespace Tests\Unit;

use App\Enums\OrderStatus;
use App\Exceptions\InvalidOrderTransitionException;
use App\Models\Order;
use App\Services\OrderStatusService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class OrderStatusServiceTest extends TestCase
{
    use RefreshDatabase;

    private const ALLOWED_TRANSITIONS = [
        'new' => ['accepted', 'cancelled'],
        'accepted' => ['arrived', 'cancelled'],
        'arrived' => ['in_progress', 'cancelled'],
        'in_progress' => ['completed', 'cancelled'],
        'completed' => [],
        'cancelled' => [],
    ];

    public function test_transition_matrix_covers_every_status_pair(): void
    {
        $service = new OrderStatusService;

        foreach (OrderStatus::cases() as $from) {
            foreach (OrderStatus::cases() as $to) {
                $order = Order::factory()->create(['status' => $from]);
                $shouldAllow = in_array($to->value, self::ALLOWED_TRANSITIONS[$from->value], true);

                try {
                    $result = $service->transition($order, $to);
                } catch (InvalidOrderTransitionException $exception) {
                    $this->assertFalse(
                        $shouldAllow,
                        "Unexpected rejection of transition {$from->value} -> {$to->value}: {$exception->getMessage()}"
                    );
                    $this->assertSame($from, $order->status);
                    $this->assertSame($from, $order->fresh()->status);
                    $this->assertSame(
                        "Order status cannot transition from '{$from->value}' to '{$to->value}'.",
                        $exception->getMessage()
                    );

                    continue;
                }

                $this->assertTrue(
                    $shouldAllow,
                    "Unexpected acceptance of transition {$from->value} -> {$to->value}"
                );
                $this->assertSame($order, $result);
                $this->assertSame($to, $order->status);
                $this->assertSame($to, $order->fresh()->status);
            }
        }
    }

    public function test_it_allows_the_full_forward_chain(): void
    {
        $service = new OrderStatusService;
        $order = Order::factory()->newOrder()->create();

        foreach ([
            OrderStatus::Accepted,
            OrderStatus::Arrived,
            OrderStatus::InProgress,
            OrderStatus::Completed,
        ] as $status) {
            $service->transition($order, $status);

            $this->assertSame($status, $order->fresh()->status);
        }
    }

    public function test_it_allows_cancellation_from_every_non_terminal_status(): void
    {
        $service = new OrderStatusService;

        foreach ([
            OrderStatus::New,
            OrderStatus::Accepted,
            OrderStatus::Arrived,
            OrderStatus::InProgress,
        ] as $status) {
            $order = Order::factory()->create(['status' => $status]);

            $service->transition($order, OrderStatus::Cancelled);

            $this->assertSame(OrderStatus::Cancelled, $order->fresh()->status);
        }
    }

    public function test_self_and_terminal_transitions_throw_and_do_not_persist(): void
    {
        $service = new OrderStatusService;

        foreach (OrderStatus::cases() as $status) {
            $order = Order::factory()->create(['status' => $status]);

            try {
                $service->transition($order, $status);
                $this->fail("Self-transition {$status->value} -> {$status->value} should be rejected.");
            } catch (InvalidOrderTransitionException) {
                $this->assertSame($status, $order->status);
                $this->assertSame($status, $order->fresh()->status);
            }
        }

        foreach ([OrderStatus::Completed, OrderStatus::Cancelled] as $from) {
            foreach (OrderStatus::cases() as $to) {
                $order = Order::factory()->create(['status' => $from]);

                try {
                    $service->transition($order, $to);
                    $this->fail("Terminal transition {$from->value} -> {$to->value} should be rejected.");
                } catch (InvalidOrderTransitionException) {
                    $this->assertSame($from, $order->fresh()->status);
                }
            }
        }
    }
}
