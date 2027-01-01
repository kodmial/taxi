<?php

namespace Tests\Feature\Driver;

use App\Enums\OrderStatus;
use App\Models\Order;
use App\Models\User;
use App\Models\UserLocation;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ActiveOrderPageTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
    }

    public function test_guests_and_clients_cannot_access_the_active_order_page(): void
    {
        $this->get('/driver/orders/active')
            ->assertStatus(302)
            ->assertRedirect('/login');

        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $otherClient = User::factory()->client()->create();

        Order::factory()
            ->accepted()
            ->for($otherClient, 'client')
            ->for($driver, 'driver')
            ->create();

        $this->actingAs($client)
            ->get('/driver/orders/active')
            ->assertForbidden();
    }

    public function test_drivers_without_an_assigned_active_order_are_redirected_home(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $otherDriver = User::factory()->driver()->create(['is_online' => true]);
        $client = User::factory()->client()->create();

        $this->actingAs($driver)
            ->get('/driver/orders/active')
            ->assertStatus(302)
            ->assertRedirect('/driver');

        Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($otherDriver, 'driver')
            ->create();

        foreach (['completed', 'cancelled'] as $state) {
            $terminalClient = User::factory()->client()->create();

            Order::factory()
                ->{$state}()
                ->for($terminalClient, 'client')
                ->for($driver, 'driver')
                ->create();
        }

        $this->actingAs($driver)
            ->get('/driver/orders/active')
            ->assertStatus(302)
            ->assertRedirect('/driver');
    }

    public function test_assigned_driver_sees_addresses_status_client_marker_and_live_map_hooks(): void
    {
        config()->set('services.yandex_maps.key', 'active-order-map-key');

        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);

        UserLocation::factory()->create([
            'user_id' => $client->id,
            'latitude' => 55.7300,
            'longitude' => 37.6000,
        ]);

        $order = Order::factory()
            ->inProgress()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create([
                'pickup_address' => 'Pickup Street, 1',
                'destination_address' => 'Destination Avenue, 2',
            ]);

        $response = $this->actingAs($driver)->get('/driver/orders/active');

        $response->assertOk()
            ->assertSee('data-driver-active-order-page', false)
            ->assertSee('data-driver-home-url="/driver"', false)
            ->assertSee('data-order-endpoint="/api/orders/active"', false)
            ->assertSee('data-order-poll', false)
            ->assertSee('data-order-poll-state="idle"', false)
            ->assertSee('data-order-panel', false)
            ->assertSee('data-order-state="active"', false)
            ->assertSee('data-order-id="'.$order->id.'"', false)
            ->assertSee('data-order-status="in_progress"', false)
            ->assertSee('in_progress')
            ->assertSee('data-order-pickup-address', false)
            ->assertSee('Pickup Street, 1')
            ->assertSee('data-order-destination-address', false)
            ->assertSee('Destination Avenue, 2')
            ->assertSee('data-order-error', false)
            ->assertSee('data-order-map', false)
            ->assertSee('data-taxi-map', false)
            ->assertSee('data-map-key="active-order-map-key"', false)
            ->assertSee('order-client', false)
            ->assertSee('55.73', false)
            ->assertSee('data-location-track', false)
            ->assertSee('data-location-error', false)
            ->assertDontSee('Active order details will appear here.')
            ->assertDontSee('data-driver-online-form', false)
            ->assertDontSee('Accept order');
    }

    public function test_all_assigned_active_statuses_are_rendered_on_the_page(): void
    {
        $statuses = [
            'newOrder' => 'new',
            'accepted' => 'accepted',
            'arrived' => 'arrived',
            'inProgress' => 'in_progress',
        ];

        $russian = [
            'new' => 'Новый',
            'accepted' => 'Принят',
            'arrived' => 'Водитель прибыл',
            'in_progress' => 'Поездка идёт',
        ];

        foreach ($statuses as $state => $expected) {
            $client = User::factory()->client()->create();
            $driver = User::factory()->driver()->create(['is_online' => true]);

            Order::factory()
                ->{$state}()
                ->for($client, 'client')
                ->for($driver, 'driver')
                ->create();

            $this->actingAs($driver)
                ->get('/driver/orders/active')
                ->assertOk()
                ->assertSee('data-order-status="'.$expected.'"', false)
                ->assertSee($russian[$expected]);
        }
    }

    public function test_active_order_page_shows_cancel_form_for_every_active_status(): void
    {
        $states = ['newOrder', 'accepted', 'arrived', 'inProgress'];

        foreach ($states as $state) {
            $client = User::factory()->client()->create();
            $driver = User::factory()->driver()->create(['is_online' => true]);

            $order = Order::factory()
                ->{$state}()
                ->for($client, 'client')
                ->for($driver, 'driver')
                ->create();

            $response = $this->actingAs($driver)->get('/driver/orders/active');

            $response->assertOk()
                ->assertSee('data-order-cancel-form', false)
                ->assertSee('action="'.route('driver.orders.cancel', $order).'"', false)
                ->assertSee('data-order-cancel-button', false)
                ->assertSee('data-order-cancel-error', false)
                ->assertSee('data-confirm="Cancel this order?"', false)
                ->assertSee('data-home-url="/driver"', false)
                ->assertSee('name="_token"', false)
                ->assertSee('data-variant="danger"', false)
                ->assertSee('Cancel order')
                ->assertSee('min-h-11', false)
                ->assertSee('w-full', false);

            $html = (string) $response->getContent();
            $this->assertMatchesRegularExpression(
                '/<form[^>]*action="'.preg_quote(route('driver.orders.cancel', $order), '/').'"[^>]*>/s',
                $html,
            );
            $this->assertStringContainsString('method="POST"', $html);
        }
    }

    public function test_driver_cancels_active_order_returns_home_and_sees_available_orders_again(): void
    {
        $this->app['env'] = 'local';

        $client = User::factory()->client()->create();
        $otherClient = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create();
        $availableOrder = Order::factory()
            ->newOrder()
            ->for($otherClient, 'client')
            ->create(['driver_id' => null]);

        $token = 'cancel-01-token';

        $this->actingAs($driver)
            ->withSession(['_token' => $token])
            ->get('/driver/orders/active')
            ->assertOk()
            ->assertSee('data-order-cancel-form', false)
            ->assertSee('action="'.route('driver.orders.cancel', $order).'"', false)
            ->assertSee('data-confirm="Cancel this order?"', false);

        $this->actingAs($driver)
            ->withSession(['_token' => $token])
            ->call(
                'POST',
                "/driver/orders/{$order->id}/cancel",
                [],
                [],
                [],
                $this->transformHeadersToServerVars([
                    'Accept' => 'application/json',
                    'Content-Type' => 'application/json',
                    'X-CSRF-TOKEN' => $token,
                ]),
                '{}',
            )
            ->assertOk()
            ->assertHeader('Content-Type', 'application/json')
            ->assertExactJson([
                'status' => 'cancelled',
                'redirect' => '/driver',
            ]);

        $this->assertSame(OrderStatus::Cancelled, $order->fresh()->status);
        $this->assertSame(0, Order::query()->activeForDriver($driver->id)->count());

        $this->actingAs($driver)
            ->get('/driver/orders/active')
            ->assertStatus(302)
            ->assertRedirect('/driver');

        $this->actingAs($driver)
            ->get('/driver')
            ->assertOk()
            ->assertSee('data-available-orders', false)
            ->assertSee('data-driver-online-state="online"', false)
            ->assertDontSee('data-order-cancel-form', false);

        $availableIds = collect(
            $this->actingAs($driver)->getJson('/api/orders/available')->json(),
        )->pluck('id')->all();

        $this->assertContains($availableOrder->id, $availableIds);
    }

    public function test_active_order_page_uses_mobile_safe_layout(): void
    {
        config()->set('services.yandex_maps.key', 'active-order-map-key');

        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);

        Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create();

        $this->actingAs($driver)
            ->get('/driver/orders/active')
            ->assertOk()
            ->assertSee('name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"', false)
            ->assertSee('overflow-x-hidden', false)
            ->assertSee('safe-x', false)
            ->assertSee('safe-top', false)
            ->assertSee('pb-safe', false)
            ->assertSee('min-w-0 max-w-full space-y-4', false)
            ->assertSee('data-order-cancel-form', false)
            ->assertSee('w-full', false);
    }

    public function test_driver_location_updates_while_on_active_order_are_visible_to_client_polling(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);

        $order = Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create();

        $this->actingAs($driver)
            ->putJson('/api/location', [
                'latitude' => 55.7600,
                'longitude' => 37.6200,
            ])
            ->assertOk();

        $this->actingAs($client)
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertJsonPath('order.id', $order->id)
            ->assertJsonPath('order.driver_location.latitude', 55.76)
            ->assertJsonPath('order.driver_location.longitude', 37.62);

        $this->actingAs($driver)
            ->putJson('/api/location', [
                'latitude' => 55.7650,
                'longitude' => 37.6250,
            ])
            ->assertOk();

        $this->actingAs($client)
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertJsonPath('order.driver_location.latitude', 55.765)
            ->assertJsonPath('order.driver_location.longitude', 37.625);
    }
}
