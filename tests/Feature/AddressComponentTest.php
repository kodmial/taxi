<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Blade;
use Tests\TestCase;

class AddressComponentTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
        config()->set('services.yandex_maps.key', 'address-map-key');
    }

    public function test_address_component_renders_order_fields_and_map_hooks_with_shared_key(): void
    {
        $html = Blade::render('<x-address />');

        $this->assertStringContainsString('data-address-form', $html);
        $this->assertStringContainsString('data-address-endpoint="'.route('orders.store').'"', $html);
        $this->assertStringContainsString('action="'.route('orders.store').'"', $html);
        $this->assertStringContainsString('data-map-key="address-map-key"', $html);
        $this->assertStringContainsString('data-address-geolocation="auto"', $html);

        foreach ([
            'pickup_address',
            'pickup_lat',
            'pickup_lng',
            'destination_address',
            'destination_lat',
            'destination_lng',
        ] as $name) {
            $this->assertStringContainsString('name="'.$name.'"', $html);
        }

        foreach ([
            'data-address-input="pickup"',
            'data-address-input="destination"',
            'data-address-lat="pickup"',
            'data-address-lng="pickup"',
            'data-address-lat="destination"',
            'data-address-lng="destination"',
            'data-address-pick="pickup"',
            'data-address-pick="destination"',
            'data-address-suggestions="pickup"',
            'data-address-suggestions="destination"',
            'data-address-field-error="pickup"',
            'data-address-field-error="destination"',
            'data-address-geolocation-status',
            'data-address-error',
            'data-address-feedback',
            'data-address-submit',
        ] as $attribute) {
            $this->assertStringContainsString($attribute, $html);
        }

        $this->assertDoesNotMatchRegularExpression('/<input[^>]*\breadonly\b/s', $html);
        $this->assertDoesNotMatchRegularExpression('/<input[^>]*\bdisabled\b/s', $html);
        $this->assertStringContainsString('name="_token"', $html);
    }

    public function test_client_page_renders_address_form_next_to_reverse_geocoding_map(): void
    {
        $client = User::factory()->client()->create();

        $response = $this->actingAs($client)->get('/client');

        $response->assertOk()
            ->assertSee('data-address-form', false)
            ->assertSee('name="pickup_address"', false)
            ->assertSee('name="pickup_lat"', false)
            ->assertSee('name="pickup_lng"', false)
            ->assertSee('name="destination_address"', false)
            ->assertSee('name="destination_lat"', false)
            ->assertSee('name="destination_lng"', false)
            ->assertSee('data-address-map', false)
            ->assertSee('data-order-map', false)
            ->assertSee('data-map-key="address-map-key"', false);
    }

    public function test_app_bootstraps_address_forms(): void
    {
        $app = file_get_contents(resource_path('js/app.js'));
        $module = file_get_contents(resource_path('js/address.js'));

        $this->assertStringContainsString("import { initAddressForms } from './address.js'", $app);
        $this->assertStringContainsString('initAddressForms(document)', $app);
        $this->assertStringContainsString('ymaps.geocode', $module);
        $this->assertStringContainsString('loadYandexMaps', $module);
        $this->assertStringContainsString('pickup_address', $module);
        $this->assertStringContainsString('destination_address', $module);
        $this->assertStringContainsString('subscribePosition', $module);
        $this->assertStringContainsString('subscribeGeolocationError', $module);
    }
}
