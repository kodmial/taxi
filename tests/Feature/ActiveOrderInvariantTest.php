<?php

namespace Tests\Feature;

use App\Enums\OrderStatus;
use App\Exceptions\ActiveOrderExistsException;
use App\Models\Order;
use App\Models\User;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Tests\TestCase;

class ActiveOrderInvariantTest extends TestCase
{
    use RefreshDatabase;

    public function test_orders_table_has_partial_unique_indexes_for_active_client_and_driver_orders(): void
    {
        $indexes = collect(DB::select(
            "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'orders'"
        ))->keyBy('name');

        $this->assertTrue($indexes->has('orders_active_client_unique'));
        $this->assertTrue($indexes->has('orders_active_driver_unique'));

        $clientSql = strtolower((string) $indexes['orders_active_client_unique']->sql);
        $driverSql = strtolower((string) $indexes['orders_active_driver_unique']->sql);

        $this->assertStringContainsString('create unique index', $clientSql);
        $this->assertStringContainsString('(client_id)', $clientSql);
        $this->assertStringContainsString('where status in', $clientSql);
        $this->assertStringContainsString('create unique index', $driverSql);
        $this->assertStringContainsString('(driver_id)', $driverSql);
        $this->assertStringContainsString('where status in', $driverSql);
        $this->assertStringContainsString('driver_id is not null', $driverSql);

        foreach (OrderStatus::ACTIVE_VALUES as $status) {
            $this->assertStringContainsString("'{$status}'", $clientSql);
            $this->assertStringContainsString("'{$status}'", $driverSql);
        }

        $this->assertStringNotContainsString("'completed'", $clientSql);
        $this->assertStringNotContainsString("'cancelled'", $clientSql);
        $this->assertStringNotContainsString("'completed'", $driverSql);
        $this->assertStringNotContainsString("'cancelled'", $driverSql);
    }

    public function test_every_active_status_blocks_a_second_active_order_for_the_client(): void
    {
        foreach (OrderStatus::ACTIVE_VALUES as $existingStatus) {
            foreach (OrderStatus::ACTIVE_VALUES as $newStatus) {
                $client = User::factory()->client()->create();

                $first = Order::factory()->for($client, 'client')->create([
                    'driver_id' => null,
                    'status' => $existingStatus,
                ]);

                $this->assertTrue($first->isActive());
                $this->assertTrue(OrderStatus::from($existingStatus)->isActive());

                $this->assertActiveOrderConflict(
                    fn () => Order::factory()->for($client, 'client')->create([
                        'driver_id' => null,
                        'status' => $newStatus,
                    ]),
                    'У клиента уже есть активный заказ.'
                );

                $this->assertSame(1, Order::query()->activeForClient($client->id)->count());
            }
        }
    }

    public function test_every_active_status_blocks_a_second_active_order_for_the_driver(): void
    {
        foreach (OrderStatus::ACTIVE_VALUES as $existingStatus) {
            foreach (OrderStatus::ACTIVE_VALUES as $newStatus) {
                $driver = User::factory()->driver()->create();
                $firstClient = User::factory()->client()->create();
                $secondClient = User::factory()->client()->create();

                $first = Order::factory()->for($firstClient, 'client')->create([
                    'driver_id' => $driver->id,
                    'status' => $existingStatus,
                ]);

                $this->assertTrue($first->isActive());

                $this->assertActiveOrderConflict(
                    fn () => Order::factory()->for($secondClient, 'client')->create([
                        'driver_id' => $driver->id,
                        'status' => $newStatus,
                    ]),
                    'У водителя уже есть активный заказ.'
                );

                $this->assertSame(1, Order::query()->activeForDriver($driver->id)->count());
            }
        }
    }

