<?php

namespace Tests\Unit;

use App\Enums\OrderStatus;
use App\Exceptions\InvalidOrderTransitionException;
use App\Models\Order;
use App\Models\User;
use App\Services\OrderCompletionService;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class OrderCompletionServiceTest extends TestCase
{
    use RefreshDatabase;

    private function service(): OrderCompletionService
    {
        return $this->app->make(OrderCompletionService::class);
    }

    public function test_assigned_driver_completes_in_progress_order(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()->inProgress()->for($client, 'client')->for($driver, 'driver')->create();

        $result = $this->service()->complete($order, $driver);

        $this->assertSame($order, $result);
        $this->assertSame(OrderStatus::Completed, $order->status);
        $this->assertSame(OrderStatus::Completed, $order->fresh()->status);
        $this->assertSame($driver->id, $order->fresh()->driver_id);
        $this->assertTrue((bool) $driver->fresh()->is_online);
    }

    public function test_foreign_actors_are_rejected_without_changing_the_order(): void
    {
        $client = User::factory()->client()->create();
        $otherClient = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $otherDriver = User::factory()->driver()->create();
        $order = Order::factory()->inProgress()->for($client, 'client')->for($driver, 'driver')->create();

        foreach ([$client, $otherClient, $otherDriver] as $actor) {
            try {
                $this->service()->complete($order, $actor);
                $this->fail('Expected AuthorizationException was not thrown.');
            } catch (AuthorizationException) {
                $this->assertSame(OrderStatus::InProgress, $order->fresh()->status);
            }
        }

        $unassignedClient = User::factory()->client()->create();
        $unassigned = Order::factory()->inProgress()->for($unassignedClient, 'client')->create(['driver_id' => null]);

        $this->expectException(AuthorizationException::class);
        $this->service()->complete($unassigned, $driver);
    }

    public function test_every_non_in_progress_status_throws_transition_conflict_without_changes(): void
    {
        foreach ([
            OrderStatus::New,
            OrderStatus::Accepted,
            OrderStatus::Arrived,
            OrderStatus::Completed,
            OrderStatus::Cancelled,
        ] as $status) {
            $client = User::factory()->client()->create();
            $driver = User::factory()->driver()->create();
            $order = Order::factory()->for($client, 'client')->for($driver, 'driver')->create([
                'status' => $status,
            ]);

            try {
                $this->service()->complete($order, $driver);
                $this->fail("Expected transition conflict from {$status->value}.");
            } catch (InvalidOrderTransitionException $exception) {
                $this->assertSame(
                    "Order status cannot transition from '{$status->value}' to 'completed'.",
                    $exception->getMessage(),
                );
                $this->assertSame($status, $order->fresh()->status);
            }
        }
    }
}
