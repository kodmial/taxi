<?php

namespace Tests\Unit;

use App\Enums\OrderStatus;
use App\Exceptions\InvalidOrderTransitionException;
use App\Models\Order;
use App\Models\User;
use App\Services\OrderArrivalService;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class OrderArrivalServiceTest extends TestCase
{
    use RefreshDatabase;

    private function service(): OrderArrivalService
    {
        return $this->app->make(OrderArrivalService::class);
    }

    public function test_assigned_driver_marks_accepted_order_as_arrived(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();

        $result = $this->service()->arrive($order, $driver);

        $this->assertSame($order, $result);
        $this->assertSame(OrderStatus::Arrived, $order->status);
        $this->assertSame(OrderStatus::Arrived, $order->fresh()->status);
        $this->assertSame($driver->id, $order->fresh()->driver_id);
    }

    public function test_foreign_actors_are_rejected_without_changing_the_order(): void
    {
        $client = User::factory()->client()->create();
        $otherClient = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $otherDriver = User::factory()->driver()->create();
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();

        foreach ([$client, $otherClient, $otherDriver] as $actor) {
            try {
                $this->service()->arrive($order, $actor);
                $this->fail('Expected AuthorizationException was not thrown.');
            } catch (AuthorizationException) {
                $this->assertSame(OrderStatus::Accepted, $order->fresh()->status);
            }
        }

        $unassignedClient = User::factory()->client()->create();
        $unassigned = Order::factory()->accepted()->for($unassignedClient, 'client')->create(['driver_id' => null]);

        $this->expectException(AuthorizationException::class);
        $this->service()->arrive($unassigned, $driver);
    }

    public function test_every_non_accepted_status_throws_transition_conflict_without_changes(): void
    {
        foreach ([
            OrderStatus::New,
            OrderStatus::Arrived,
            OrderStatus::InProgress,
            OrderStatus::Completed,
            OrderStatus::Cancelled,
        ] as $status) {
            $client = User::factory()->client()->create();
            $driver = User::factory()->driver()->create();
            $order = Order::factory()->for($client, 'client')->for($driver, 'driver')->create([
                'status' => $status,
            ]);

            try {
                $this->service()->arrive($order, $driver);
                $this->fail("Expected transition conflict from {$status->value}.");
            } catch (InvalidOrderTransitionException $exception) {
                $this->assertSame(
                    "Order status cannot transition from '{$status->value}' to 'arrived'.",
                    $exception->getMessage(),
                );
                $this->assertSame($status, $order->status);
                $this->assertSame($status, $order->fresh()->status);
            }
        }
    }
}
