<?php

namespace Tests\Feature;

use App\Enums\OrderStatus;
use App\Models\Order;
use App\Models\User;
use App\Models\UserLocation;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class AuthenticatedRateLimitingTest extends TestCase
{
    use RefreshDatabase;

    /**
     * Maximum number of authenticated mutation requests allowed per user per minute.
     */
    private const MUTATION_LIMIT = 30;

    /**
     * Maximum number of order polling requests allowed per user per minute.
     */
    private const POLLING_LIMIT = 120;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
    }

    /**
     * @return array<string, mixed>
     */
    private function locationPayload(array $overrides = []): array
    {
        return array_merge([
            'latitude' => 55.7558,
            'longitude' => 37.6173,
        ], $overrides);
    }

    /**
     * @return array<string, mixed>
     */
    private function orderPayload(array $overrides = []): array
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

    /**
     * @return array<string, mixed>
     */
    private function profilePayload(array $overrides = []): array
    {
        return array_merge([
            'car_model' => 'Toyota Camry',
            'car_color' => 'White',
            'car_number' => 'A123BC',
        ], $overrides);
    }

    private function postEmptyJson(string $uri): TestResponse
    {
        return $this->call('POST', $uri, [], [], [], $this->transformHeadersToServerVars([
            'Accept' => 'application/json',
            'Content-Type' => 'application/json',
        ]), '{}');
    }

    private function assertTooManyRequests(TestResponse $response, int $max): void
    {
        $response->assertStatus(429)
            ->assertHeader('Retry-After');

        $retryAfter = (int) $response->headers->get('Retry-After');
        $this->assertGreaterThan(0, $retryAfter);

        $this->assertSame((string) $max, $response->headers->get('X-RateLimit-Limit'));
    }

    public function test_authenticated_mutations_allow_thirty_requests_per_user_then_return_429(): void
    {
        $user = User::factory()->client()->create();
        $this->actingAs($user);

        for ($i = 0; $i < self::MUTATION_LIMIT; $i++) {
            $this->putJson('/api/location', $this->locationPayload())->assertOk();
        }

        $response = $this->putJson('/api/location', $this->locationPayload([
            'latitude' => 99.0,
            'longitude' => 99.0,
        ]));

        $this->assertTooManyRequests($response, self::MUTATION_LIMIT);
        $response->assertHeader('Content-Type', 'application/json');
        $response->assertJson(['message' => 'Too many requests. Please try again later.']);

        // The blocked request must not change the stored location.
        $location = UserLocation::query()->where('user_id', $user->id)->first();
        $this->assertNotNull($location);
        $this->assertSame(55.7558, (float) $location->latitude);
    }

    public function test_client_order_cancel_is_not_executed_after_the_mutation_limit_is_exhausted(): void
    {
        $client = User::factory()->client()->create();
        $order = Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->create(['driver_id' => null]);

        $this->actingAs($client);

        // Exhaust the shared mutation quota with location updates.
        for ($i = 0; $i < self::MUTATION_LIMIT; $i++) {
            $this->putJson('/api/location', $this->locationPayload())->assertOk();
        }

        $response = $this->postJson("/client/orders/{$order->id}/cancel");
        $this->assertTooManyRequests($response, self::MUTATION_LIMIT);

        // The cancel action did not run.
        $this->assertSame(OrderStatus::Accepted, $order->fresh()->status);
    }

    public function test_mutation_limit_is_not_affected_by_the_polling_limit(): void
    {
        $user = User::factory()->client()->create();
        $this->actingAs($user);

        // Exhaust the polling quota with polling requests.
        for ($i = 0; $i < self::POLLING_LIMIT; $i++) {
            $this->getJson('/api/orders/active')->assertOk();
        }

        // Mutations are still allowed.
        $this->putJson('/api/location', $this->locationPayload())->assertOk();
    }

    public function test_mutation_limit_is_isolated_per_user(): void
    {
        $first = User::factory()->client()->create();
        $second = User::factory()->client()->create();

        $this->actingAs($first);
        for ($i = 0; $i < self::MUTATION_LIMIT; $i++) {
            $this->putJson('/api/location', $this->locationPayload())->assertOk();
        }
        $this->putJson('/api/location', $this->locationPayload())->assertStatus(429);

        // A different user is not affected by the first user's limit.
        $this->actingAs($second);
        $this->putJson('/api/location', $this->locationPayload())->assertOk();
    }

    public function test_polling_limit_is_isolated_per_user(): void
    {
        $first = User::factory()->client()->create();
        $second = User::factory()->client()->create();

        $this->actingAs($first);
        for ($i = 0; $i < self::POLLING_LIMIT; $i++) {
            $this->getJson('/api/orders/active')->assertOk();
        }
        $this->getJson('/api/orders/active')->assertStatus(429);

        // A different user is not affected by the first user's polling limit.
        $this->actingAs($second);
        $this->getJson('/api/orders/active')->assertOk();
    }

    public function test_order_creation_is_not_executed_after_the_mutation_limit_is_exhausted(): void
    {
        $client = User::factory()->client()->create();
        $this->actingAs($client);

        // The first mutation request creates the only allowed order.
        $this->postJson('/api/orders', $this->orderPayload())->assertCreated();

        // Fill the remaining mutation quota with location updates.
        for ($i = 0; $i < self::MUTATION_LIMIT - 1; $i++) {
            $this->putJson('/api/location', $this->locationPayload())->assertOk();
        }

        $response = $this->postJson('/api/orders', $this->orderPayload());
        $this->assertTooManyRequests($response, self::MUTATION_LIMIT);

        // The second order was not created.
        $this->assertSame(1, Order::query()->count());
    }

    public function test_order_acceptance_is_not_executed_after_the_mutation_limit_is_exhausted(): void
    {
        $driver = User::factory()->driver()->withVehicleProfile()->create(['is_online' => true]);
        $firstClient = User::factory()->client()->create();
        $secondClient = User::factory()->client()->create();

        $firstOrder = Order::factory()
            ->newOrder()
            ->for($firstClient, 'client')
            ->create(['driver_id' => null]);
        $secondOrder = Order::factory()
            ->newOrder()
            ->for($secondClient, 'client')
            ->create(['driver_id' => null]);

        // The driver accepts the first order (one of the 30 allowed mutations).
        $this->actingAs($driver)
            ->postEmptyJson("/api/orders/{$firstOrder->id}/accept")
            ->assertOk();

        // Fill the remaining mutation quota of the driver with location updates.
        for ($i = 0; $i < self::MUTATION_LIMIT - 1; $i++) {
            $this->actingAs($driver)
                ->putJson('/api/location', $this->locationPayload())
                ->assertOk();
        }

        $response = $this->actingAs($driver)
            ->postEmptyJson("/api/orders/{$secondOrder->id}/accept");
        $this->assertTooManyRequests($response, self::MUTATION_LIMIT);

        // The second order was not accepted.
        $this->assertSame('new', $secondOrder->fresh()->status->value);
    }

    public function test_driver_profile_update_is_not_executed_after_the_mutation_limit_is_exhausted(): void
    {
        $driver = User::factory()->driver()->create();
        $this->actingAs($driver);

        // The driver creates a profile (one of the 30 allowed mutations).
        $this->post('/driver/profile', $this->profilePayload())
            ->assertStatus(302)
            ->assertRedirect('/driver');

        // Fill the remaining mutation quota with location updates.
        for ($i = 0; $i < self::MUTATION_LIMIT - 1; $i++) {
            $this->putJson('/api/location', $this->locationPayload())->assertOk();
        }

        $response = $this->actingAs($driver)
            ->putJson('/driver/profile', $this->profilePayload([
                'car_model' => 'New Model',
            ]));
        $this->assertTooManyRequests($response, self::MUTATION_LIMIT);

        // The profile was not updated.
        $profile = $driver->fresh()->driverProfile;
        $this->assertNotNull($profile);
        $this->assertSame('Toyota Camry', $profile->car_model);
    }

    public function test_polling_get_active_orders_allow_120_requests_per_user_then_return_429(): void
    {
        $user = User::factory()->client()->create();
        $this->actingAs($user);

        for ($i = 0; $i < self::POLLING_LIMIT; $i++) {
            $this->getJson('/api/orders/active')->assertOk();
        }

        $response = $this->getJson('/api/orders/active');
        $this->assertTooManyRequests($response, self::POLLING_LIMIT);
        $response->assertHeader('Content-Type', 'application/json');
        $response->assertJson(['message' => 'Too many requests. Please try again later.']);
    }

    public function test_polling_get_available_orders_allow_120_requests_per_user_then_return_429(): void
    {
        $driver = User::factory()->driver()->create();
        $this->actingAs($driver);

        for ($i = 0; $i < self::POLLING_LIMIT; $i++) {
            $this->getJson('/api/orders/available')->assertOk();
        }

        $response = $this->getJson('/api/orders/available');
        $this->assertTooManyRequests($response, self::POLLING_LIMIT);
        $response->assertHeader('Content-Type', 'application/json');
        $response->assertJson(['message' => 'Too many requests. Please try again later.']);
    }

    public function test_guests_are_not_limited_by_the_authenticated_mutation_limit(): void
    {
        // The throttled routes require authentication, so guests are rejected
        // by the auth middleware and never reach the rate limiter. Flood the
        // routes far beyond their limits to prove no 429 is produced.
        for ($i = 0; $i < self::MUTATION_LIMIT + 10; $i++) {
            $this->putJson('/api/location', $this->locationPayload())->assertUnauthorized();
        }
        for ($i = 0; $i < self::POLLING_LIMIT + 10; $i++) {
            $this->getJson('/api/orders/active')->assertUnauthorized();
        }
    }

    public function test_all_authenticated_mutation_routes_share_the_same_per_user_limit(): void
    {
        $driver = User::factory()->driver()->withVehicleProfile()->create(['is_online' => true]);
        $this->actingAs($driver);

        // Exhaust the shared mutation quota with location updates.
        for ($i = 0; $i < self::MUTATION_LIMIT; $i++) {
            $this->putJson('/api/location', $this->locationPayload())->assertOk();
        }

        // Every authenticated mutation route is now throttled for this user.
        $requests = [
            ['PUT', '/api/location'],
            ['POST', '/api/orders/1/accept'],
            ['POST', '/driver/orders/1/arrive'],
            ['POST', '/driver/orders/1/start'],
            ['POST', '/driver/orders/1/complete'],
            ['POST', '/driver/orders/1/cancel'],
            ['POST', '/driver/online'],
            ['POST', '/driver/offline'],
            ['POST', '/driver/profile'],
            ['PUT', '/driver/profile'],
            ['POST', '/logout'],
        ];

        foreach ($requests as [$method, $uri]) {
            $response = $this->call($method, $uri);
            $this->assertTooManyRequests($response, self::MUTATION_LIMIT);
        }
    }

    public function test_mutation_limit_does_not_affect_polling_limit(): void
    {
        $user = User::factory()->client()->create();
        $this->actingAs($user);

        for ($i = 0; $i < self::MUTATION_LIMIT; $i++) {
            $this->putJson('/api/location', $this->locationPayload())->assertOk();
        }

        // The mutation quota is exhausted, but polling still works.
        $this->getJson('/api/orders/active')->assertOk();
    }

    public function test_throttled_html_request_receives_html_response(): void
    {
        $driver = User::factory()->driver()->create();
        $this->actingAs($driver);

        // Exhaust the mutation quota with non-JSON (HTML form) requests.
        for ($i = 0; $i < self::MUTATION_LIMIT; $i++) {
            $this->post('/driver/profile', [])->assertStatus(422);
        }

        $response = $this->post('/driver/profile', []);
        $response->assertStatus(429);
        $this->assertGreaterThan(0, (int) $response->headers->get('Retry-After'));
        $this->assertStringContainsString('text/html', (string) $response->headers->get('Content-Type'));
        $this->assertStringContainsString('Too Many Requests', $response->getContent());
    }
}