    public function test_active_order_slots_are_independent_between_clients_and_drivers(): void
    {
        $firstClient = User::factory()->client()->create();
        $secondClient = User::factory()->client()->create();
        $firstDriver = User::factory()->driver()->create();
        $secondDriver = User::factory()->driver()->create();

        $first = Order::factory()->for($firstClient, 'client')->create([
            'driver_id' => $firstDriver->id,
            'status' => OrderStatus::New,
        ]);
        $second = Order::factory()->for($secondClient, 'client')->create([
            'driver_id' => $secondDriver->id,
            'status' => OrderStatus::Accepted,
        ]);

        $this->assertSame([$first->id], Order::query()->activeForClient($firstClient->id)->pluck('id')->all());
        $this->assertSame([$second->id], Order::query()->activeForClient($secondClient->id)->pluck('id')->all());
        $this->assertSame([$first->id], Order::query()->activeForDriver($firstDriver->id)->pluck('id')->all());
        $this->assertSame([$second->id], Order::query()->activeForDriver($secondDriver->id)->pluck('id')->all());
        $this->assertEqualsCanonicalizing([$first->id, $second->id], Order::query()->active()->pluck('id')->all());
    }

    public function test_assigning_an_order_to_a_driver_with_an_active_order_is_rejected(): void
    {
        $busyDriver = User::factory()->driver()->create();
        $firstClient = User::factory()->client()->create();
        $secondClient = User::factory()->client()->create();

        Order::factory()->for($firstClient, 'client')->create([
            'driver_id' => $busyDriver->id,
            'status' => OrderStatus::Accepted,
        ]);

        $waiting = Order::factory()->for($secondClient, 'client')->create([
            'driver_id' => null,
            'status' => OrderStatus::New,
        ]);

        $this->assertActiveOrderConflict(
            fn () => $waiting->update([
                'driver_id' => $busyDriver->id,
                'status' => OrderStatus::Accepted,
            ]),
            'У водителя уже есть активный заказ.'
        );

        $waiting->refresh();
        $this->assertNull($waiting->driver_id);
        $this->assertSame(OrderStatus::New, $waiting->status);
        $this->assertSame(1, Order::query()->activeForDriver($busyDriver->id)->count());
    }

    public function test_active_order_can_update_itself_without_conflicting(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();

        $order = Order::factory()->for($client, 'client')->create([
            'driver_id' => $driver->id,
            'status' => OrderStatus::New,
        ]);

        $order->update(['status' => OrderStatus::Accepted]);
        $order->update(['status' => OrderStatus::Arrived]);
        $order->update(['status' => OrderStatus::InProgress]);

        $this->assertSame(OrderStatus::InProgress, $order->fresh()->status);
        $this->assertSame(1, Order::query()->activeForClient($client->id)->count());
        $this->assertSame(1, Order::query()->activeForDriver($driver->id)->count());
    }

    public function test_terminal_orders_do_not_consume_client_or_driver_active_slots(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();

        foreach ([OrderStatus::Completed, OrderStatus::Cancelled] as $status) {
            Order::factory()->for($client, 'client')->create([
                'driver_id' => $driver->id,
                'status' => $status,
            ]);
        }

        $active = Order::factory()->for($client, 'client')->create([
            'driver_id' => $driver->id,
            'status' => OrderStatus::New,
        ]);

        $active->update(['status' => OrderStatus::Completed]);

        $next = Order::factory()->for($client, 'client')->create([
            'driver_id' => $driver->id,
            'status' => OrderStatus::Accepted,
        ]);

        $this->assertTrue($next->isActive());
        $this->assertSame(1, Order::query()->activeForClient($client->id)->count());
        $this->assertSame(1, Order::query()->activeForDriver($driver->id)->count());
        $this->assertFalse($active->fresh()->isActive());
    }

    public function test_repeated_active_order_attempts_keep_throwing_without_extra_rows(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();

        Order::factory()->for($client, 'client')->create([
            'driver_id' => $driver->id,
            'status' => OrderStatus::New,
        ]);

        foreach ([1, 2, 3] as $attempt) {
            $this->assertActiveOrderConflict(
                fn () => Order::factory()->for($client, 'client')->create([
                    'driver_id' => User::factory()->driver()->create()->id,
                    'status' => OrderStatus::Accepted,
                ]),
                'У клиента уже есть активный заказ.'
            );

            $this->assertActiveOrderConflict(
                fn () => Order::factory()->for(User::factory()->client()->create(), 'client')->create([
                    'driver_id' => $driver->id,
                    'status' => OrderStatus::Arrived,
                ]),
                'У водителя уже есть активный заказ.'
            );
        }

        $this->assertSame(1, Order::query()->count());
    }

