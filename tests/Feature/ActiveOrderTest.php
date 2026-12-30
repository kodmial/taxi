<?php

namespace Tests\Feature;

use App\Models\DriverProfile;
use App\Models\Order;
use App\Models\User;
use App\Models\UserLocation;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class ActiveOrderTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array<int, string>
     */
    private function orderKeys(): array
    {
        return [
            'id',
            'status',
            'pickup_address',
            'pickup_lat',
            'pickup_lng',
            'destination_address',
            'destination_lat',
            'destination_lng',
            'created_at',
            'updated_at',
            'driver',
            'vehicle',
            'driver_location',
            'client_location',
        ];
    }

    private function setOrderTimestamps(Order $order, string $createdAt, string $updatedAt): void
    {
        DB::table('orders')->where('id', $order->id)->update([
            'created_at' => $createdAt,
            'updated_at' => $updatedAt,
        ]);
    }

    private function createLocation(User $user, float $latitude, float $longitude, string $updatedAt): UserLocation
    {
        $location = UserLocation::factory()->create([
            'user_id' => $user->id,
            'latitude' => $latitude,
            'longitude' => $longitude,
        ]);

        DB::table('user_locations')->where('id', $location->id)->update([
            'updated_at' => $updatedAt,
        ]);

        return $location->refresh();
    }

    private function iso(string $value): string
    {
        return Carbon::parse($value)->toISOString();
    }

    public function test_guest_receives_401_json(): void
    {
        $this->getJson('/api/orders/active')
            ->assertUnauthorized()
            ->assertJson(['message' => 'Unauthenticated.']);

        $this->get('/api/orders/active')
            ->assertUnauthorized()
            ->assertJson(['message' => 'Unauthenticated.']);
    }

    public function test_client_receives_active_order_with_full_schema_and_driver_information(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['name' => 'Ivan Driver']);
        DriverProfile::factory()->create([
            'user_id' => $driver->id,
            'car_model' => 'Lada Vesta',
            'car_color' => 'White',
            'car_number' => 'A123BC',
        ]);

        $order = Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create([
                'pickup_address' => 'Pickup Street, 1',
                'pickup_lat' => 55.7558,
                'pickup_lng' => 37.6173,
                'destination_address' => 'Destination Avenue, 2',
                'destination_lat' => 55.8001,
                'destination_lng' => 37.7002,
            ]);
        $this->setOrderTimestamps($order, '2026-01-01 09:00:00', '2026-01-01 10:00:00');
        $this->createLocation($driver, 55.7600, 37.6200, '2026-01-01 10:05:00');
        $this->createLocation($client, 55.7500, 37.6100, '2026-01-01 10:02:00');

        $response = $this->actingAs($client)
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertJsonStructure(['order']);

        $payload = $response->json();
        $this->assertSame(['order'], array_keys($payload));
        $this->assertSame($this->orderKeys(), array_keys($payload['order']));

        $orderData = $payload['order'];

        $this->assertSame($order->id, $orderData['id']);
        $this->assertIsInt($orderData['id']);
        $this->assertSame('accepted', $orderData['status']);
        $this->assertSame('Pickup Street, 1', $orderData['pickup_address']);
        $this->assertEquals(55.7558, $orderData['pickup_lat']);
        $this->assertEquals(37.6173, $orderData['pickup_lng']);
        $this->assertSame('Destination Avenue, 2', $orderData['destination_address']);
        $this->assertEquals(55.8001, $orderData['destination_lat']);
        $this->assertEquals(37.7002, $orderData['destination_lng']);
        $this->assertSame($this->iso('2026-01-01 09:00:00'), $orderData['created_at']);
        $this->assertSame($this->iso('2026-01-01 10:05:00'), $orderData['updated_at']);
        $this->assertMatchesRegularExpression(
            '/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/',
            $orderData['updated_at']
        );

        $this->assertSame([
            'id' => $driver->id,
            'name' => 'Ivan Driver',
        ], $orderData['driver']);
        $this->assertArrayNotHasKey('phone', $orderData['driver']);

        $this->assertSame([
            'car_model' => 'Lada Vesta',
            'car_color' => 'White',
            'car_number' => 'A123BC',
        ], $orderData['vehicle']);
        $this->assertSame(['car_model', 'car_color', 'car_number'], array_keys($orderData['vehicle']));

        $this->assertSame(['latitude', 'longitude', 'updated_at'], array_keys($orderData['driver_location']));
        $this->assertEquals(55.7600, $orderData['driver_location']['latitude']);
        $this->assertEquals(37.6200, $orderData['driver_location']['longitude']);
        $this->assertSame($this->iso('2026-01-01 10:05:00'), $orderData['driver_location']['updated_at']);
        $this->assertNull($orderData['client_location']);
        $this->assertArrayHasKey('client_location', $orderData);
    }

    public function test_driver_receives_active_order_with_client_location_and_hides_driver_location(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['name' => 'Petr Driver']);
        DriverProfile::factory()->create([
            'user_id' => $driver->id,
            'car_model' => 'Toyota Camry',
            'car_color' => 'Black',
            'car_number' => 'B456DE',
        ]);

        $order = Order::factory()
            ->inProgress()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create();
        $this->setOrderTimestamps($order, '2026-01-01 09:00:00', '2026-01-01 10:00:00');
        $this->createLocation($client, 55.7300, 37.6000, '2026-01-01 10:06:00');
        $this->createLocation($driver, 55.7700, 37.6400, '2026-01-01 10:02:00');

        $response = $this->actingAs($driver)
            ->getJson('/api/orders/active')
            ->assertOk();

        $orderData = $response->json('order');
        $this->assertSame($this->orderKeys(), array_keys($orderData));
        $this->assertSame('in_progress', $orderData['status']);
        $this->assertSame($this->iso('2026-01-01 10:06:00'), $orderData['updated_at']);
        $this->assertSame([
            'id' => $driver->id,
            'name' => 'Petr Driver',
        ], $orderData['driver']);
        $this->assertSame([
            'car_model' => 'Toyota Camry',
            'car_color' => 'Black',
            'car_number' => 'B456DE',
        ], $orderData['vehicle']);
        $this->assertNull($orderData['driver_location']);
        $this->assertArrayHasKey('driver_location', $orderData);
        $this->assertSame(['latitude', 'longitude', 'updated_at'], array_keys($orderData['client_location']));
        $this->assertEquals(55.7300, $orderData['client_location']['latitude']);
        $this->assertEquals(37.6000, $orderData['client_location']['longitude']);
        $this->assertSame($this->iso('2026-01-01 10:06:00'), $orderData['client_location']['updated_at']);
    }

    public function test_missing_driver_vehicle_and_locations_are_returned_as_null_with_all_keys(): void
    {
        $client = User::factory()->client()->create();
        $order = Order::factory()
            ->newOrder()
            ->for($client, 'client')
            ->create(['driver_id' => null]);
        $this->setOrderTimestamps($order, '2026-01-01 09:00:00', '2026-01-01 10:00:00');

        $response = $this->actingAs($client)
            ->getJson('/api/orders/active')
            ->assertOk();

        $orderData = $response->json('order');

        $this->assertSame($this->orderKeys(), array_keys($orderData));
        $this->assertNull($orderData['driver']);
        $this->assertNull($orderData['vehicle']);
        $this->assertNull($orderData['driver_location']);
        $this->assertNull($orderData['client_location']);
        $this->assertSame($this->iso('2026-01-01 10:00:00'), $orderData['updated_at']);
    }

    public function test_driver_without_profile_or_locations_gets_null_vehicle_and_client_location(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $order = Order::factory()
            ->arrived()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create();
        $this->setOrderTimestamps($order, '2026-01-01 09:00:00', '2026-01-01 10:00:00');

        $response = $this->actingAs($driver)
            ->getJson('/api/orders/active')
            ->assertOk();

        $orderData = $response->json('order');

        $this->assertSame($this->orderKeys(), array_keys($orderData));
        $this->assertSame($this->iso('2026-01-01 10:00:00'), $orderData['updated_at']);
        $this->assertNotNull($orderData['driver']);
        $this->assertNull($orderData['vehicle']);
        $this->assertNull($orderData['driver_location']);
        $this->assertNull($orderData['client_location']);
    }

    public function test_updated_at_can_be_the_order_timestamp_when_locations_are_older(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $order = Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create();
        $this->setOrderTimestamps($order, '2026-01-01 09:00:00', '2026-01-01 10:10:00');
        $this->createLocation($driver, 55.7600, 37.6200, '2026-01-01 10:00:00');
        $this->createLocation($client, 55.7500, 37.6100, '2026-01-01 10:05:00');

        $this->actingAs($client)
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertJsonPath('order.updated_at', $this->iso('2026-01-01 10:10:00'));
    }

    public function test_updated_at_uses_fresher_driver_location_for_client(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $order = Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create();
        $this->setOrderTimestamps($order, '2026-01-01 09:00:00', '2026-01-01 10:00:00');
        $this->createLocation($driver, 55.7600, 37.6200, '2026-01-01 10:20:00');

        $this->actingAs($client)
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertJsonPath('order.updated_at', $this->iso('2026-01-01 10:20:00'));
    }

    public function test_updated_at_uses_fresher_client_location_for_driver(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $order = Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create();
        $this->setOrderTimestamps($order, '2026-01-01 09:00:00', '2026-01-01 10:00:00');
        $this->createLocation($client, 55.7500, 37.6100, '2026-01-01 10:30:00');

        $this->actingAs($driver)
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertJsonPath('order.updated_at', $this->iso('2026-01-01 10:30:00'));
    }

    public function test_updated_at_includes_hidden_driver_location_for_driver(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $order = Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create();
        $this->setOrderTimestamps($order, '2026-01-01 09:00:00', '2026-01-01 10:00:00');
        $this->createLocation($driver, 55.7600, 37.6200, '2026-01-01 10:40:00');

        $response = $this->actingAs($driver)
            ->getJson('/api/orders/active')
            ->assertOk();

        $response->assertJsonPath('order.updated_at', $this->iso('2026-01-01 10:40:00'));
        $response->assertJsonPath('order.driver_location', null);
    }

    public function test_updated_at_includes_hidden_client_location_for_client(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $order = Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create();
        $this->setOrderTimestamps($order, '2026-01-01 09:00:00', '2026-01-01 10:00:00');
        $this->createLocation($client, 55.7500, 37.6100, '2026-01-01 10:50:00');

        $response = $this->actingAs($client)
            ->getJson('/api/orders/active')
            ->assertOk();

        $response->assertJsonPath('order.updated_at', $this->iso('2026-01-01 10:50:00'));
        $response->assertJsonPath('order.client_location', null);
    }

    public function test_all_active_statuses_are_returned_without_terminal_orders(): void
    {
        $states = [
            'newOrder' => 'new',
            'accepted' => 'accepted',
            'arrived' => 'arrived',
            'inProgress' => 'in_progress',
        ];

        foreach ($states as $state => $expected) {
            $client = User::factory()->client()->create();
            $driver = User::factory()->driver()->create();
            $order = Order::factory()
                ->{$state}()
                ->for($client, 'client')
                ->for($driver, 'driver')
                ->create();

            $this->actingAs($client)
                ->getJson('/api/orders/active')
                ->assertOk()
                ->assertJsonPath('order.id', $order->id)
                ->assertJsonPath('order.status', $expected);

            $this->actingAs($driver)
                ->getJson('/api/orders/active')
                ->assertOk()
                ->assertJsonPath('order.id', $order->id)
                ->assertJsonPath('order.status', $expected);
        }
    }

    public function test_terminal_or_missing_orders_return_200_with_null_order(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();

        foreach (['completed', 'cancelled'] as $state) {
            Order::factory()
                ->{$state}()
                ->for($client, 'client')
                ->for($driver, 'driver')
                ->create();
        }

        $this->actingAs($client)
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertExactJson(['order' => null]);

        $this->actingAs($driver)
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertExactJson(['order' => null]);

        $this->actingAs(User::factory()->client()->create())
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertExactJson(['order' => null]);

        $this->actingAs(User::factory()->driver()->create())
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertExactJson(['order' => null]);
    }

    public function test_users_only_see_their_own_active_order(): void
    {
        $client = User::factory()->client()->create();
        $otherClient = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $otherDriver = User::factory()->driver()->create();
        $otherOrder = Order::factory()
            ->accepted()
            ->for($otherClient, 'client')
            ->for($otherDriver, 'driver')
            ->create();

        $this->actingAs($client)
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertExactJson(['order' => null]);

        $this->actingAs($driver)
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertExactJson(['order' => null]);

        $this->actingAs($otherClient)
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertJsonPath('order.id', $otherOrder->id);

        $this->actingAs($otherDriver)
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertJsonPath('order.id', $otherOrder->id);
    }
}
