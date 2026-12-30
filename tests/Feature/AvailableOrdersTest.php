<?php

namespace Tests\Feature;

use App\Models\Order;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Tests\TestCase;

class AvailableOrdersTest extends TestCase
{
    use RefreshDatabase;

    protected function tearDown(): void
    {
        Carbon::setTestNow();

        parent::tearDown();
    }

    public function test_guest_receives_json_401(): void
    {
        $this->get('/api/orders/available', ['Accept' => 'application/json'])
            ->assertUnauthorized()
            ->assertHeader('Content-Type', 'application/json')
            ->assertExactJson(['message' => 'Unauthenticated.']);

        $this->getJson('/api/orders/available')
            ->assertUnauthorized()
            ->assertHeader('Content-Type', 'application/json')
            ->assertExactJson(['message' => 'Unauthenticated.']);
    }

    public function test_client_receives_json_403(): void
    {
        $client = User::factory()->client()->create();

        $this->actingAs($client)
            ->get('/api/orders/available', ['Accept' => 'application/json'])
            ->assertForbidden()
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonStructure(['message']);

        $this->actingAs($client)
            ->getJson('/api/orders/available')
            ->assertForbidden()
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonStructure(['message']);
    }

    public function test_online_free_driver_receives_only_new_unassigned_orders_with_exact_contract(): void
    {
        Carbon::setTestNow('2026-01-02 12:34:56');

        $driver = User::factory()->driver()->create(['is_online' => true]);
        $otherDriver = User::factory()->driver()->create(['is_online' => true]);
        $client = User::factory()->client()->create([
            'name' => 'Private Client',
            'email' => 'private-client@example.com',
        ]);

        $first = Order::factory()
            ->newOrder()
            ->for($client, 'client')
            ->create([
                'driver_id' => null,
                'pickup_address' => 'First pickup',
                'pickup_lat' => 55.7558,
                'pickup_lng' => 37.6173,
                'destination_address' => 'First destination',
                'destination_lat' => 55.8,
                'destination_lng' => 37.7,
            ]);

        $second = Order::factory()
            ->newOrder()
            ->for($client, 'client')
            ->create([
                'driver_id' => null,
                'pickup_address' => 'Second pickup',
                'pickup_lat' => 56.1234,
                'pickup_lng' => 37.1234,
                'destination_address' => 'Second destination',
                'destination_lat' => 56.4321,
                'destination_lng' => 37.4321,
            ]);

        Order::factory()->newOrder()->for($client, 'client')->create(['driver_id' => $otherDriver->id]);
        Order::factory()->accepted()->for($client, 'client')->create(['driver_id' => null]);
        Order::factory()->arrived()->for($client, 'client')->create(['driver_id' => null]);
        Order::factory()->inProgress()->for($client, 'client')->create(['driver_id' => null]);
        Order::factory()->completed()->for($client, 'client')->create(['driver_id' => null]);
        Order::factory()->cancelled()->for($client, 'client')->create(['driver_id' => null]);

        $response = $this->actingAs($driver)
            ->get('/api/orders/available', ['Accept' => 'application/json'])
            ->assertOk()
            ->assertHeader('Content-Type', 'application/json');

        $payload = $response->json();

        $this->assertIsArray($payload);
        $this->assertTrue(array_is_list($payload));
        $this->assertCount(2, $payload);
        $this->assertSame([$first->id, $second->id], array_column($payload, 'id'));

        $expectedKeys = [
            'id',
            'pickup_address',
            'pickup_lat',
            'pickup_lng',
            'destination_address',
            'destination_lat',
            'destination_lng',
            'status',
            'updated_at',
        ];

        foreach ($payload as $item) {
            $this->assertSame($expectedKeys, array_keys($item));
            $this->assertIsInt($item['id']);
            $this->assertIsString($item['pickup_address']);
            $this->assertIsFloat($item['pickup_lat']);
            $this->assertIsFloat($item['pickup_lng']);
            $this->assertIsString($item['destination_address']);
            $this->assertIsFloat($item['destination_lat']);
            $this->assertIsFloat($item['destination_lng']);
            $this->assertSame('new', $item['status']);
            $this->assertIsString($item['updated_at']);
            $this->assertSame('2026-01-02T12:34:56.000000Z', $item['updated_at']);
        }

        $this->assertSame([
            'id' => $first->id,
            'pickup_address' => 'First pickup',
            'pickup_lat' => 55.7558,
            'pickup_lng' => 37.6173,
            'destination_address' => 'First destination',
            'destination_lat' => 55.8,
            'destination_lng' => 37.7,
            'status' => 'new',
            'updated_at' => '2026-01-02T12:34:56.000000Z',
        ], $payload[0]);

        $this->assertArrayNotHasKey('client_id', $payload[0]);
        $this->assertArrayNotHasKey('driver_id', $payload[0]);
        $this->assertArrayNotHasKey('created_at', $payload[0]);
        $this->assertStringNotContainsString('Private Client', $response->getContent());
        $this->assertStringNotContainsString('private-client@example.com', $response->getContent());
    }

