<?php

namespace Tests\Feature\Driver;

use App\Models\Order;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class RouteNavigationTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
    }

    public function test_route_button_is_available_only_after_acceptance_and_uses_status_specific_target(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);

        $cases = [
            'accepted' => ['status' => 'accepted', 'targetLat' => '55.7512345', 'targetLng' => '37.6112345', 'targetAddress' => 'Pickup Street, 1'],
            'arrived' => ['status' => 'arrived', 'targetLat' => '55.7512345', 'targetLng' => '37.6112345', 'targetAddress' => 'Pickup Street, 1'],
            'in_progress' => ['status' => 'in_progress', 'targetLat' => '55.8012345', 'targetLng' => '37.7012345', 'targetAddress' => 'Destination Avenue, 2'],
        ];

        foreach ($cases as $expected) {
            $order = Order::factory()
                ->{$this->factoryState($expected['status'])}()
                ->for($client, 'client')
                ->for($driver, 'driver')
                ->create([
                    'pickup_address' => 'Pickup Street, 1',
                    'pickup_lat' => 55.7512345,
                    'pickup_lng' => 37.6112345,
                    'destination_address' => 'Destination Avenue, 2',
                    'destination_lat' => 55.8012345,
                    'destination_lng' => 37.7012345,
                ]);

            $response = $this->actingAs($driver)->get('/driver/orders/active');

            $response->assertOk()
                ->assertSee('data-route-navigation', false)
                ->assertSee('data-status="'.$expected['status'].'"', false)
                ->assertSee('data-target-lat="'.$expected['targetLat'].'"', false)
                ->assertSee('data-target-lng="'.$expected['targetLng'].'"', false)
                ->assertSee('data-target-address="'.$expected['targetAddress'].'"', false)
                ->assertSee('data-pickup-lat="55.7512345"', false)
                ->assertSee('data-pickup-lng="37.6112345"', false)
                ->assertSee('data-pickup-address="Pickup Street, 1"', false)
                ->assertSee('data-destination-lat="55.8012345"', false)
                ->assertSee('data-destination-lng="37.7012345"', false)
                ->assertSee('data-destination-address="Destination Avenue, 2"', false)
                ->assertSee('data-route-navigation-button', false)
                ->assertSee('Маршрут в навигаторе')
                ->assertSee('data-route-navigation-target', false)
                ->assertSee($expected['targetAddress'])
                ->assertSee('data-route-navigation-error', false)
                ->assertSee('Недостаточно координат для построения маршрута')
                ->assertDontSee('driver_lat', false)
                ->assertDontSee('driver_lng', false)
                ->assertDontSee('data-driver-lat', false)
                ->assertDontSee('data-driver-lng', false)
                ->assertDontSee('yandexnavi://', false)
                ->assertDontSee('rtext=', false);

            $order->delete();
        }
    }

    public function test_route_button_is_hidden_before_acceptance_for_new_orders(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);

        Order::factory()
            ->newOrder()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create([
                'pickup_lat' => 55.7512345,
                'pickup_lng' => 37.6112345,
                'destination_lat' => 55.8012345,
                'destination_lng' => 37.7012345,
            ]);

        $response = $this->actingAs($driver)
            ->get('/driver/orders/active');

        $response->assertOk()
            ->assertSee('data-order-status="new"', false)
            ->assertSee('data-route-navigation', false)
            ->assertSee('data-route-navigation-button', false)
            ->assertSee('Маршрут в навигаторе')
            ->assertDontSee('data-driver-lat', false)
            ->assertDontSee('data-driver-lng', false);

        $this->assertMatchesRegularExpression(
            '/<section\b[^>]*data-route-navigation\b[^>]*\bhidden\b/s',
            $response->getContent(),
        );
    }

    public function test_route_button_is_unavailable_for_terminal_orders(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);

        foreach (['completed', 'cancelled'] as $state) {
            Order::factory()
                ->{$state}()
                ->for($client, 'client')
                ->for($driver, 'driver')
                ->create();

            $this->actingAs($driver)
                ->get('/driver/orders/active')
                ->assertStatus(302)
                ->assertRedirect('/driver')
                ->assertDontSee('data-route-navigation', false)
                ->assertDontSee('data-route-navigation-button', false)
                ->assertDontSee('data-target-lat', false)
                ->assertDontSee('Маршрут в навигаторе');
        }
    }

    public function test_app_bootstraps_route_navigation_with_client_side_driver_position_contract(): void
    {
        $app = file_get_contents(resource_path('js/app.js'));
        $module = file_get_contents(resource_path('js/navigation.js'));

        $this->assertStringContainsString("import { initRouteNavigation } from './navigation.js'", $app);
        $this->assertStringContainsString('initRouteNavigation(document)', $app);
        $this->assertStringContainsString('getLastPosition', $module);
        $this->assertStringContainsString('subscribePosition', $module);
        $this->assertStringContainsString('taxi:geo:position', $module);
        $this->assertStringContainsString('data-driver-lat', $module);
        $this->assertStringContainsString('data-driver-lng', $module);
        $this->assertStringContainsString('yandexnavi://build_route_on_map', $module);
        $this->assertStringContainsString('yandexmaps://maps.yandex.ru/', $module);
        $this->assertStringContainsString('https://yandex.ru/maps/', $module);
        $this->assertStringContainsString('Недостаточно координат для построения маршрута', $module);
    }

    private function factoryState(string $status): string
    {
        return match ($status) {
            'accepted' => 'accepted',
            'arrived' => 'arrived',
            'in_progress' => 'inProgress',
            default => throw new \InvalidArgumentException('Unsupported status: '.$status),
        };
    }
}
