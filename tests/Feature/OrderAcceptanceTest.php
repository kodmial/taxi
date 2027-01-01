<?php

namespace Tests\Feature;

use App\Enums\OrderStatus;
use App\Exceptions\IncompleteDriverProfileException;
use App\Models\DriverProfile;
use App\Models\Order;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class OrderAcceptanceTest extends TestCase
{
    use RefreshDatabase;

    protected function tearDown(): void
    {
        Carbon::setTestNow();

        parent::tearDown();
    }

    private function postEmptyJson(string $uri): TestResponse
    {
        return $this->call('POST', $uri, [], [], [], $this->transformHeadersToServerVars([
            'Accept' => 'application/json',
            'Content-Type' => 'application/json',
        ]), '{}');
    }

    /**
     * @return array<string, mixed>
     */
    private function orderRow(Order $order): array
    {
        return (array) DB::table('orders')->where('id', $order->id)->first();
    }

    public function test_online_free_driver_accepts_new_unassigned_order(): void
    {
        $driver = User::factory()->driver()->withVehicleProfile()->create(['is_online' => true]);
        $client = User::factory()->client()->create();
        $order = Order::factory()
            ->newOrder()
            ->for($client, 'client')
            ->create(['driver_id' => null]);

        $response = $this->actingAs($driver)
            ->postEmptyJson("/api/orders/{$order->id}/accept")
            ->assertOk()
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonPath('id', $order->id)
            ->assertJsonPath('status', 'accepted')
            ->assertJsonPath('driver.id', $driver->id);

        $this->assertSame('accepted', $response->json('status'));

        $order->refresh();
        $this->assertSame($driver->id, $order->driver_id);
        $this->assertSame(OrderStatus::Accepted, $order->status);
        $this->assertSame(1, Order::query()->activeForDriver($driver->id)->count());

        $this->actingAs($driver)
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertJsonPath('order.id', $order->id)
            ->assertJsonPath('order.status', 'accepted');

        $otherDriver = User::factory()->driver()->create(['is_online' => true]);
        $this->actingAs($otherDriver)
            ->getJson('/api/orders/available')
            ->assertOk()
            ->assertExactJson([]);

        $this->assertSame(0, Order::query()->availableForDriver()->count());
    }

    public function test_incomplete_or_missing_vehicle_profile_blocks_acceptance(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $this->assertNull($driver->driverProfile);
        $order = Order::factory()->newOrder()->create(['driver_id' => null]);
        $before = $this->orderRow($order);

        $this->actingAs($driver)
            ->postEmptyJson("/api/orders/{$order->id}/accept")
            ->assertStatus(409)
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonStructure(['message', 'code'])
            ->assertJsonPath('code', IncompleteDriverProfileException::CODE)
            ->assertJsonPath('message', IncompleteDriverProfileException::forAcceptance()->getMessage());

        $this->assertSame($before, $this->orderRow($order));
        $this->assertNull($order->fresh()->driver_id);
        $this->assertSame(OrderStatus::New, $order->fresh()->status);
        $this->assertSame(0, Order::query()->activeForDriver($driver->id)->count());
    }

    public function test_partially_filled_vehicle_profile_blocks_acceptance(): void
    {
        $incompleteProfiles = [
            'empty string' => ['car_model' => '', 'car_color' => 'Red', 'car_number' => 'A001AA'],
            'whitespace only' => ['car_model' => 'Lada', 'car_color' => '   ', 'car_number' => 'A001AA'],
            'blank number' => ['car_model' => 'Lada', 'car_color' => 'Red', 'car_number' => "\t "],
            'spaces everywhere' => ['car_model' => '  ', 'car_color' => ' ', 'car_number' => "\t"],
        ];

        foreach ($incompleteProfiles as $attributes) {
            $driver = User::factory()->driver()->create(['is_online' => true]);
            DriverProfile::factory()->create(['user_id' => $driver->id] + $attributes);
            $order = Order::factory()->newOrder()->create(['driver_id' => null]);
            $before = $this->orderRow($order);

            $this->assertFalse($driver->fresh()->hasCompleteDriverProfile());

            $this->actingAs($driver)
                ->postEmptyJson("/api/orders/{$order->id}/accept")
                ->assertStatus(409)
                ->assertJsonPath('code', IncompleteDriverProfileException::CODE)
                ->assertJsonPath('message', IncompleteDriverProfileException::forAcceptance()->getMessage());

            $this->assertSame($before, $this->orderRow($order));
            $this->assertNull($order->fresh()->driver_id);
            $this->assertSame(OrderStatus::New, $order->fresh()->status);
        }
    }

    public function test_complete_vehicle_profile_allows_acceptance_and_fills_vehicle_payload(): void
    {
        $driver = User::factory()->driver()->withVehicleProfile()->create(['is_online' => true]);
        $profile = $driver->fresh()->driverProfile;
        $order = Order::factory()->newOrder()->create(['driver_id' => null]);

        $this->actingAs($driver)
            ->postEmptyJson("/api/orders/{$order->id}/accept")
            ->assertOk()
            ->assertJsonPath('status', 'accepted')
            ->assertJsonPath('driver.id', $driver->id)
            ->assertJsonPath('vehicle.car_model', $profile->car_model)
            ->assertJsonPath('vehicle.car_color', $profile->car_color)
            ->assertJsonPath('vehicle.car_number', $profile->car_number);

        $this->actingAs($driver)
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertJsonPath('order.id', $order->id)
            ->assertJsonPath('order.vehicle.car_model', $profile->car_model)
            ->assertJsonPath('order.vehicle.car_number', $profile->car_number);

        $this->assertSame($driver->id, $order->fresh()->driver_id);
        $this->assertSame(OrderStatus::Accepted, $order->fresh()->status);
    }

    public function test_offline_driver_gets_409_and_order_is_unchanged(): void
    {
        Carbon::setTestNow('2026-01-01 12:00:00');

        $driver = User::factory()->driver()->create(['is_online' => false]);
        $order = Order::factory()->newOrder()->create(['driver_id' => null]);
        $before = $this->orderRow($order);

        $this->actingAs($driver)
            ->postEmptyJson("/api/orders/{$order->id}/accept")
            ->assertStatus(409)
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonStructure(['message'])
            ->assertJsonPath('message', 'Водитель должен быть онлайн, чтобы принять заказ.');

        $this->assertSame($before, $this->orderRow($order));
    }

    public function test_busy_driver_gets_409_for_every_active_order_status_and_order_is_unchanged(): void
    {
        foreach (OrderStatus::ACTIVE_VALUES as $status) {
            $driver = User::factory()->driver()->create(['is_online' => true]);
            $existingClient = User::factory()->client()->create();
            $targetClient = User::factory()->client()->create();

            Order::factory()
                ->for($existingClient, 'client')
                ->for($driver, 'driver')
                ->create(['status' => $status]);

            $target = Order::factory()
                ->newOrder()
                ->for($targetClient, 'client')
                ->create(['driver_id' => null]);
            $before = $this->orderRow($target);

            $this->actingAs($driver)
                ->postEmptyJson("/api/orders/{$target->id}/accept")
                ->assertStatus(409)
                ->assertJsonPath('message', 'У клиента уже есть активный заказ.');

            $this->assertSame($before, $this->orderRow($target));
            $this->assertSame(1, Order::query()->activeForDriver($driver->id)->count());
        }
    }

    public function test_non_new_completed_and_cancelled_orders_get_409_without_changes(): void
    {
        foreach (['accepted', 'arrived', 'inProgress', 'completed', 'cancelled'] as $state) {
            $driver = User::factory()->driver()->create(['is_online' => true]);
            $order = Order::factory()->{$state}()->create(['driver_id' => null]);
            $before = $this->orderRow($order);

            $this->actingAs($driver)
                ->postEmptyJson("/api/orders/{$order->id}/accept")
                ->assertStatus(409)
                ->assertHeader('Content-Type', 'application/json')
                ->assertJsonStructure(['message']);

            $this->assertSame($before, $this->orderRow($order));
            $this->assertNull($order->fresh()->driver_id);
        }
    }

    public function test_already_assigned_order_is_409_conflict_not_403(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $otherDriver = User::factory()->driver()->create(['is_online' => false]);

        $assignedToOther = Order::factory()->newOrder()->create(['driver_id' => $otherDriver->id]);
        $beforeOther = $this->orderRow($assignedToOther);

        $this->actingAs($driver)
            ->postEmptyJson("/api/orders/{$assignedToOther->id}/accept")
            ->assertStatus(409)
            ->assertJsonPath('message', 'Водитель должен быть онлайн, чтобы принять заказ.');

        $this->assertSame($beforeOther, $this->orderRow($assignedToOther));

        $assignedToSelf = Order::factory()->newOrder()->create(['driver_id' => $driver->id]);
        $beforeSelf = $this->orderRow($assignedToSelf);

        $this->actingAs($driver)
            ->postEmptyJson("/api/orders/{$assignedToSelf->id}/accept")
            ->assertStatus(409);

        $this->assertSame($beforeSelf, $this->orderRow($assignedToSelf));
    }

    public function test_guest_gets_json_401(): void
    {
        $order = Order::factory()->newOrder()->create(['driver_id' => null]);
        $before = $this->orderRow($order);
        $uri = "/api/orders/{$order->id}/accept";

        $this->postJson($uri)
            ->assertUnauthorized()
            ->assertHeader('Content-Type', 'application/json')
            ->assertExactJson(['message' => 'Unauthenticated.']);

        $this->post($uri, [], ['Accept' => 'application/json'])
            ->assertUnauthorized()
            ->assertExactJson(['message' => 'Unauthenticated.']);

        $this->post($uri)
            ->assertUnauthorized()
            ->assertExactJson(['message' => 'Unauthenticated.']);

        $this->assertSame($before, $this->orderRow($order));
    }

    public function test_client_gets_json_403_and_cannot_accept(): void
    {
        $client = User::factory()->client()->create();
        $order = Order::factory()->newOrder()->create(['driver_id' => null]);
        $before = $this->orderRow($order);

        $this->actingAs($client)
            ->postJson("/api/orders/{$order->id}/accept")
            ->assertForbidden()
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonStructure(['message']);

        $this->actingAs($client)
            ->post("/api/orders/{$order->id}/accept", [], ['Accept' => 'application/json'])
            ->assertForbidden();

        $this->assertSame($before, $this->orderRow($order));
    }

    public function test_csrf_token_is_required_and_json_contract_is_enforced(): void
    {
        $this->app['env'] = 'local';

        $driver = User::factory()->driver()->withVehicleProfile()->create(['is_online' => true]);
        $order = Order::factory()->newOrder()->create(['driver_id' => null]);
        $before = $this->orderRow($order);
        $uri = "/api/orders/{$order->id}/accept";
        $token = 'accept-order-csrf-token';

        $this->actingAs($driver)
            ->postEmptyJson($uri)
            ->assertStatus(419)
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonStructure(['message']);

        $this->actingAs($driver)
            ->withSession(['_token' => $token])
            ->withHeader('X-CSRF-TOKEN', 'wrong-token')
            ->postEmptyJson($uri)
            ->assertStatus(419)
            ->assertHeader('Content-Type', 'application/json');

        $this->assertSame($before, $this->orderRow($order));

        $this->actingAs($driver)
            ->withSession(['_token' => $token])
            ->withHeader('X-CSRF-TOKEN', $token)
            ->postEmptyJson($uri)
            ->assertOk()
            ->assertJsonPath('status', 'accepted');

        $this->assertSame($driver->id, $order->fresh()->driver_id);
        $this->assertSame(OrderStatus::Accepted, $order->fresh()->status);
    }

    public function test_nonexistent_and_invalid_order_ids_return_404_json(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => true]);

        foreach (['999999', 'not-an-id', '0', '-1'] as $id) {
            $this->actingAs($driver)
                ->postJson("/api/orders/{$id}/accept")
                ->assertNotFound();
        }
    }

    public function test_broken_payloads_return_422_json_without_changes(): void
    {
        $driver = User::factory()->driver()->withVehicleProfile()->create(['is_online' => true]);
        $order = Order::factory()->newOrder()->create(['driver_id' => null]);
        $before = $this->orderRow($order);
        $uri = "/api/orders/{$order->id}/accept";

        foreach (['{invalid json', '[1, 2, 3]', '"text"', 'null', 'true'] as $body) {
            $this->actingAs($driver)
                ->call('POST', $uri, [], [], [], [
                    'HTTP_ACCEPT' => 'application/json',
                    'CONTENT_TYPE' => 'application/json',
                ], $body)
                ->assertStatus(422)
                ->assertHeader('Content-Type', 'application/json')
                ->assertJsonValidationErrors('payload');
        }

        $this->actingAs($driver)
            ->call('POST', $uri, [], [], [], [
                'CONTENT_TYPE' => 'application/json',
            ], '{invalid json')
            ->assertStatus(422)
            ->assertJsonValidationErrors('payload');

        $this->assertSame($before, $this->orderRow($order));

        $this->actingAs($driver)
            ->postEmptyJson($uri)
            ->assertOk()
            ->assertJsonPath('status', 'accepted');
    }

    public function test_json_arrays_are_rejected_but_json_objects_can_accept_order(): void
    {
        $driver = User::factory()->driver()->withVehicleProfile()->create(['is_online' => true]);
        $order = Order::factory()->newOrder()->create(['driver_id' => null]);
        $before = $this->orderRow($order);
        $uri = "/api/orders/{$order->id}/accept";

        $this->actingAs($driver)
            ->postJson($uri, [])
            ->assertStatus(422)
            ->assertJsonValidationErrors('payload');

        $this->actingAs($driver)
            ->call('POST', $uri, [], [], [], [
                'HTTP_ACCEPT' => 'application/json',
                'CONTENT_TYPE' => 'application/json',
            ], '[]')
            ->assertStatus(422)
            ->assertJsonValidationErrors('payload');

        $this->assertSame($before, $this->orderRow($order));

        $this->actingAs($driver)
            ->postJson($uri, ['driver_id' => 999])
            ->assertOk()
            ->assertJsonPath('status', 'accepted')
            ->assertJsonPath('driver.id', $driver->id);

        $this->assertSame($driver->id, $order->fresh()->driver_id);
    }
}
