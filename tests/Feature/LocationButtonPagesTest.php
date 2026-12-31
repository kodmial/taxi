<?php

namespace Tests\Feature;

use App\Models\DriverProfile;
use App\Models\Order;
use App\Models\User;
use App\Models\UserLocation;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class LocationButtonPagesTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
        config()->set('services.yandex_maps.key', 'location-button-map-key');
    }

    public function test_all_map_pages_render_the_accessible_location_button(): void
    {
        $clientHome = User::factory()->client()->create();
        $driverHome = User::factory()->driver()->create();
        $activeClient = User::factory()->client()->create();
        $activeDriver = User::factory()->driver()->create(['is_online' => true]);
        DriverProfile::factory()->create(['user_id' => $activeDriver->id]);
        UserLocation::factory()->create(['user_id' => $activeDriver->id]);

        Order::factory()
            ->accepted()
            ->for($activeClient, 'client')
            ->for($activeDriver, 'driver')
            ->create([
                'pickup_address' => 'Pickup Street, 1',
                'destination_address' => 'Destination Avenue, 2',
            ]);

        $pages = [
            'client home' => [$clientHome, '/client'],
            'client active order' => [$activeClient, '/client/orders/active'],
            'driver home' => [$driverHome, '/driver'],
            'driver active order' => [$activeDriver, '/driver/orders/active'],
        ];

        foreach ($pages as $label => [$user, $route]) {
            $response = $this->actingAs($user)->get($route);

            $response->assertOk();
            $html = (string) $response->getContent();

            $this->assertSame(
                1,
                substr_count($html, 'data-map-location-button'),
                "The {$label} page must contain exactly one location button.",
            );

            $this->assertSame(
                1,
                preg_match('/<button\b[^>]*\bdata-map-location-button\b[^>]*>/u', $html, $matches),
                "The {$label} page must render a button with data-map-location-button.",
            );

            $button = $matches[0];
            $this->assertStringContainsString('type="button"', $button, "The {$label} location button must be a plain button.");
            $this->assertStringContainsString(
                'aria-label="Моё местоположение"',
                $button,
                "The {$label} location button must have the Russian accessible label.",
            );
            $this->assertStringContainsString('data-location-track', $html, "The {$label} page must expose the location tracking container.");
            $this->assertStringContainsString('data-location-error', $html, "The {$label} page must expose the location error alert.");
        }
    }
}