    public function test_offline_driver_receives_empty_array(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => false]);
        Order::factory()->newOrder()->create(['driver_id' => null]);

        $this->actingAs($driver)
            ->get('/api/orders/available', ['Accept' => 'application/json'])
            ->assertOk()
            ->assertExactJson([]);
    }

    public function test_online_driver_with_active_order_receives_empty_array(): void
    {
        $client = User::factory()->client()->create();
        $existing = Order::factory()->newOrder()->for($client, 'client')->create(['driver_id' => null]);

        foreach (['newOrder', 'accepted', 'arrived', 'inProgress'] as $state) {
            $driver = User::factory()->driver()->create(['is_online' => true]);
            $order = Order::factory()->{$state}()->for($client, 'client')->create([
                'driver_id' => $driver->id,
            ]);

            $this->actingAs($driver)
                ->get('/api/orders/available', ['Accept' => 'application/json'])
                ->assertOk()
                ->assertExactJson([]);

            $this->assertNotNull($order->id);
        }

        // The unassigned new order is still available to a free online driver.
        $freeDriver = User::factory()->driver()->create(['is_online' => true]);
        $this->actingAs($freeDriver)
            ->get('/api/orders/available', ['Accept' => 'application/json'])
            ->assertOk()
            ->assertJsonCount(1)
            ->assertJsonPath('0.id', $existing->id);
    }

    public function test_completed_or_cancelled_assigned_orders_do_not_block_driver(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $client = User::factory()->client()->create();
        $available = Order::factory()->newOrder()->for($client, 'client')->create(['driver_id' => null]);

        Order::factory()->completed()->for($client, 'client')->create(['driver_id' => $driver->id]);
        Order::factory()->cancelled()->for($client, 'client')->create(['driver_id' => $driver->id]);

        $this->actingAs($driver)
            ->get('/api/orders/available', ['Accept' => 'application/json'])
            ->assertOk()
            ->assertJsonCount(1)
            ->assertJsonPath('0.id', $available->id);
    }

    public function test_non_new_or_assigned_orders_are_not_returned(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $otherDriver = User::factory()->driver()->create(['is_online' => true]);
        $client = User::factory()->client()->create();

        Order::factory()->newOrder()->for($client, 'client')->create(['driver_id' => $otherDriver->id]);
        Order::factory()->accepted()->for($client, 'client')->create(['driver_id' => null]);
        Order::factory()->arrived()->for($client, 'client')->create(['driver_id' => null]);
        Order::factory()->inProgress()->for($client, 'client')->create(['driver_id' => null]);
        Order::factory()->completed()->for($client, 'client')->create(['driver_id' => null]);
        Order::factory()->cancelled()->for($client, 'client')->create(['driver_id' => null]);

        $this->actingAs($driver)
            ->get('/api/orders/available', ['Accept' => 'application/json'])
            ->assertOk()
            ->assertExactJson([]);
    }

    public function test_empty_available_list_returns_empty_array(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => true]);

        $this->actingAs($driver)
            ->get('/api/orders/available', ['Accept' => 'application/json'])
            ->assertOk()
            ->assertExactJson([]);
    }

    public function test_get_request_does_not_require_csrf_token(): void
    {
        $this->app['env'] = 'local';

        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()->newOrder()->create(['driver_id' => null]);

        $this->actingAs($driver)
            ->get('/api/orders/available', ['Accept' => 'application/json'])
            ->assertOk()
            ->assertJsonPath('0.id', $order->id);
    }
}
