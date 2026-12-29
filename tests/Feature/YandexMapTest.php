<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\Blade;
use Tests\TestCase;

class YandexMapTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
        config()->set('services.yandex_maps.key', null);
    }

    public function test_map_component_renders_configured_key_center_zoom_and_markers(): void
    {
        config()->set('services.yandex_maps.key', 'configured-map-key');

        $html = Blade::render(<<<'BLADE'
<x-map
    id="ride-map"
    :center="[59.9343, 30.3351]"
    :zoom="12"
    height="h-96"
    :markers="[['id' => 'driver-1', 'coords' => [59.9343, 30.3351], 'properties' => ['hintContent' => 'Driver']]]"
    label="Driver location"
    class="custom-map"
/>
BLADE);

        $this->assertStringContainsString('id="ride-map"', $html);
        $this->assertStringContainsString('data-taxi-map', $html);
        $this->assertStringContainsString('data-map-key="configured-map-key"', $html);
        $this->assertStringContainsString('data-map-center="[59.9343,30.3351]"', $html);
        $this->assertStringContainsString('data-map-zoom="12"', $html);
        $this->assertStringContainsString('data-map-lang="ru_RU"', $html);
        $this->assertStringContainsString('data-map-markers=', $html);
        $this->assertStringContainsString('driver-1', $html);
        $this->assertStringContainsString('Driver', $html);
        $this->assertStringContainsString('h-96', $html);
        $this->assertStringContainsString('aria-label="Driver location"', $html);
        $this->assertStringContainsString('custom-map', $html);
        $this->assertStringNotContainsString('data-map-error="configuration"', $html);
    }

    public function test_map_component_uses_defaults_and_explicit_api_key_override(): void
    {
        config()->set('services.yandex_maps.key', 'config-key');

        $fromConfig = Blade::render('<x-map />');

        $this->assertStringContainsString('data-map-key="config-key"', $fromConfig);
        $this->assertStringContainsString(
            'data-map-center="[55.751244,37.618423]"',
            $fromConfig
        );
        $this->assertStringContainsString('data-map-zoom="14"', $fromConfig);
        $this->assertStringContainsString('data-map-markers="[]"', $fromConfig);
        $this->assertStringContainsString('h-72', $fromConfig);

        $withOverride = Blade::render('<x-map api-key="explicit-key" :markers="\'not-json\'" />');

        $this->assertStringContainsString('data-map-key="explicit-key"', $withOverride);
        $this->assertStringNotContainsString('config-key', $withOverride);
        $this->assertStringContainsString('data-map-markers="[]"', $withOverride);

        $withJsonMarkers = Blade::render(
            '<x-map api-key="explicit-key" :markers="$markers" :height="$height" />',
            [
                'markers' => json_encode([['id' => 'pickup', 'coords' => [1, 2]]]),
                'height' => null,
            ]
        );

        $this->assertStringContainsString('pickup', $withJsonMarkers);
        $this->assertStringContainsString('h-72', $withJsonMarkers);
    }

    public function test_map_component_renders_map_when_only_vite_key_is_configured(): void
    {
        $previousEnv = $_ENV['VITE_YANDEX_MAPS_API_KEY'] ?? null;
        $previousServer = $_SERVER['VITE_YANDEX_MAPS_API_KEY'] ?? null;
        $previousPutenv = getenv('VITE_YANDEX_MAPS_API_KEY');

        $_ENV['VITE_YANDEX_MAPS_API_KEY'] = 'vite-map-key';
        $_SERVER['VITE_YANDEX_MAPS_API_KEY'] = 'vite-map-key';
        putenv('VITE_YANDEX_MAPS_API_KEY=vite-map-key');

        try {
            $html = Blade::render('<x-map />');

            $this->assertStringContainsString('data-taxi-map', $html);
            $this->assertStringContainsString('data-map-key="vite-map-key"', $html);
            $this->assertStringNotContainsString('data-map-error="configuration"', $html);
        } finally {
            if ($previousEnv === null) {
                unset($_ENV['VITE_YANDEX_MAPS_API_KEY']);
            } else {
                $_ENV['VITE_YANDEX_MAPS_API_KEY'] = $previousEnv;
            }

            if ($previousServer === null) {
                unset($_SERVER['VITE_YANDEX_MAPS_API_KEY']);
            } else {
                $_SERVER['VITE_YANDEX_MAPS_API_KEY'] = $previousServer;
            }

            if ($previousPutenv === false) {
                putenv('VITE_YANDEX_MAPS_API_KEY');
            } else {
                putenv('VITE_YANDEX_MAPS_API_KEY='.$previousPutenv);
            }
        }
    }

    public function test_map_component_shows_configuration_error_when_key_is_missing(): void
    {
        $html = Blade::render('<x-map error-message="Set the map key." />');

        $this->assertStringContainsString('role="alert"', $html);
        $this->assertStringContainsString('data-map-error="configuration"', $html);
        $this->assertStringContainsString('Set the map key.', $html);
        $this->assertStringNotContainsString('data-taxi-map', $html);
        $this->assertStringNotContainsString('data-map-key', $html);

        $defaultMessage = Blade::render('<x-map />');

        $this->assertStringContainsString('Yandex Maps API key is not configured.', $defaultMessage);
        $this->assertStringContainsString('YANDEX_MAPS_API_KEY', $defaultMessage);
    }

    public function test_welcome_page_renders_configuration_error_without_a_key_and_map_with_a_key(): void
    {
        $withoutKey = $this->get('/');

        $withoutKey->assertOk()
            ->assertSee('data-map-error="configuration"', false)
            ->assertSee('YANDEX_MAPS_API_KEY');

        config()->set('services.yandex_maps.key', 'home-map-key');

        $withKey = $this->get('/');

        $withKey->assertOk()
            ->assertSee('data-taxi-map', false)
            ->assertSee('data-map-key="home-map-key"', false)
            ->assertDontSee('data-map-error="configuration"', false);
    }
}
