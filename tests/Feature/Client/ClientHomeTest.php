<?php

namespace Tests\Feature\Client;

use App\Models\Order;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ClientHomeTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
    }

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

    public function test_guest_is_redirected_to_login_from_client_pages(): void
    {
        foreach (['/client', '/client/orders/active'] as $url) {
            $this->get($url)
                ->assertStatus(302)
                ->assertRedirect('/login');
        }
    }

    public function test_driver_is_forbidden_from_client_pages(): void
    {
        $driver = User::factory()->driver()->create();

        foreach (['/client', '/client/dashboard', '/client/orders/active'] as $url) {
            $this->actingAs($driver)
                ->get($url)
                ->assertForbidden();
        }
    }

    public function test_client_without_active_order_sees_full_map_auto_positioning_and_order_form(): void
    {
        config()->set('services.yandex_maps.key', 'client-map-key');
        $client = User::factory()->client()->create();

        $response = $this->actingAs($client)->get('/client');

        $response->assertOk()
            ->assertSee('data-client-home', false)
            ->assertSee('data-active-order-url="'.route('client.orders.active').'"', false)
            ->assertSee('data-location-track', false)
            ->assertSee('data-location-error', false)
            ->assertSee('data-client-map', false)
            ->assertSee('data-taxi-map', false)
            ->assertSee('data-map-key="client-map-key"', false)
            ->assertSee('aria-label="Client map"', false)
            ->assertSee('data-order-map', false)
            ->assertSee('data-address-map', false)
            ->assertSee('data-address-form', false)
            ->assertSee('data-address-geolocation="auto"', false)
            ->assertSee('data-address-redirect-url="'.route('client.orders.active', [], false).'"', false)
            ->assertSee('action="'.route('orders.store').'"', false)
            ->assertSee('data-address-error', false)
            ->assertSee('data-address-feedback', false)
            ->assertSee('data-address-submit', false)
            ->assertSee('data-client-order-card', false)
            ->assertSee('data-order-poll', false)
            ->assertSee('data-order-panel', false)
            ->assertSee('Client area');

        foreach ([
            'pickup_address',
            'pickup_lat',
            'pickup_lng',
            'destination_address',
            'destination_lat',
            'destination_lng',
        ] as $field) {
            $response->assertSee('name="'.$field.'"', false);
        }

        foreach (['pickup', 'destination'] as $field) {
            $response->assertSee('data-address-input="'.$field.'"', false)
                ->assertSee('data-address-field-error="'.$field.'"', false)
                ->assertSee('data-address-pick="'.$field.'"', false);
        }

        $this->assertDoesNotMatchRegularExpression(
            '/name="(?:pickup|destination)_address"[^>]*\breadonly\b/s',
            (string) $response->getContent(),
        );
    }

    public function test_client_with_active_order_is_redirected_and_form_is_unavailable(): void
    {
        foreach (['newOrder', 'accepted', 'arrived', 'inProgress'] as $state) {
            $client = User::factory()->client()->create();

            Order::factory()
                ->{$state}()
                ->for($client, 'client')
                ->create(['driver_id' => null]);

            $this->actingAs($client)
                ->get('/client')
                ->assertStatus(302)
                ->assertRedirect('/client/orders/active');

            $this->actingAs($client)
                ->get('/client/dashboard')
                ->assertStatus(302)
                ->assertRedirect('/client/orders/active');
        }
    }

    public function test_terminal_orders_and_other_clients_active_orders_do_not_block_client_home(): void
    {
        $client = User::factory()->client()->create();
        $otherClient = User::factory()->client()->create();

        Order::factory()
            ->accepted()
            ->for($otherClient, 'client')
            ->create(['driver_id' => null]);

        foreach (['completed', 'cancelled'] as $state) {
            Order::factory()
                ->{$state}()
                ->for($client, 'client')
                ->create(['driver_id' => null]);

            $this->actingAs($client)
                ->get('/client')
                ->assertOk()
                ->assertSee('data-client-home', false)
                ->assertSee('data-address-form', false)
                ->assertSee('data-address-submit', false);
        }
    }

    public function test_active_order_redirect_target_opens_as_a_stub_without_creation_form(): void
    {
        $client = User::factory()->client()->create();
        $order = Order::factory()
            ->newOrder()
            ->for($client, 'client')
            ->create(['driver_id' => null]);

        $response = $this->actingAs($client)->followingRedirects()->get('/client');

        $response->assertOk()
            ->assertSee('data-client-active-order-page', false)
            ->assertSee('Active order')
            ->assertSee('Active order details will appear here.')
            ->assertSee('data-client-active-order-placeholder', false)
            ->assertDontSee('data-address-form', false)
            ->assertDontSee('data-address-submit', false)
            ->assertDontSee('name="pickup_address"', false)
            ->assertDontSee('name="destination_address"', false);

        $this->actingAs($client)
            ->get('/client/orders/active')
            ->assertOk()
            ->assertSee('data-client-active-order-page', false)
            ->assertDontSee('data-address-form', false);

        $this->assertSame(1, Order::query()->where('client_id', $client->id)->count());
        $this->assertSame($order->id, Order::query()->where('client_id', $client->id)->value('id'));
    }

    public function test_valid_order_creation_returns_created_order_and_redirect_target(): void
    {
        $client = User::factory()->client()->create();

        $home = $this->actingAs($client)->get('/client')->assertOk();
        $home->assertSee('data-address-redirect-url="/client/orders/active"', false)
            ->assertSee('action="'.route('orders.store').'"', false);

        $response = $this->actingAs($client)->postJson('/api/orders', $this->validPayload());

        $response->assertCreated()
            ->assertJsonPath('status', 'new')
            ->assertJsonPath('pickup_address', 'Pickup Street, 1')
            ->assertJsonPath('destination_address', 'Destination Avenue, 2');

        $this->assertDatabaseHas('orders', [
            'id' => $response->json('id'),
            'client_id' => $client->id,
            'status' => 'new',
        ]);
    }

    public function test_active_order_blocks_direct_order_creation_conflict_without_duplicate(): void
    {
        $client = User::factory()->client()->create();
        $existing = Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->create(['driver_id' => null]);

        $this->actingAs($client)
            ->postJson('/api/orders', $this->validPayload())
            ->assertStatus(409)
            ->assertJson([
                'message' => "Client [{$client->id}] already has an active order.",
            ]);

        $this->assertSame(1, Order::query()->where('client_id', $client->id)->count());
        $this->assertSame($existing->id, Order::query()->where('client_id', $client->id)->value('id'));
    }

    public function test_invalid_order_form_payload_is_rejected_and_no_order_is_created(): void
    {
        $client = User::factory()->client()->create();

        $this->actingAs($client)
            ->postJson('/api/orders', $this->validPayload([
                'pickup_address' => '   ',
                'destination_address' => '',
                'pickup_lat' => null,
                'pickup_lng' => null,
            ]))
            ->assertStatus(422)
            ->assertJsonValidationErrors([
                'pickup_address',
                'destination_address',
                'pickup_lat',
                'pickup_lng',
            ]);

        $this->assertDatabaseCount('orders', 0);
    }

    public function test_client_address_errors_render_inside_the_bottom_order_card(): void
    {
        config()->set('services.yandex_maps.key', 'client-map-key');
        $client = User::factory()->client()->create();

        $html = (string) $this->actingAs($client)->get('/client')->assertOk()->getContent();

        $cardStart = strpos($html, 'data-client-order-card');
        $this->assertNotFalse($cardStart);

        $cardHtml = substr($html, $cardStart);
        $this->assertStringContainsString('data-address-error', $cardHtml);
        $this->assertStringContainsString('data-address-field-error="pickup"', $cardHtml);
        $this->assertStringContainsString('data-address-field-error="destination"', $cardHtml);
        $this->assertStringContainsString('data-address-geolocation-status', $cardHtml);
        $this->assertStringContainsString('data-address-feedback', $cardHtml);
        $this->assertStringContainsString('data-location-error', $cardHtml);
    }

    public function test_client_home_bootstraps_client_redirects_and_order_polling_scripts(): void
    {
        $app = file_get_contents(resource_path('js/app.js'));
        $clientHome = file_get_contents(resource_path('js/client-home.js'));
        $address = file_get_contents(resource_path('js/address.js'));
        $polling = file_get_contents(resource_path('js/order-polling.js'));

        $this->assertStringContainsString("import { initClientHome } from './client-home.js'", $app);
        $this->assertStringContainsString('initClientHome(document)', $app);
        $this->assertStringContainsString("'/client/orders/active'", $clientHome);
        $this->assertStringContainsString('redirectOnActiveOrder', $clientHome);
        $this->assertStringContainsString('data-address-redirect-url', $address);
        $this->assertStringContainsString('data-address-conflict', $address);
        $this->assertStringContainsString('redirectOnClientActiveOrder', $polling);
    }

    public function test_client_home_uses_mobile_safe_layout_without_horizontal_overflow(): void
    {
        config()->set('services.yandex_maps.key', 'client-map-key');
        $client = User::factory()->client()->create();

        $response = $this->actingAs($client)->get('/client');

        $response->assertOk()
            ->assertSee('name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"', false)
            ->assertSee('overflow-x-hidden', false)
            ->assertSee('safe-x', false)
            ->assertSee('safe-top', false)
            ->assertSee('pb-safe', false)
            ->assertSee('min-w-0 max-w-full', false)
            ->assertSee('h-[calc(100dvh-11rem)] min-h-80', false)
            ->assertSee('w-full', false);

        $css = file_get_contents(resource_path('css/app.css'));

        $this->assertStringContainsString('overflow-x: hidden', $css);
        $this->assertStringContainsString('max-width: 100%', $css);
        $this->assertStringContainsString('min-width: 320px', $css);
        $this->assertStringContainsString('touch-target', $css);
    }
}
