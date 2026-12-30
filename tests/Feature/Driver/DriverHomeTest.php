<?php

namespace Tests\Feature\Driver;

use App\Models\Order;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class DriverHomeTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
    }

    /**
     * Send an empty JSON object body, which is the valid no-payload contract.
     */
    private function postEmptyJson(string $uri): TestResponse
    {
        return $this->call('POST', $uri, [], [], [], $this->transformHeadersToServerVars([
            'Accept' => 'application/json',
            'Content-Type' => 'application/json',
        ]), '{}');
    }

    /**
     * Extract the opening tag for a driver online form.
     */
    private function onlineFormTag(TestResponse $response, string $state): string
    {
        $html = $response->getContent();

        $this->assertMatchesRegularExpression(
            '/<form[^>]*data-driver-online-form="'.preg_quote($state, '/').'"[^>]*>/s',
            $html,
        );

        preg_match(
            '/<form[^>]*data-driver-online-form="'.preg_quote($state, '/').'"[^>]*>/s',
            $html,
            $matches,
        );

        return $matches[0];
    }

    public function test_guests_are_redirected_to_login_and_clients_are_forbidden(): void
    {
        foreach (['/driver', '/driver/orders/active'] as $url) {
            $this->get($url)
                ->assertStatus(302)
                ->assertRedirect('/login');
        }

        $client = User::factory()->client()->create();

        $this->actingAs($client)
            ->get('/driver')
            ->assertForbidden();

        $this->actingAs($client)
            ->get('/driver/orders/active')
            ->assertForbidden();
    }

    public function test_driver_without_active_order_sees_map_geolocation_online_state_and_profile_link(): void
    {
        config()->set('services.yandex_maps.key', 'driver-map-key');

        foreach ([false, true] as $isOnline) {
            $driver = User::factory()->driver()->create(['is_online' => $isOnline]);

            $response = $this->actingAs($driver)->get('/driver');

            $response->assertOk()
                ->assertSee('data-driver-home', false)
                ->assertSee('data-active-order-url="'.route('driver.orders.active').'"', false)
                ->assertSee('data-available-orders-url="'.route('orders.available').'"', false)
                ->assertSee('data-available-orders', false)
                ->assertSee('data-available-orders-panel', false)
                ->assertSee('data-available-orders-state="'.($isOnline ? 'idle' : 'offline').'"', false)
                ->assertSee('data-available-orders-indicator', false)
                ->assertSee('data-available-orders-error', false)
                ->assertSee('data-available-orders-accept-error', false)
                ->assertSee('name="csrf-token"', false)
                ->assertSee('data-available-orders-empty', false)
                ->assertSee('data-available-orders-list', false)
                ->assertSee('Available orders')
                ->assertSee('data-available-orders-map', false)
                ->assertSee('data-location-track', false)
                ->assertSee('data-location-error', false)
                ->assertSee('data-network-error="Connection lost. Retrying shortly."', false)
                ->assertSee('data-load-error="Unable to update available orders. Retrying shortly."', false)
                ->assertSee('data-forbidden-error="You do not have access to available orders."', false)
                ->assertSee('data-taxi-map', false)
                ->assertSee('data-map-key="driver-map-key"', false)
                ->assertSee('aria-label="Driver map"', false)
                ->assertSee('data-driver-online-panel', false)
                ->assertSee('data-driver-online-error', false)
                ->assertSee('data-driver-online-state="'.($isOnline ? 'online' : 'offline').'"', false)
                ->assertSee('data-driver-online-form="online"', false)
                ->assertSee('data-driver-online-form="offline"', false)
                ->assertSee('data-error-409="Driver cannot change online status while an order is active."', false)
                ->assertSee('href="'.route('driver.profile.show').'"', false)
                ->assertSee('data-driver-profile-link', false)
                ->assertSee('Vehicle profile');

            $onlineForm = $this->onlineFormTag($response, 'online');
            $offlineForm = $this->onlineFormTag($response, 'offline');

            if ($isOnline) {
                $this->assertMatchesRegularExpression('/\shidden(?=[\s>])/', $onlineForm);
                $this->assertDoesNotMatchRegularExpression('/\shidden(?=[\s>])/', $offlineForm);
            } else {
                $this->assertDoesNotMatchRegularExpression('/\shidden(?=[\s>])/', $onlineForm);
                $this->assertMatchesRegularExpression('/\shidden(?=[\s>])/', $offlineForm);
            }
        }
    }

    public function test_online_toggle_persists_across_requests_and_reloads(): void
    {
        $driver = User::factory()->driver()->withVehicleProfile()->create(['is_online' => false]);

        $this->actingAs($driver)
            ->get('/driver')
            ->assertOk()
            ->assertSee('data-driver-online-state="offline"', false);

        $this->actingAs($driver)
            ->postEmptyJson('/driver/online')
            ->assertOk()
            ->assertExactJson(['is_online' => true]);

        $this->assertTrue($driver->fresh()->is_online);

        $reloadedOnline = $this->actingAs($driver)->get('/driver');

        $reloadedOnline->assertOk()
            ->assertSee('data-driver-online-state="online"', false)
            ->assertSee('Go offline');

        $this->assertMatchesRegularExpression('/\shidden(?=[\s>])/', $this->onlineFormTag($reloadedOnline, 'online'));
        $this->assertDoesNotMatchRegularExpression('/\shidden(?=[\s>])/', $this->onlineFormTag($reloadedOnline, 'offline'));

        $this->actingAs($driver)
            ->postEmptyJson('/driver/offline')
            ->assertOk()
            ->assertExactJson(['is_online' => false]);

        $this->assertFalse($driver->fresh()->is_online);

        $reloadedOffline = $this->actingAs($driver)->get('/driver');

        $reloadedOffline->assertOk()
            ->assertSee('data-driver-online-state="offline"', false)
            ->assertSee('Go online');

        $this->assertDoesNotMatchRegularExpression('/\shidden(?=[\s>])/', $this->onlineFormTag($reloadedOffline, 'online'));
        $this->assertMatchesRegularExpression('/\shidden(?=[\s>])/', $this->onlineFormTag($reloadedOffline, 'offline'));
    }

    public function test_driver_with_active_assigned_order_is_redirected_to_active_order_page(): void
    {
        foreach (['newOrder', 'accepted', 'arrived', 'inProgress'] as $state) {
            $client = User::factory()->client()->create();
            $driver = User::factory()->driver()->create(['is_online' => true]);

            Order::factory()
                ->{$state}()
                ->for($client, 'client')
                ->for($driver, 'driver')
                ->create();

            $this->actingAs($driver)
                ->get('/driver')
                ->assertStatus(302)
                ->assertRedirect('/driver/orders/active');

            $this->actingAs($driver)
                ->get('/driver/orders')
                ->assertStatus(302)
                ->assertRedirect('/driver/orders/active');
        }
    }

    public function test_unassigned_other_driver_and_terminal_orders_do_not_redirect_the_driver_home(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $otherDriver = User::factory()->driver()->create(['is_online' => true]);
        $client = User::factory()->client()->create();

        $unassignedClient = User::factory()->client()->create();
        Order::factory()->newOrder()->for($unassignedClient, 'client')->create(['driver_id' => null]);
        Order::factory()->accepted()->for($client, 'client')->for($otherDriver, 'driver')->create();

        $this->actingAs($driver)
            ->get('/driver')
            ->assertOk()
            ->assertSee('data-driver-home', false);

        foreach (['completed', 'cancelled'] as $state) {
            $terminalClient = User::factory()->client()->create();

            Order::factory()
                ->{$state}()
                ->for($terminalClient, 'client')
                ->for($driver, 'driver')
                ->create();

            $this->actingAs($driver)
                ->get('/driver')
                ->assertOk()
                ->assertSee('data-driver-home', false);
        }
    }

    public function test_driver_without_active_order_is_redirected_home_from_active_order_page(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => true]);

        $this->actingAs($driver)
            ->get('/driver/orders/active')
            ->assertStatus(302)
            ->assertRedirect('/driver');
    }

    public function test_active_order_page_is_available_to_assigned_driver_and_hides_line_and_accept_actions(): void
    {
        config()->set('services.yandex_maps.key', 'driver-map-key');
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);

        Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create([
                'pickup_address' => 'Pickup Street, 1',
                'destination_address' => 'Destination Avenue, 2',
            ]);

        $response = $this->actingAs($driver)->get('/driver/orders/active');

        $response->assertOk()
            ->assertSee('data-driver-active-order-page', false)
            ->assertSee('data-order-poll', false)
            ->assertSee('data-order-map', false)
            ->assertSee('data-location-track', false)
            ->assertSee('href="'.route('driver.profile.show').'"', false)
            ->assertSee('data-driver-profile-link', false)
            ->assertSee('Vehicle profile')
            ->assertSee('Active order')
            ->assertSee('Pickup Street, 1')
            ->assertSee('Destination Avenue, 2')
            ->assertDontSee('Active order details will appear here.')
            ->assertDontSee('data-driver-online-form', false)
            ->assertDontSee('action="'.route('driver.online').'"', false)
            ->assertDontSee('action="'.route('driver.offline').'"', false)
            ->assertDontSee('Go online')
            ->assertDontSee('Go offline')
            ->assertDontSee('Accept order')
            ->assertDontSee('data-order-accept-form', false)
            ->assertDontSee('data-available-orders-accept-error', false);
    }

    public function test_active_order_blocks_online_changes_and_following_redirect_shows_active_order(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);

        Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create([
                'pickup_address' => 'Pickup Street, 1',
                'destination_address' => 'Destination Avenue, 2',
            ]);

        $this->actingAs($driver)
            ->followingRedirects()
            ->get('/driver')
            ->assertOk()
            ->assertSee('data-driver-active-order-page', false)
            ->assertSee('Pickup Street, 1')
            ->assertSee('Destination Avenue, 2')
            ->assertDontSee('Active order details will appear here.')
            ->assertDontSee('data-driver-online-form', false);

        $this->actingAs($driver)
            ->postEmptyJson('/driver/offline')
            ->assertStatus(409)
            ->assertJson([
                'message' => 'Driver cannot change online status while an order is active.',
            ]);

        $this->assertTrue($driver->fresh()->is_online);
    }

    public function test_driver_can_open_profile_form_from_the_driver_home_flow(): void
    {
        $driver = User::factory()->driver()->create();

        $this->actingAs($driver)
            ->get('/driver')
            ->assertOk()
            ->assertSee('data-driver-profile-link', false)
            ->assertSee('href="'.route('driver.profile.show').'"', false);

        $this->actingAs($driver)
            ->get('/driver/profile')
            ->assertOk()
            ->assertSee('data-driver-profile-form', false)
            ->assertSee('name="car_model"', false)
            ->assertSee('name="car_color"', false)
            ->assertSee('name="car_number"', false);
    }

    public function test_driver_home_uses_mobile_safe_layout_without_horizontal_overflow(): void
    {
        config()->set('services.yandex_maps.key', 'driver-map-key');
        $driver = User::factory()->driver()->create();

        $response = $this->actingAs($driver)->get('/driver');

        $response->assertOk()
            ->assertSee('name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"', false)
            ->assertSee('overflow-x-hidden', false)
            ->assertSee('safe-x', false)
            ->assertSee('safe-top', false)
            ->assertSee('pb-safe', false)
            ->assertSee('min-w-0 max-w-full space-y-4', false)
            ->assertSee('data-driver-map', false)
            ->assertSee('w-full', false);

        $css = file_get_contents(resource_path('css/app.css'));

        $this->assertStringContainsString('overflow-x: hidden', $css);
        $this->assertStringContainsString('max-width: 100%', $css);
        $this->assertStringContainsString('min-width: 320px', $css);
        $this->assertStringContainsString('touch-target', $css);
    }
}
