<?php

namespace Tests\Feature\Client;

use App\Enums\OrderStatus;
use App\Models\DriverProfile;
use App\Models\Order;
use App\Models\User;
use App\Models\UserLocation;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Symfony\Component\Process\Process;
use Tests\TestCase;

class ActiveOrderPageTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
    }

    public function test_guests_and_drivers_cannot_access_the_client_active_order_page(): void
    {
        $this->get('/client/orders/active')
            ->assertStatus(302)
            ->assertRedirect('/login');

        $driver = User::factory()->driver()->create();

        $this->actingAs($driver)
            ->get('/client/orders/active')
            ->assertForbidden();
    }

    public function test_foreign_clients_cannot_see_another_clients_active_order(): void
    {
        $client = User::factory()->client()->create();
        $otherClient = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();

        Order::factory()
            ->accepted()
            ->for($otherClient, 'client')
            ->for($driver, 'driver')
            ->create([
                'pickup_address' => 'Other Pickup Address',
                'destination_address' => 'Other Destination Address',
            ]);

        $this->actingAs($client)
            ->get('/client/orders/active')
            ->assertStatus(302)
            ->assertRedirect('/client');

        $this->actingAs($client)
            ->get('/client')
            ->assertOk()
            ->assertSee('data-client-home', false)
            ->assertDontSee('Other Pickup Address');
    }

    public function test_clients_without_an_active_order_are_redirected_to_client_home(): void
    {
        $client = User::factory()->client()->create();
        $otherClient = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();

        $this->actingAs($client)
            ->get('/client/orders/active')
            ->assertStatus(302)
            ->assertRedirect('/client');

        Order::factory()
            ->accepted()
            ->for($otherClient, 'client')
            ->for($driver, 'driver')
            ->create();

        $this->actingAs($client)
            ->get('/client/orders/active')
            ->assertStatus(302)
            ->assertRedirect('/client');

        foreach (['completed', 'cancelled'] as $state) {
            $terminalClient = User::factory()->client()->create();

            Order::factory()
                ->{$state}()
                ->for($terminalClient, 'client')
                ->for($driver, 'driver')
                ->create();

            $this->actingAs($terminalClient)
                ->get('/client/orders/active')
                ->assertStatus(302)
                ->assertRedirect('/client');
        }
    }

    public function test_client_sees_status_driver_vehicle_driver_marker_and_live_hooks(): void
    {
        config()->set('services.yandex_maps.key', 'client-active-order-map-key');

        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['name' => 'Ivan Driver']);

        DriverProfile::factory()->create([
            'user_id' => $driver->id,
            'car_model' => 'Lada Vesta',
            'car_color' => 'White',
            'car_number' => 'A123BC',
        ]);

        UserLocation::factory()->create([
            'user_id' => $driver->id,
            'latitude' => 55.7600,
            'longitude' => 37.6200,
        ]);

        $order = Order::factory()
            ->inProgress()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create([
                'pickup_address' => 'Pickup Street, 1',
                'destination_address' => 'Destination Avenue, 2',
            ]);

        $response = $this->actingAs($client)->get('/client/orders/active');

        $response->assertOk()
            ->assertSee('data-client-active-order-page', false)
            ->assertSee('data-client-home-url="/client"', false)
            ->assertSee('data-order-endpoint="/api/orders/active"', false)
            ->assertSee('data-order-poll', false)
            ->assertSee('data-order-poll-state="idle"', false)
            ->assertSee('data-order-panel', false)
            ->assertSee('data-order-state="active"', false)
            ->assertSee('data-order-id="'.$order->id.'"', false)
            ->assertSee('data-order-status="in_progress"', false)
            ->assertSee('in_progress')
            ->assertSee('data-order-driver-name', false)
            ->assertSee('Ivan Driver')
            ->assertSee('data-order-vehicle', false)
            ->assertSee('Lada Vesta')
            ->assertSee('White')
            ->assertSee('A123BC')
            ->assertSee('data-order-vehicle-model', false)
            ->assertSee('data-order-vehicle-color', false)
            ->assertSee('data-order-vehicle-number', false)
            ->assertSee('data-order-pickup-address', false)
            ->assertSee('Pickup Street, 1')
            ->assertSee('data-order-destination-address', false)
            ->assertSee('Destination Avenue, 2')
            ->assertSee('data-order-error', false)
            ->assertSee('data-order-map', false)
            ->assertSee('data-taxi-map', false)
            ->assertSee('data-map-key="client-active-order-map-key"', false)
            ->assertSee('order-driver', false)
            ->assertSee('55.76', false)
            ->assertSee('37.62', false)
            ->assertSee('data-location-track', false)
            ->assertSee('data-location-error', false)
            ->assertDontSee('data-address-form', false)
            ->assertDontSee('data-client-active-order-placeholder', false)
            ->assertDontSee('Active order details will appear here.');
    }

    public function test_all_active_statuses_are_rendered_on_the_client_page(): void
    {
        $states = [
            'newOrder' => 'new',
            'accepted' => 'accepted',
            'arrived' => 'arrived',
            'inProgress' => 'in_progress',
        ];

        foreach ($states as $state => $expected) {
            $client = User::factory()->client()->create();
            $driver = User::factory()->driver()->create(['is_online' => true]);

            Order::factory()
                ->{$state}()
                ->for($client, 'client')
                ->for($driver, 'driver')
                ->create();

            $this->actingAs($client)
                ->get('/client/orders/active')
                ->assertOk()
                ->assertSee('data-order-status="'.$expected.'"', false)
                ->assertSee($expected);
        }
    }

    public function test_missing_driver_vehicle_and_location_render_as_absent_data_without_errors(): void
    {
        config()->set('services.yandex_maps.key', 'client-active-order-map-key');
        $client = User::factory()->client()->create();
        $order = Order::factory()
            ->newOrder()
            ->for($client, 'client')
            ->create(['driver_id' => null]);

        $response = $this->actingAs($client)->get('/client/orders/active');

        $response->assertOk()
            ->assertSee('data-client-active-order-page', false)
            ->assertSee('data-order-id="'.$order->id.'"', false)
            ->assertSee('data-order-status="new"', false)
            ->assertSee('data-order-driver-name', false)
            ->assertSee('data-order-vehicle-details', false)
            ->assertSee('data-map-markers="[]"', false);

        $html = (string) $response->getContent();
        $this->assertMatchesRegularExpression('/data-order-driver[^>]*\shidden(?=[\s>])/', $html);
        $this->assertMatchesRegularExpression('/data-order-vehicle-details[^>]*\shidden(?=[\s>])/', $html);

        $otherClient = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['name' => 'Driver Without Profile']);

        $driverOrder = Order::factory()
            ->accepted()
            ->for($otherClient, 'client')
            ->for($driver, 'driver')
            ->create();

        $this->actingAs($otherClient)
            ->get('/client/orders/active')
            ->assertOk()
            ->assertSee('data-order-id="'.$driverOrder->id.'"', false)
            ->assertSee('Driver Without Profile')
            ->assertSee('data-map-markers="[]"', false);
    }

    public function test_client_location_updates_while_on_active_order_are_visible_to_driver_polling(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);

        $order = Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create();

        $this->actingAs($client)
            ->get('/client/orders/active')
            ->assertOk()
            ->assertSee('data-location-track', false);

        $this->actingAs($client)
            ->putJson('/api/location', [
                'latitude' => 55.7500,
                'longitude' => 37.6100,
            ])
            ->assertOk();

        $this->actingAs($driver)
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertJsonPath('order.id', $order->id)
            ->assertJsonPath('order.client_location.latitude', 55.75)
            ->assertJsonPath('order.client_location.longitude', 37.61);

        $this->actingAs($client)
            ->putJson('/api/location', [
                'latitude' => 55.7550,
                'longitude' => 37.6150,
            ])
            ->assertOk();

        $this->actingAs($driver)
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertJsonPath('order.client_location.latitude', 55.755)
            ->assertJsonPath('order.client_location.longitude', 37.615);
    }

    public function test_cancelled_or_completed_orders_return_client_to_home_and_allow_new_order(): void
    {
        foreach ([OrderStatus::Cancelled, OrderStatus::Completed] as $finalStatus) {
            $client = User::factory()->client()->create();
            $driver = User::factory()->driver()->create();
            $order = Order::factory()
                ->accepted()
                ->for($client, 'client')
                ->for($driver, 'driver')
                ->create();

            $order->update(['status' => $finalStatus]);

            $this->actingAs($client)
                ->getJson('/api/orders/active')
                ->assertOk()
                ->assertExactJson(['order' => null]);

            $this->actingAs($client)
                ->get('/client/orders/active')
                ->assertStatus(302)
                ->assertRedirect('/client');

            $this->actingAs($client)
                ->get('/client')
                ->assertOk()
                ->assertSee('data-client-home', false)
                ->assertSee('data-address-form', false)
                ->assertSee('data-address-submit', false);

            $this->actingAs($client)
                ->postJson('/api/orders', [
                    'pickup_address' => 'New Pickup Street, 3',
                    'pickup_lat' => 55.7558,
                    'pickup_lng' => 37.6173,
                    'destination_address' => 'New Destination Avenue, 4',
                    'destination_lat' => 55.8001,
                    'destination_lng' => 37.7002,
                ])
                ->assertCreated()
                ->assertJsonPath('status', 'new');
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

            $response = $this->actingAs($client)->get('/client/orders/active');

            $response->assertOk()
                ->assertSee('data-order-cancel-form', false)
                ->assertSee('action="'.route('client.orders.cancel', $order).'"', false)
                ->assertSee('data-order-cancel-button', false)
                ->assertSee('data-order-cancel-error', false)
                ->assertSee('data-confirm="Cancel this order?"', false)
                ->assertSee('name="_token"', false)
                ->assertSee('Cancel order')
                ->assertSee('min-h-11', false);

            $html = (string) $response->getContent();
            $this->assertMatchesRegularExpression(
                '/<form[^>]*action="'.preg_quote(route('client.orders.cancel', $order), '/').'"[^>]*>/s',
                $html,
            );
            $this->assertStringContainsString('method="POST"', $html);
        }
    }

    public function test_cancel_button_is_hidden_for_terminal_and_foreign_orders(): void
    {
        $client = User::factory()->client()->create();
        $otherClient = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();

        foreach ([OrderStatus::Completed, OrderStatus::Cancelled] as $status) {
            $order = Order::factory()
                ->for($client, 'client')
                ->for($driver, 'driver')
                ->create(['status' => $status]);

            $this->actingAs($client)
                ->get('/client/orders/active')
                ->assertStatus(302)
                ->assertRedirect('/client');

            $this->actingAs($client)
                ->get('/client')
                ->assertOk()
                ->assertSee('data-client-home', false)
                ->assertDontSee('data-order-cancel-form', false)
                ->assertSee('data-address-form', false)
                ->assertSee('data-address-submit', false);

            $html = view('client.orders.active', ['order' => $order])->render();
            $this->assertStringNotContainsString('data-order-cancel-form', $html);
            $this->assertStringNotContainsString('Cancel order', $html);
        }

        $foreignOrder = Order::factory()
            ->accepted()
            ->for($otherClient, 'client')
            ->for($driver, 'driver')
            ->create();

        $this->actingAs($client)
            ->get('/client/orders/active')
            ->assertStatus(302)
            ->assertRedirect('/client');

        $this->actingAs($client)
            ->get('/client')
            ->assertOk()
            ->assertDontSee('data-order-cancel-form', false)
            ->assertSee('data-address-form', false);

        $foreignHtml = view('client.orders.active', ['order' => $foreignOrder])->render();
        $this->assertStringNotContainsString('data-order-cancel-form', $foreignHtml);
        $this->assertStringNotContainsString('Cancel order', $foreignHtml);

        $ownDriver = User::factory()->driver()->create();
        $ownOrder = Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($ownDriver, 'driver')
            ->create();

        $ownHtml = view('client.orders.active', ['order' => $ownOrder])->render();
        $this->assertStringContainsString('data-order-cancel-form', $ownHtml);
        $this->assertStringContainsString('Cancel order', $ownHtml);
    }

    public function test_client_cancels_order_from_active_page_returns_home_and_can_create_a_new_order(): void
    {
        $this->app['env'] = 'local';

        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);

        $order = Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create([
                'pickup_address' => 'Original Pickup Street, 1',
                'destination_address' => 'Original Destination Avenue, 2',
            ]);

        $token = 'pax-03-cancel-token';

        $this->actingAs($client)
            ->withSession(['_token' => $token])
            ->get('/client/orders/active')
            ->assertOk()
            ->assertSee('data-order-cancel-form', false)
            ->assertSee('action="'.route('client.orders.cancel', $order).'"', false)
            ->assertSee('data-confirm="Cancel this order?"', false);

        $this->actingAs($client)
            ->withSession(['_token' => $token])
            ->call(
                'POST',
                "/client/orders/{$order->id}/cancel",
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
            ->assertJsonPath('order.id', $order->id)
            ->assertJsonPath('order.status', 'cancelled')
            ->assertJsonPath('status', 'cancelled');

        $this->assertSame(OrderStatus::Cancelled, $order->fresh()->status);
        $this->assertSame(0, Order::query()->activeForClient($client->id)->count());

        $this->actingAs($client)
            ->withSession(['_token' => $token])
            ->get('/client/orders/active')
            ->assertStatus(302)
            ->assertRedirect('/client');

        $this->actingAs($client)
            ->withSession(['_token' => $token])
            ->get('/client')
            ->assertOk()
            ->assertSee('data-client-home', false)
            ->assertSee('data-address-form', false)
            ->assertSee('data-address-submit', false)
            ->assertDontSee('data-order-cancel-form', false)
            ->assertDontSee('Original Pickup Street, 1');

        $created = $this->actingAs($client)
            ->withSession(['_token' => $token])
            ->postJson('/api/orders', [
                'pickup_address' => 'New Pickup Street, 3',
                'pickup_lat' => 55.7558,
                'pickup_lng' => 37.6173,
                'destination_address' => 'New Destination Avenue, 4',
                'destination_lat' => 55.8001,
                'destination_lng' => 37.7002,
            ], [
                'X-CSRF-TOKEN' => $token,
            ])
            ->assertCreated()
            ->assertJsonPath('status', 'new');

        $newOrderId = $created->json('id');
        $this->assertNotSame($order->id, $newOrderId);

        $this->actingAs($client)
            ->withSession(['_token' => $token])
            ->get('/client/orders/active')
            ->assertOk()
            ->assertSee('data-order-id="'.$newOrderId.'"', false)
            ->assertSee('data-order-cancel-form', false)
            ->assertSee('New Pickup Street, 3');
    }

    public function test_failed_cancellation_leaves_order_active_and_cancel_available(): void
    {
        $this->app['env'] = 'local';

        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create();

        $token = 'pax-03-error-token';

        foreach ([
            [419, []],
            [422, ['Accept' => 'application/json', 'Content-Type' => 'application/json', 'X-CSRF-TOKEN' => $token]],
        ] as [$status, $headers]) {
            $uri = "/client/orders/{$order->id}/cancel";
            $body = $status === 422 ? '{invalid json' : '{}';
            $server = $this->transformHeadersToServerVars(array_merge([
                'Accept' => 'application/json',
                'Content-Type' => 'application/json',
            ], $headers));

            $response = $this->actingAs($client)
                ->withSession(['_token' => $token])
                ->call('POST', $uri, [], [], [], $server, $body);

            $response->assertStatus($status)
                ->assertHeader('Content-Type', 'application/json');
            $this->assertSame(OrderStatus::Accepted, $order->fresh()->status);
        }

        $this->actingAs($client)
            ->get('/client/orders/active')
            ->assertOk()
            ->assertSee('data-order-cancel-form', false)
            ->assertSee('data-order-cancel-button', false)
            ->assertSee('data-order-status="accepted"', false);
    }

    public function test_client_active_order_page_uses_mobile_safe_layout(): void
    {
        config()->set('services.yandex_maps.key', 'client-active-order-map-key');

        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);

        Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create();

        $this->actingAs($client)
            ->get('/client/orders/active')
            ->assertOk()
            ->assertSee('name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"', false)
            ->assertSee('overflow-x-hidden', false)
            ->assertSee('safe-x', false)
            ->assertSee('safe-top', false)
            ->assertSee('pb-safe', false)
            ->assertSee('min-w-0 max-w-full space-y-4', false)
            ->assertSee('w-full', false);
    }

    public function test_client_active_order_page_has_no_horizontal_overflow_at_360px_viewport(): void
    {
        config()->set('services.yandex_maps.key', 'client-active-order-map-key');

        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['name' => 'Very Long Driver Name For Mobile Layout']);
        DriverProfile::factory()->create([
            'user_id' => $driver->id,
            'car_model' => 'A Long Vehicle Model Name For Mobile Layout',
            'car_color' => 'Bright Pearl White',
            'car_number' => 'A123BC777',
        ]);

        Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create([
                'pickup_address' => 'A Very Long Pickup Street Address That Must Wrap On Small Screens, 123',
                'destination_address' => 'A Very Long Destination Avenue Address That Must Wrap On Small Screens, 456',
            ]);

        $response = $this->actingAs($client)->get('/client/orders/active');

        $response->assertOk()
            ->assertSee('name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"', false)
            ->assertSee('data-client-active-order-page', false);

        $manifestPath = public_path('build/manifest.json');
        $scriptPath = base_path('scripts/mobile-layout-check.mjs');

        if (! is_file($manifestPath) || ! is_file($scriptPath)) {
            $this->markTestSkipped('Built Vite assets and the mobile layout check script are required.');
        }

        $manifest = json_decode((string) file_get_contents($manifestPath), true);
        $cssFile = $manifest['resources/css/app.css']['file'] ?? null;

        $this->assertIsString($cssFile, 'The built Vite manifest must contain the app CSS entry.');
        $this->assertNotSame('', $cssFile);

        $stylesheet = '<link rel="stylesheet" href="/build/'.ltrim($cssFile, '/').'">';
        $html = preg_replace('/<\/head>/i', $stylesheet.'</head>', (string) $response->getContent(), 1);

        $this->assertIsString($html);

        $htmlPath = tempnam(sys_get_temp_dir(), 'client-active-order-layout-');
        $this->assertNotFalse($htmlPath);
        file_put_contents($htmlPath, $html);

        try {
            $process = new Process([
                'node',
                $scriptPath,
                '--html',
                $htmlPath,
                '--public-dir',
                public_path(),
                '--width',
                '360',
                '--height',
                '800',
                '--app-url',
                rtrim(url('/'), '/'),
            ]);
            $process->setTimeout(60);
            $process->run();

            $this->assertSame(
                0,
                $process->getExitCode(),
                trim($process->getErrorOutput()."\n".$process->getOutput()),
            );

            $metrics = json_decode(trim($process->getOutput()), true);
            $this->assertIsArray($metrics);
            $this->assertSame(360, $metrics['viewportWidth'] ?? null);
            $this->assertLessThanOrEqual(360, $metrics['documentScrollWidth'] ?? PHP_INT_MAX);
            $this->assertLessThanOrEqual(360, $metrics['bodyScrollWidth'] ?? PHP_INT_MAX);
            $this->assertSame([], $metrics['overflowingElements'] ?? null);
        } finally {
            @unlink($htmlPath);
        }
    }
}