    public function test_race_condition_unique_violation_is_converted_for_both_roles(): void
    {
        $client = User::factory()->client()->create();
        Order::factory()->for($client, 'client')->create([
            'driver_id' => null,
            'status' => OrderStatus::New,
        ]);

        $this->assertActiveOrderConflict(
            fn () => Order::withoutEvents(fn () => Order::factory()->for($client, 'client')->create([
                'driver_id' => null,
                'status' => OrderStatus::New,
            ])),
            'У клиента уже есть активный заказ.'
        );

        $driver = User::factory()->driver()->create();
        Order::factory()->create([
            'client_id' => User::factory()->client()->create()->id,
            'driver_id' => $driver->id,
            'status' => OrderStatus::Accepted,
        ]);

        $this->assertActiveOrderConflict(
            fn () => Order::withoutEvents(fn () => Order::factory()->for(
                User::factory()->client()->create(),
                'client'
            )->create([
                'driver_id' => $driver->id,
                'status' => OrderStatus::Arrived,
            ])),
            'У водителя уже есть активный заказ.'
        );
    }

    public function test_database_rejects_direct_duplicate_active_client_order(): void
    {
        $client = User::factory()->client()->create();
        $firstDriver = User::factory()->driver()->create();
        $secondDriver = User::factory()->driver()->create();

        Order::factory()->for($client, 'client')->create([
            'driver_id' => $firstDriver->id,
            'status' => OrderStatus::New,
        ]);

        $this->expectException(UniqueConstraintViolationException::class);

        DB::table('orders')->insert($this->rawOrderAttributes($client->id, $secondDriver->id));
    }

    public function test_database_rejects_direct_duplicate_active_driver_order(): void
    {
        $driver = User::factory()->driver()->create();
        $firstClient = User::factory()->client()->create();
        $secondClient = User::factory()->client()->create();

        Order::factory()->for($firstClient, 'client')->create([
            'driver_id' => $driver->id,
            'status' => OrderStatus::New,
        ]);

        $this->expectException(UniqueConstraintViolationException::class);

        DB::table('orders')->insert($this->rawOrderAttributes($secondClient->id, $driver->id));
    }

    public function test_database_allows_multiple_terminal_orders_in_direct_inserts(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();

        DB::table('orders')->insert($this->rawOrderAttributes($client->id, $driver->id, 'completed'));
        DB::table('orders')->insert($this->rawOrderAttributes($client->id, $driver->id, 'cancelled'));
        DB::table('orders')->insert($this->rawOrderAttributes($client->id, null, 'new'));

        $this->assertSame(3, Order::query()->where('client_id', $client->id)->count());
        $this->assertSame(1, Order::query()->activeForClient($client->id)->count());
    }

    public function test_active_order_exception_renders_as_http_409_conflict(): void
    {
        Route::get('/_test/active-order-conflict', function (): never {
            throw ActiveOrderExistsException::forClient(42);
        });

        $this->getJson('/_test/active-order-conflict')
            ->assertStatus(409)
            ->assertExactJson(['message' => 'У клиента уже есть активный заказ.']);

        $this->get('/_test/active-order-conflict')
            ->assertStatus(409)
            ->assertSee('У клиента уже есть активный заказ.');
    }

    /**
     * @return array<string, mixed>
     */
    private function rawOrderAttributes(int $clientId, ?int $driverId, string $status = 'new'): array
    {
        return [
            'client_id' => $clientId,
            'driver_id' => $driverId,
            'pickup_address' => 'Pickup',
            'pickup_lat' => 55.75,
            'pickup_lng' => 37.62,
            'destination_address' => 'Destination',
            'destination_lat' => 55.8,
            'destination_lng' => 37.7,
            'status' => $status,
            'created_at' => now(),
            'updated_at' => now(),
        ];
    }

    private function assertActiveOrderConflict(callable $callback, string $messageFragment): void
    {
        try {
            $callback();
        } catch (ActiveOrderExistsException $exception) {
            $this->assertStringContainsString($messageFragment, $exception->getMessage());

            return;
        }

        $this->fail('Expected ActiveOrderExistsException was not thrown.');
    }
}
