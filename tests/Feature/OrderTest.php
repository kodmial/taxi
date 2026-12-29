<?php

namespace Tests\Feature;

use App\Enums\OrderStatus;
use App\Models\Order;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class OrderTest extends TestCase
{
    use RefreshDatabase;

    public function test_orders_table_has_expected_columns_and_defaults(): void
    {
        $this->assertTrue(Schema::hasTable('orders'));

        foreach ([
            'id',
            'client_id',
            'driver_id',
            'pickup_address',
            'pickup_lat',
            'pickup_lng',
            'destination_address',
            'destination_lat',
            'destination_lng',
            'status',
            'created_at',
            'updated_at',
        ] as $column) {
            $this->assertTrue(Schema::hasColumn('orders', $column), "Missing column: {$column}");
        }

        $client = User::factory()->client()->create();
        $order = Order::query()->create([
            'client_id' => $client->id,
            'pickup_address' => 'Pickup',
            'pickup_lat' => 55.75,
            'pickup_lng' => 37.62,
            'destination_address' => 'Destination',
            'destination_lat' => 55.8,
            'destination_lng' => 37.7,
        ]);

        $this->assertNull($order->driver_id);
        $this->assertSame(OrderStatus::New, $order->status);
        $this->assertSame('new', $order->getRawOriginal('status'));
        $this->assertSame('new', $order->fresh()->status->value);
    }

    public function test_factory_creates_order_with_all_fields_and_relations(): void
    {
        $order = Order::factory()->create();

        $this->assertNotNull($order->client_id);
        $this->assertNotNull($order->driver_id);
        $this->assertNotNull($order->pickup_address);
        $this->assertNotNull($order->pickup_lat);
        $this->assertNotNull($order->pickup_lng);
        $this->assertNotNull($order->destination_address);
        $this->assertNotNull($order->destination_lat);
        $this->assertNotNull($order->destination_lng);
        $this->assertSame(OrderStatus::New, $order->status);

        $this->assertInstanceOf(User::class, $order->client);
        $this->assertInstanceOf(User::class, $order->driver);
        $this->assertSame(User::ROLE_CLIENT, $order->client->role);
        $this->assertSame(User::ROLE_DRIVER, $order->driver->role);
        $this->assertTrue($order->client->is($order->client()->first()));
        $this->assertTrue($order->driver->is($order->driver()->first()));
    }

    public function test_factory_has_a_state_for_every_status(): void
    {
        $states = [
            'newOrder' => OrderStatus::New,
            'accepted' => OrderStatus::Accepted,
            'arrived' => OrderStatus::Arrived,
            'inProgress' => OrderStatus::InProgress,
            'completed' => OrderStatus::Completed,
            'cancelled' => OrderStatus::Cancelled,
        ];

        foreach ($states as $state => $status) {
            $order = Order::factory()->{$state}()->create();

            $this->assertSame($status, $order->status);
            $this->assertDatabaseHas('orders', [
                'id' => $order->id,
                'status' => $status->value,
            ]);
        }
    }

    public function test_available_for_driver_scope_returns_only_new_unassigned_orders(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();

        $available = Order::factory()->newOrder()->for($client, 'client')->create(['driver_id' => null]);
        $secondAvailable = Order::factory()->newOrder()->for($client, 'client')->create(['driver_id' => null]);
        Order::factory()->newOrder()->for($client, 'client')->create(['driver_id' => $driver->id]);
        Order::factory()->accepted()->for($client, 'client')->create(['driver_id' => null]);
        Order::factory()->accepted()->for($client, 'client')->create(['driver_id' => $driver->id]);
        Order::factory()->arrived()->for($client, 'client')->create(['driver_id' => null]);
        Order::factory()->completed()->for($client, 'client')->create(['driver_id' => null]);
        Order::factory()->cancelled()->for($client, 'client')->create(['driver_id' => null]);

        $ids = Order::query()->availableForDriver()->pluck('id')->all();

        $this->assertEqualsCanonicalizing([$available->id, $secondAvailable->id], $ids);
    }

    public function test_available_for_driver_scope_can_be_chained(): void
    {
        $client = User::factory()->client()->create();
        $available = Order::factory()->newOrder()->for($client, 'client')->create(['driver_id' => null]);
        Order::factory()->newOrder()->for($client, 'client')->create(['driver_id' => User::factory()->driver()->create()->id]);

        $this->assertTrue($available->is(Order::availableForDriver()->first()));
        $this->assertSame([$available->id], Order::availableForDriver()->pluck('id')->all());
    }

    public function test_order_can_store_null_driver_and_has_foreign_keys(): void
    {
        $client = User::factory()->client()->create();
        $order = Order::factory()->for($client, 'client')->create(['driver_id' => null]);

        $this->assertNull($order->driver);
        $this->assertTrue($order->client->is($client));

        $foreignKeys = collect(Schema::getForeignKeys('orders'));
        $this->assertTrue($foreignKeys->contains(fn (array $key) => $key['columns'] === ['client_id'] && $key['foreign_table'] === 'users'));
        $this->assertTrue($foreignKeys->contains(fn (array $key) => $key['columns'] === ['driver_id'] && $key['foreign_table'] === 'users'));

        $columns = collect(Schema::getColumns('orders'))->keyBy('name');
        $this->assertFalse($columns['client_id']['nullable']);
        $this->assertTrue($columns['driver_id']['nullable']);
        $this->assertSame("'new'", $columns['status']['default']);
    }
}
