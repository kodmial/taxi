<?php

namespace Tests\Unit;

use App\Enums\OrderStatus;
use App\Exceptions\InvalidOrderTransitionException;
use App\Models\Order;
use App\Models\User;
use App\Services\OrderCancellationService;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class OrderCancellationServiceTest extends TestCase
{
    use RefreshDatabase;

    private function service(): OrderCancellationService
    {
        return $this->app->make(OrderCancellationService::class);
    }

    public function test_client_and_assigned_driver_can_cancel_from_every_active_status(): void
    {
        foreach (OrderStatus::ACTIVE_VALUES as $status) {
            $client = User::factory()->client()->create();
            $driver = User::factory()->driver()->create();
            $order = Order::factory()->for($client, 'client')->for($driver, 'driver')->create([
                'status' => $status,
            ]);

            $result = $this->service()->cancel($order, $client);

            $this->assertSame($order, $result);
            $this->assertSame(OrderStatus::Cancelled, $order->status);
            $this->assertSame(OrderStatus::Cancelled, $order->fresh()->status);
            $this->assertSame(0, Order::query()->activeForClient($client->id)->count());
            $this->assertSame(0, Order::query()->activeForDriver($driver->id)->count());
        }

        foreach (OrderStatus::ACTIVE_VALUES as $status) {
            $client = User::factory()->client()->create();
            $driver = User::factory()->driver()->create();
            $order = Order::factory()->for($client, 'client')->for($driver, 'driver')->create([
                'status' => $status,
            ]);

            $result = $this->service()->cancel($order, $driver);

            $this->assertSame($order, $result);
            $this->assertSame(OrderStatus::Cancelled, $result->fresh()->status);
        }
    }

    public function test_cancellation_releases_client_and_driver_active_order_slots(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();

        $this->service()->cancel($order, $client);

        $nextOrder = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();

        $this->assertTrue($nextOrder->isActive());
        $this->assertSame(1, Order::query()->activeForClient($client->id)->count());
        $this->assertSame(1, Order::query()->activeForDriver($driver->id)->count());
        $this->assertSame($order->id, $order->fresh()->id);
    }

    public function test_foreign_actors_are_rejected_without_changing_the_order(): void
    {
        $client = User::factory()->client()->create();
        $otherClient = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $otherDriver = User::factory()->driver()->create();
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();

        foreach ([$otherClient, $otherDriver] as $actor) {
            try {
                $this->service()->cancel($order, $actor);
                $this->fail('Expected AuthorizationException was not thrown.');
            } catch (AuthorizationException) {
                $this->assertSame(OrderStatus::Accepted, $order->fresh()->status);
            }
        }

        $unassigned = Order::factory()->newOrder()->for($otherClient, 'client')->create(['driver_id' => null]);

        $this->expectException(AuthorizationException::class);
        $this->service()->cancel($unassigned, $driver);
    }

    public function test_terminal_orders_and_already_cancelled_orders_throw_transition_conflict(): void
    {
        foreach ([OrderStatus::Completed, OrderStatus::Cancelled] as $status) {
            $client = User::factory()->client()->create();
            $driver = User::factory()->driver()->create();
            $order = Order::factory()->for($client, 'client')->for($driver, 'driver')->create([
                'status' => $status,
            ]);

            foreach ([$client, $driver] as $actor) {
                try {
                    $this->service()->cancel($order, $actor);
                    $this->fail("Expected transition conflict from {$status->value}.");
                } catch (InvalidOrderTransitionException $exception) {
                    $this->assertSame(
                        "Order status cannot transition from '{$status->value}' to 'cancelled'.",
                        $exception->getMessage(),
                    );
                    $this->assertSame($status, $order->fresh()->status);
                }
            }
        }
    }

    public function test_stale_cancellation_attempt_is_a_conflict_after_another_cancel(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();
        $staleOrder = Order::query()->findOrFail($order->id);

        $this->service()->cancel($order, $client);

        $this->expectException(InvalidOrderTransitionException::class);
        $this->service()->cancel($staleOrder, $driver);
    }
}
