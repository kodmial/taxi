<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class OrderPollingTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
    }

    public function test_client_and_driver_pages_include_live_order_polling_hooks(): void
    {
        config()->set('services.yandex_maps.key', 'test-map-key');

        foreach (['client', 'driver'] as $role) {
            $user = User::factory()->create(['role' => $role]);

            $response = $this->actingAs($user)->get("/{$role}");

            $response->assertOk()
                ->assertSee('data-order-poll', false)
                ->assertSee('data-order-poll-state="idle"', false)
                ->assertSee('data-order-panel', false)
                ->assertSee('data-order-status', false)
                ->assertSee('data-order-driver-name', false)
                ->assertSee('data-order-vehicle-details', false)
                ->assertSee('data-order-vehicle-model', false)
                ->assertSee('data-order-vehicle-color', false)
                ->assertSee('data-order-vehicle-number', false)
                ->assertSee('data-order-error', false)
                ->assertSee('data-order-pickup-address', false)
                ->assertSee('data-order-destination-address', false)
                ->assertSee('data-taxi-map', false)
                ->assertSee('data-map-key="test-map-key"', false);
        }
    }

    public function test_app_bootstraps_order_polling_and_refreshes_markers_after_map_init(): void
    {
        $app = file_get_contents(resource_path('js/app.js'));
        $module = file_get_contents(resource_path('js/order-polling.js'));

        $this->assertStringContainsString("import { initOrderPolling } from './order-polling.js'", $app);
        $this->assertStringContainsString('initOrderPolling(document)', $app);
        $this->assertStringContainsString("'/api/orders/active'", $module);
        $this->assertStringContainsString('ORDER_POLL_FIRST_DELAY_MS', $module);
        $this->assertStringContainsString('ORDER_POLL_INTERVAL_MS', $module);
        $this->assertStringContainsString('ORDER_POLL_MAX_BACKOFF_MS', $module);
        $this->assertStringContainsString('pagehide', $module);
        $this->assertStringContainsString('beforeunload', $module);
    }
}
