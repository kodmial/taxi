<?php

namespace Tests\Feature;

use App\Models\DriverProfile;
use App\Models\Order;
use App\Models\User;
use App\Models\UserLocation;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Symfony\Component\Process\Process;
use Tests\TestCase;

class MobileUiPlaywrightTest extends TestCase
{
    use RefreshDatabase;

    private string $fixturesDir = '';

    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
        config()->set('services.yandex_maps.key', 'mobile-ui-map-key');
        $this->fixturesDir = sys_get_temp_dir().'/taxi-mobile-ui-'.bin2hex(random_bytes(6));
        mkdir($this->fixturesDir, 0777, true);
    }

    protected function tearDown(): void
    {
        if ($this->fixturesDir !== '' && is_dir($this->fixturesDir)) {
            $this->removeDirectory($this->fixturesDir);
        }

        parent::tearDown();
    }

    public function test_mobile_ui_routes_states_overflow_thumb_targets_safe_areas_and_screenshot_baselines(): void
    {
        $manifestPath = public_path('build/manifest.json');
        $scriptPath = base_path('scripts/mobile-ui-check.mjs');
        $playwrightPackage = base_path('node_modules/playwright/package.json');

        if (! is_file($manifestPath) || ! is_file($scriptPath) || ! is_file($playwrightPackage)) {
            $message = 'Built Vite assets, Playwright, and the mobile UI check script are required.';

            // Never let CI report green while none of the mobile UI checks actually run.
            if (filter_var(getenv('CI'), FILTER_VALIDATE_BOOLEAN)) {
                $this->fail($message);
            }

            $this->markTestSkipped($message);
        }

        $manifest = json_decode((string) file_get_contents($manifestPath), true);
        $cssFile = $manifest['resources/css/app.css']['file'] ?? null;
        $this->assertIsString($cssFile, 'The built Vite manifest must contain the app CSS entry.');

        $fixtures = [];

        $this->flushSession();
        $this->app['auth']->forgetGuards();
        $login = $this->get('/login')->assertOk();
        $fixtures[] = $this->captureFixture(
            'login',
            '/login',
            (string) $login->getContent(),
            $cssFile,
            ['[data-auth-form="login"] button[type="submit"]', 'input[name="email"]', 'input[name="password"]'],
            ['[data-auth-form="login"] button[type="submit"]'],
        );

        $this->flushSession();
        $this->app['auth']->forgetGuards();
        $register = $this->get('/register')->assertOk();
        $fixtures[] = $this->captureFixture(
            'register',
            '/register',
            (string) $register->getContent(),
            $cssFile,
            ['[data-auth-form="register"] button[type="submit"]', 'input[name="name"]', 'input[name="email"]', 'select[name="role"]'],
            ['[data-auth-form="register"] button[type="submit"]'],
        );

        $client = User::factory()->client()->create();
        $clientHome = $this->actingAs($client)->get('/client')->assertOk();
        $fixtures[] = $this->captureFixture(
            'client-home',
            '/client',
            (string) $clientHome->getContent(),
            $cssFile,
            [
                '[data-address-submit]',
                '[data-address-input="pickup"]',
                '[data-address-input="destination"]',
                '[data-address-pick="pickup"]',
                '[data-address-pick="destination"]',
                '[data-map-status]',
            ],
            ['[data-address-submit]'],
            ['[data-taxi-map]'],
        );

        [$clientOrderClient, $driver, $order] = $this->createOrder('accepted');
        $clientActive = $this->actingAs($clientOrderClient)->get('/client/orders/active')->assertOk();
        $fixtures[] = $this->captureFixture(
            'client-active',
            '/client/orders/active',
            (string) $clientActive->getContent(),
            $cssFile,
            ['[data-order-cancel-button]', '[data-order-status]', '[data-map-status]', '[data-order-driver-name]'],
            ['[data-order-cancel-button]'],
            ['[data-taxi-map]'],
        );

        $clientNew = User::factory()->client()->create();
        Order::factory()->newOrder()->for($clientNew, 'client')->create([
            'driver_id' => null,
            ...$this->fixedOrderAddresses(),
        ]);
        $clientActiveNew = $this->actingAs($clientNew)->get('/client/orders/active')->assertOk();
        $fixtures[] = $this->captureFixture(
            'client-active-new',
            '/client/orders/active',
            (string) $clientActiveNew->getContent(),
            $cssFile,
            ['[data-order-cancel-button]', '[data-order-status="new"]', '[data-map-status]'],
            ['[data-order-cancel-button]'],
            ['[data-taxi-map]'],
        );

        foreach ([false => 'offline', true => 'online'] as $isOnline => $suffix) {
            $homeDriver = User::factory()->driver()->create(['is_online' => (bool) $isOnline]);
            $home = $this->actingAs($homeDriver)->get('/driver')->assertOk();
            $visibleForm = $isOnline ? 'offline' : 'online';
            $fixtures[] = $this->captureFixture(
                'driver-home-'.$suffix,
                '/driver',
                (string) $home->getContent(),
                $cssFile,
                [
                    '[data-driver-online-form="'.$visibleForm.'"] button[type="submit"]',
                    '[data-driver-online-state]',
                    '[data-driver-profile-link]',
                    '[data-map-status]',
                ],
                ['[data-driver-online-form="'.$visibleForm.'"] button[type="submit"]'],
                ['[data-taxi-map]'],
            );
        }

        $activeDriver = User::factory()->driver()->create(['is_online' => true]);
        $activeClient = User::factory()->client()->create();
        Order::factory()->accepted()->for($activeClient, 'client')->for($activeDriver, 'driver')->create(
            $this->fixedOrderAddresses(),
        );
        $driverHomeActive = $this->actingAs($activeDriver)->followingRedirects()->get('/driver')->assertOk();
        $fixtures[] = $this->captureFixture(
            'driver-home-active',
            '/driver',
            (string) $driverHomeActive->getContent(),
            $cssFile,
            ['[data-route-navigation-button]', '[data-order-arrive-form] button[type="submit"]', '[data-order-cancel-button]', '[data-order-status]', '[data-driver-profile-link]', '[data-map-status]'],
            ['[data-route-navigation-button]', '[data-order-arrive-form] button[type="submit"]', '[data-order-cancel-button]'],
            ['[data-taxi-map]'],
        );

        foreach ([
            'accepted' => 'accepted',
            'arrived' => 'arrived',
            'inProgress' => 'in_progress',
        ] as $factoryState => $suffix) {
            [$activeOrderClient, $activeOrderDriver, $activeOrder] = $this->createOrder($factoryState);
            $active = $this->actingAs($activeOrderDriver)->get('/driver/orders/active')->assertOk();
            $content = (string) $active->getContent();
            $ctas = ['[data-route-navigation-button]', '[data-order-cancel-button]'];

            if ($factoryState === 'accepted') {
                $ctas[] = '[data-order-arrive-form] button[type="submit"]';
            } elseif ($factoryState === 'arrived') {
                $ctas[] = '[data-order-start-form] button[type="submit"]';
            } else {
                $ctas[] = '[data-order-complete-form] button[type="submit"]';
            }

            $fixtures[] = $this->captureFixture(
                'driver-active-'.$suffix,
                '/driver/orders/active',
                $content,
                $cssFile,
                array_merge($ctas, ['[data-order-status]', '[data-driver-profile-link]', '[data-map-status]']),
                $ctas,
                ['[data-taxi-map]'],
            );
        }

        $emptyProfileDriver = User::factory()->driver()->create();
        $emptyProfile = $this->actingAs($emptyProfileDriver)->get('/driver/profile')->assertOk();
        $fixtures[] = $this->captureFixture(
            'driver-profile-empty',
            '/driver/profile',
            (string) $emptyProfile->getContent(),
            $cssFile,
            ['[data-driver-profile-form] button[type="submit"]', 'input[name="car_model"]', 'input[name="car_color"]', 'input[name="car_number"]'],
            ['[data-driver-profile-form] button[type="submit"]'],
        );

        $filledProfileDriver = User::factory()->driver()->create();
        DriverProfile::factory()->create([
            'user_id' => $filledProfileDriver->id,
            'car_model' => 'Toyota Camry',
            'car_color' => 'White',
            'car_number' => 'A123BC',
        ]);
        $filledProfile = $this->actingAs($filledProfileDriver)->get('/driver/profile')->assertOk();
        $fixtures[] = $this->captureFixture(
            'driver-profile-filled',
            '/driver/profile',
            (string) $filledProfile->getContent(),
            $cssFile,
            ['[data-driver-profile-form] button[type="submit"]', 'input[name="car_model"]', 'input[name="car_color"]', 'input[name="car_number"]'],
            ['[data-driver-profile-form] button[type="submit"]'],
        );

        file_put_contents(
            $this->fixturesDir.'/manifest.json',
            json_encode($fixtures, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES),
        );

        $command = [
            'node',
            $scriptPath,
            '--fixtures-dir',
            $this->fixturesDir,
            '--public-dir',
            public_path(),
            '--baselines-dir',
            base_path('tests/Browser/baselines'),
            '--app-url',
            rtrim(url('/'), '/'),
        ];

        if (getenv('UPDATE_MOBILE_UI_BASELINES') === '1') {
            $command[] = '--update-baselines';
        }

        $process = new Process($command, base_path());
        $process->setTimeout(240);
        $process->run();

        $this->assertSame(
            0,
            $process->getExitCode(),
            trim($process->getErrorOutput()."\n".$process->getOutput()),
        );

        $summary = json_decode(trim($process->getOutput()), true);
        $this->assertIsArray($summary, $process->getOutput());
        $this->assertSame(3, count($summary['viewports'] ?? []));
        $this->assertSame([360, 390, 430], array_column($summary['viewports'] ?? [], 'width'));
        $this->assertSame(count($fixtures) * 3, $summary['screenshots'] ?? null);
    }

    public function test_mobile_ui_state_redirects_follow_the_route_contract(): void
    {
        $client = User::factory()->client()->create();
        $this->actingAs($client)
            ->get('/client/orders/active')
            ->assertStatus(302)
            ->assertRedirect('/client');

        $driver = User::factory()->driver()->create();
        $this->actingAs($driver)
            ->get('/driver/orders/active')
            ->assertStatus(302)
            ->assertRedirect('/driver');

        $activeClient = User::factory()->client()->create();
        $activeDriver = User::factory()->driver()->create(['is_online' => true]);
        Order::factory()->accepted()->for($activeClient, 'client')->for($activeDriver, 'driver')->create();

        $this->actingAs($activeDriver)
            ->get('/driver')
            ->assertStatus(302)
            ->assertRedirect('/driver/orders/active');
    }

    public function test_mobile_ui_tokens_fullscreen_map_bottom_panels_and_safe_areas_are_used(): void
    {
        $css = (string) file_get_contents(resource_path('css/app.css'));

        foreach ([
            '--color-taxi-yellow: #fce000',
            '--color-taxi-ink: #1b1b1b',
            '--radius-card: 1rem',
            '--radius-sheet: 1.5rem',
            '--shadow-card:',
            '--shadow-sheet:',
            '--spacing-touch: 44px',
            'env(safe-area-inset-top',
            'env(safe-area-inset-right',
            'env(safe-area-inset-bottom',
            'env(safe-area-inset-left',
            '.map-screen',
            '.bottom-panel',
            'min-height: 44px',
            'min-width: 44px',
        ] as $token) {
            $this->assertStringContainsString($token, $css);
        }

        $client = User::factory()->client()->create();
        $clientHome = (string) $this->actingAs($client)->get('/client')->assertOk()->getContent();
        $this->assertStringContainsString('map-screen', $clientHome);
        $this->assertStringContainsString('bottom-panel', $clientHome);
        $this->assertStringContainsString('data-address-submit', $clientHome);
        $this->assertStringNotContainsString('data-map-error="configuration"', $clientHome);

        $driver = User::factory()->driver()->create();
        $driverHome = (string) $this->actingAs($driver)->get('/driver')->assertOk()->getContent();
        $this->assertStringContainsString('map-screen', $driverHome);
        $this->assertStringContainsString('bottom-panel__footer', $driverHome);
        $this->assertStringContainsString('data-driver-online-form="online"', $driverHome);
        $this->assertStringContainsString('data-driver-online-form="offline"', $driverHome);
    }

    /**
     * @return array{0: User, 1: User, 2: Order}
     */
    private function createOrder(string $state): array
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create([
            'name' => 'Ivan Driver',
            'is_online' => true,
        ]);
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
            ->{$state}()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create($this->fixedOrderAddresses());

        return [$client, $driver, $order];
    }

    /**
     * Keep screenshot fixtures deterministic instead of using Faker addresses.
     *
     * @return array{pickup_address: string, destination_address: string}
     */
    private function fixedOrderAddresses(): array
    {
        return [
            'pickup_address' => 'Pickup Street, 1',
            'destination_address' => 'Destination Avenue, 2',
        ];
    }

    /**
     * @param  array<int, string>  $critical
     * @param  array<int, string>  $ctas
     * @param  array<int, string>  $fullscreenMap
     * @return array<string, mixed>
     */
    private function captureFixture(
        string $name,
        string $route,
        string $html,
        string $cssFile,
        array $critical,
        array $ctas,
        array $fullscreenMap = [],
    ): array {
        $stylesheet = '<link rel="stylesheet" href="/build/'.ltrim($cssFile, '/').'">';
        $html = preg_replace('/<\/head>/i', $stylesheet.'</head>', $html, 1);
        $this->assertIsString($html);

        $htmlPath = $this->fixturesDir.'/'.$name.'.html';
        file_put_contents($htmlPath, $html);

        return [
            'name' => $name,
            'route' => $route,
            'html' => $htmlPath,
            'critical' => $critical,
            'ctas' => $ctas,
            'fullscreenMap' => $fullscreenMap,
        ];
    }

    private function removeDirectory(string $directory): void
    {
        $items = scandir($directory) ?: [];

        foreach ($items as $item) {
            if ($item === '.' || $item === '..') {
                continue;
            }

            $path = $directory.DIRECTORY_SEPARATOR.$item;
            if (is_dir($path)) {
                $this->removeDirectory($path);
            } else {
                @unlink($path);
            }
        }

        @rmdir($directory);
    }
}
