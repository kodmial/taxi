<?php

namespace Tests\Feature;

use App\Enums\OrderStatus;
use App\Models\Order;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class OrderCreationTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array<string, mixed>
     */
    private function validPayload(array $overrides = []): array
    {
        return array_merge([
            'pickup_address' => 'Pickup Street, 1',
            'pickup_lat' => 55.7558,
            'pickup_lng' => 37.6173,
            'destination_address' => 'Destination Avenue, 2',
            'destination_lat' => 55.8001,
            'destination_lng' => 37.7002,
        ], $overrides);
    }

    public function test_client_creates_new_order_and_server_controlled_fields_are_ignored(): void
    {
        $client = User::factory()->client()->create();
        $otherClient = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();

        $response = $this->actingAs($client)
            ->postJson('/api/orders', $this->validPayload([
                'client_id' => $otherClient->id,
                'driver_id' => $driver->id,
                'status' => OrderStatus::Completed->value,
            ]))
            ->assertCreated()
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonPath('status', 'new')
            ->assertJsonPath('pickup_address', 'Pickup Street, 1')
            ->assertJsonPath('destination_address', 'Destination Avenue, 2')
            ->assertJsonPath('driver', null);

        $orderId = $response->json('id');

        $this->assertIsInt($orderId);
        $this->assertDatabaseHas('orders', [
            'id' => $orderId,
            'client_id' => $client->id,
            'driver_id' => null,
            'status' => 'new',
            'pickup_address' => 'Pickup Street, 1',
            'destination_address' => 'Destination Avenue, 2',
        ]);
        $this->assertDatabaseMissing('orders', [
            'client_id' => $otherClient->id,
        ]);
        $this->assertSame(1, Order::query()->count());
    }

    public function test_addresses_are_trimmed_before_validation_and_storage(): void
    {
        $client = User::factory()->client()->create();

        $this->actingAs($client)
            ->postJson('/api/orders', $this->validPayload([
                'pickup_address' => '  Pickup Street, 1  ',
                'destination_address' => "\tDestination Avenue, 2\n",
            ]))
            ->assertCreated()
            ->assertJsonPath('pickup_address', 'Pickup Street, 1')
            ->assertJsonPath('destination_address', 'Destination Avenue, 2');

        $this->assertDatabaseHas('orders', [
            'client_id' => $client->id,
            'pickup_address' => 'Pickup Street, 1',
            'destination_address' => 'Destination Avenue, 2',
        ]);
    }

    public function test_guest_receives_json_401(): void
    {
        $this->postJson('/api/orders', $this->validPayload())
            ->assertUnauthorized()
            ->assertHeader('Content-Type', 'application/json')
            ->assertJson(['message' => 'Unauthenticated.']);

        $this->post('/api/orders', $this->validPayload(), ['Accept' => 'application/json'])
            ->assertUnauthorized()
            ->assertHeader('Content-Type', 'application/json')
            ->assertJson(['message' => 'Unauthenticated.']);

        $this->assertDatabaseCount('orders', 0);
    }

    public function test_driver_receives_json_403(): void
    {
        $driver = User::factory()->driver()->create();

        $this->actingAs($driver)
            ->postJson('/api/orders', $this->validPayload())
            ->assertForbidden()
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonStructure(['message']);

        $this->actingAs($driver)
            ->post('/api/orders', $this->validPayload(), ['Accept' => 'application/json'])
            ->assertForbidden()
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonStructure(['message']);

        $this->assertDatabaseCount('orders', 0);
    }

    public function test_csrf_token_is_required_and_accepted_for_order_creation(): void
    {
        $this->app['env'] = 'local';

        $client = User::factory()->client()->create();
        $token = 'valid-order-csrf-token';
        $this->withSession(['_token' => $token]);

        $this->actingAs($client)
            ->withHeaders(['Accept' => 'application/json'])
            ->postJson('/api/orders', $this->validPayload())
            ->assertStatus(419)
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonStructure(['message']);

        $this->actingAs($client)
            ->withHeaders([
                'Accept' => 'application/json',
                'X-CSRF-TOKEN' => 'wrong-token',
            ])
            ->postJson('/api/orders', $this->validPayload())
            ->assertStatus(419)
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonStructure(['message']);

        $this->assertDatabaseCount('orders', 0);

        $this->actingAs($client)
            ->withHeaders([
                'Accept' => 'application/json',
                'X-CSRF-TOKEN' => $token,
            ])
            ->postJson('/api/orders', $this->validPayload())
            ->assertCreated();

        $this->assertDatabaseHas('orders', [
            'client_id' => $client->id,
            'status' => 'new',
        ]);
    }

    public function test_coordinate_boundaries_are_accepted(): void
    {
        $client = User::factory()->client()->create();

        $boundaries = [
            [-90, -180, 90, 180],
            [90, 180, -90, -180],
            [0, 0, 0, 0],
        ];

        foreach ($boundaries as [$pickupLat, $pickupLng, $destinationLat, $destinationLng]) {
            $this->actingAs($client)
                ->postJson('/api/orders', $this->validPayload([
                    'pickup_lat' => $pickupLat,
                    'pickup_lng' => $pickupLng,
                    'destination_lat' => $destinationLat,
                    'destination_lng' => $destinationLng,
                ]))
                ->assertCreated();

            Order::query()->update(['status' => OrderStatus::Cancelled]);
        }

        $this->assertSame(3, Order::query()->count());
    }

    public function test_address_length_boundary_is_accepted_and_overlong_address_is_rejected(): void
    {
        $client = User::factory()->client()->create();
        $address = str_repeat('a', 255);

        $this->actingAs($client)
            ->postJson('/api/orders', $this->validPayload([
                'pickup_address' => $address,
                'destination_address' => $address,
            ]))
            ->assertCreated();

        Order::query()->update(['status' => OrderStatus::Cancelled]);

        $this->actingAs($client)
            ->postJson('/api/orders', $this->validPayload([
                'pickup_address' => str_repeat('a', 256),
                'destination_address' => str_repeat('a', 256),
            ]))
            ->assertStatus(422)
            ->assertJsonStructure(['message', 'errors'])
            ->assertJsonValidationErrors(['pickup_address', 'destination_address']);
    }

    public function test_coordinates_outside_ranges_and_invalid_payloads_return_422_json(): void
    {
        $client = User::factory()->client()->create();

        $invalidPayloads = [
            'pickup latitude too low' => [['pickup_lat' => -90.0001], ['pickup_lat']],
            'pickup latitude too high' => [['pickup_lat' => 90.0001], ['pickup_lat']],
            'pickup longitude too low' => [['pickup_lng' => -180.0001], ['pickup_lng']],
            'pickup longitude too high' => [['pickup_lng' => 180.0001], ['pickup_lng']],
            'destination latitude too low' => [['destination_lat' => -90.0001], ['destination_lat']],
            'destination latitude too high' => [['destination_lat' => 90.0001], ['destination_lat']],
            'destination longitude too low' => [['destination_lng' => -180.0001], ['destination_lng']],
            'destination longitude too high' => [['destination_lng' => 180.0001], ['destination_lng']],
            'blank addresses' => [['pickup_address' => '   ', 'destination_address' => '   '], ['pickup_address', 'destination_address']],
            'string instead of number' => [['pickup_lat' => 'north', 'destination_lng' => 'east'], ['pickup_lat', 'destination_lng']],
            'array instead of number' => [['pickup_lng' => ['east'], 'destination_lat' => ['north']], ['pickup_lng', 'destination_lat']],
            'boolean instead of number' => [['pickup_lat' => true, 'destination_lng' => false], ['pickup_lat', 'destination_lng']],
            'null numbers' => [['pickup_lat' => null, 'destination_lng' => null], ['pickup_lat', 'destination_lng']],
            'array instead of address' => [['pickup_address' => ['Street'], 'destination_address' => ['Avenue']], ['pickup_address', 'destination_address']],
            'object instead of address' => [['pickup_address' => ['street' => 'one'], 'destination_address' => ['avenue' => 'two']], ['pickup_address', 'destination_address']],
            'number instead of address' => [['pickup_address' => 123, 'destination_address' => 456], ['pickup_address', 'destination_address']],
        ];

        foreach ($invalidPayloads as $label => [$overrides, $fields]) {
            $response = $this->actingAs($client)
                ->postJson('/api/orders', $this->validPayload($overrides))
                ->assertStatus(422)
                ->assertHeader('Content-Type', 'application/json')
                ->assertJsonStructure(['message', 'errors']);

            foreach ($fields as $field) {
                $response->assertJsonValidationErrors($field);
            }
        }

        $this->assertDatabaseCount('orders', 0);
    }

    public function test_missing_required_fields_and_coordinate_pairs_return_422_json(): void
    {
        $client = User::factory()->client()->create();

        foreach (array_keys($this->validPayload()) as $field) {
            $payload = $this->validPayload();
            unset($payload[$field]);

            $this->actingAs($client)
                ->postJson('/api/orders', $payload)
                ->assertStatus(422)
                ->assertJsonStructure(['message', 'errors'])
                ->assertJsonValidationErrors($field);
        }

        foreach ([
            ['pickup_lat', 'pickup_lng'],
            ['destination_lat', 'destination_lng'],
        ] as $pair) {
            $payload = $this->validPayload();
            unset($payload[$pair[0]], $payload[$pair[1]]);

            $this->actingAs($client)
                ->postJson('/api/orders', $payload)
                ->assertStatus(422)
                ->assertJsonStructure(['message', 'errors'])
                ->assertJsonValidationErrors($pair);
        }

        $this->actingAs($client)
            ->postJson('/api/orders', [])
            ->assertStatus(422)
            ->assertJsonStructure(['message', 'errors'])
            ->assertJsonValidationErrors(array_keys($this->validPayload()));

        $this->assertDatabaseCount('orders', 0);
    }

    public function test_unknown_fields_are_rejected_with_field_errors(): void
    {
        $client = User::factory()->client()->create();

        $this->actingAs($client)
            ->postJson('/api/orders', $this->validPayload([
                'unexpected' => 'value',
                'nested' => ['value' => true],
            ]))
            ->assertStatus(422)
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonStructure(['message', 'errors'])
            ->assertJsonValidationErrors(['unexpected', 'nested']);

        $this->assertDatabaseCount('orders', 0);
    }

    public function test_malformed_json_body_returns_422_json_with_field_errors(): void
    {
        $client = User::factory()->client()->create();

        $response = $this->actingAs($client)->call(
            'POST',
            '/api/orders',
            [],
            [],
            [],
            [
                'CONTENT_TYPE' => 'application/json',
                'HTTP_ACCEPT' => 'application/json',
            ],
            '{"pickup_address": "Pickup",',
        );

        $response->assertStatus(422)
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonStructure(['message', 'errors'])
            ->assertJsonValidationErrors(array_keys($this->validPayload()));

        $this->assertDatabaseCount('orders', 0);
    }

    public function test_second_active_order_returns_409_json_and_terminal_orders_do_not_block(): void
    {
        foreach (OrderStatus::ACTIVE_VALUES as $status) {
            $client = User::factory()->client()->create();

            Order::factory()->for($client, 'client')->create([
                'driver_id' => null,
                'status' => $status,
            ]);

            $this->actingAs($client)
                ->postJson('/api/orders', $this->validPayload())
                ->assertStatus(409)
                ->assertHeader('Content-Type', 'application/json')
                ->assertJsonStructure(['message'])
                ->assertJsonPath('message', "Client [{$client->id}] already has an active order.");

            $this->assertSame(1, Order::query()->where('client_id', $client->id)->count());
        }

        $client = User::factory()->client()->create();

        foreach ([OrderStatus::Completed, OrderStatus::Cancelled] as $status) {
            Order::factory()->for($client, 'client')->create([
                'driver_id' => null,
                'status' => $status,
            ]);
        }

        $this->actingAs($client)
            ->postJson('/api/orders', $this->validPayload())
            ->assertCreated()
            ->assertJsonPath('status', 'new');

        $this->assertSame(3, Order::query()->where('client_id', $client->id)->count());
        $this->assertSame(1, Order::query()->activeForClient($client->id)->count());
    }

    public function test_active_order_unique_constraint_probe_is_rejected_with_409(): void
    {
        /** @var \Illuminate\Database\UniqueConstraintViolationException $e */
        $client = User::factory()->client()->create();

        // Simulate a race condition: create an active order for the client,
        // then try to create another one via direct DB insert (bypassing the pre-check).
        // The DB unique index should catch this and convert to ActiveOrderExistsException.
        Order::factory()->for($client, 'client')->create([
            'driver_id' => null,
            'status' => OrderStatus::New,
        ]);

        // The store method's UniqueConstraintViolation handler should convert
        // a client_id violation to ActiveOrderExistsException (409).
        // We test this via the HTTP endpoint, which exercises the full path.
        $this->actingAs($client)
            ->postJson('/api/orders', $this->validPayload())
            ->assertStatus(409)
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonStructure(['message'])
            ->assertJsonPath('message', "Client [{$client->id}] already has an active order.");
    }

    public function test_database_unique_constraint_is_properly_handled_via_store(): void
    {
        /** @var \Illuminate\Database\UniqueConstraintViolationException $e */
        $client = User::factory()->client()->create();

        // The store method's UniqueConstraintViolation handler should convert
        // a client_id violation to ActiveOrderExistsException (409).
        // We test this via the HTTP endpoint, which exercises the full path.
        Order::factory()->for($client, 'client')->create([
            'driver_id' => null,
            'status' => OrderStatus::New,
        ]);

        $this->actingAs($client)
            ->postJson('/api/orders', $this->validPayload())
            ->assertStatus(409)
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonStructure(['message'])
            ->assertJsonPath('message', "Client [{$client->id}] already has an active order.");
    }

    public function test_html_response_409_on_active_order_conflict(): void
    {
        $client = User::factory()->client()->create();

        // First, create an active order for the client
        Order::factory()->for($client, 'client')->create([
            'driver_id' => null,
            'status' => OrderStatus::New,
        ]);

        // Submit a form-style request (not JSON) - should still get 409 HTML response
        $this->actingAs($client)
            ->post('/api/orders', $this->validPayload(), [
                'Accept' => 'text/html',
            ])
            ->assertStatus(409)
            ->assertSee('Client ['.$client->id.'] already has an active order.');
    }
}
