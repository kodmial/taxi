<?php

namespace Tests\Feature;

use App\Models\Order;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class PwaDriverManifestTest extends TestCase
{
    use RefreshDatabase;

    private const MANIFEST_PATH = 'manifest-driver.webmanifest';

    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
    }

    public function test_driver_manifest_file_has_the_required_fields_and_icons(): void
    {
        $path = public_path(self::MANIFEST_PATH);
        $this->assertFileExists($path);

        $manifest = json_decode((string) file_get_contents($path), true, 512, JSON_THROW_ON_ERROR);

        $this->assertSame('Такси — Водитель', $manifest['name']);
        $this->assertSame('Такси Водитель', $manifest['short_name']);
        $this->assertSame('/driver', $manifest['start_url']);
        $this->assertSame('/', $manifest['scope']);
        $this->assertSame('/driver', $manifest['id']);
        $this->assertSame('standalone', $manifest['display']);
        $this->assertSame([
            [
                'src' => '/icons/driver/icon-192.png',
                'sizes' => '192x192',
                'type' => 'image/png',
                'purpose' => 'any',
            ],
            [
                'src' => '/icons/driver/icon-512.png',
                'sizes' => '512x512',
                'type' => 'image/png',
                'purpose' => 'any',
            ],
            [
                'src' => '/icons/driver/icon-maskable-512.png',
                'sizes' => '512x512',
                'type' => 'image/png',
                'purpose' => 'maskable',
            ],
        ], $manifest['icons']);
    }

    public function test_driver_manifest_is_served_with_the_manifest_mime_type(): void
    {
        $response = $this->get('/manifest-driver.webmanifest');

        $response->assertOk();
        $this->assertSame(
            'application/manifest+json',
            $this->baseContentType((string) $response->headers->get('Content-Type')),
        );

        $manifest = $response->json();

        $this->assertSame('/driver', $manifest['start_url']);
        $this->assertSame('/', $manifest['scope']);
        $this->assertSame('/driver', $manifest['id']);
        $this->assertSame('standalone', $manifest['display']);
    }

    public function test_driver_icons_are_served_with_png_mime_type(): void
    {
        foreach ([
            '/icons/driver/icon-192.png',
            '/icons/driver/icon-512.png',
            '/icons/driver/icon-maskable-512.png',
            '/icons/driver/apple-touch-icon-180.png',
        ] as $url) {
            $response = $this->get($url);

            $response->assertOk();
            $this->assertSame(
                'image/png',
                $this->baseContentType((string) $response->headers->get('Content-Type')),
                $url,
            );
        }

        $this->get('/icons/driver/favicon.ico')
            ->assertOk()
            ->assertHeader('Content-Type', 'image/x-icon');
    }

    public function test_driver_pages_include_only_driver_pwa_tags(): void
    {
        $driver = User::factory()->driver()->create();

        foreach (['/driver', '/driver/profile'] as $url) {
            $response = $this->actingAs($driver)->get($url);

            $response->assertOk();
            $this->assertDriverPwaHead($response, $url);
            $this->assertNoClientPwaHead($response, $url);
        }

        $client = User::factory()->client()->create();
        Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create();

        $response = $this->actingAs($driver)->get('/driver/orders/active');

        $response->assertOk();
        $this->assertDriverPwaHead($response, '/driver/orders/active');
        $this->assertNoClientPwaHead($response, '/driver/orders/active');
    }

    public function test_auth_pages_do_not_include_a_manifest_or_ios_install_meta(): void
    {
        foreach (['/login', '/register'] as $url) {
            $response = $this->get($url);

            $response->assertOk()
                ->assertDontSee('rel="manifest"', false)
                ->assertDontSee('manifest-client.webmanifest', false)
                ->assertDontSee('manifest-driver.webmanifest', false)
                ->assertDontSee('apple-touch-icon', false)
                ->assertDontSee('/icons/client/', false)
                ->assertDontSee('/icons/driver/', false)
                ->assertDontSee('apple-mobile-web-app-capable', false)
                ->assertDontSee('apple-mobile-web-app-title', false);
        }
    }

    public function test_cold_start_without_session_redirects_driver_to_login_without_manifest(): void
    {
        $response = $this->get('/driver');

        $response->assertStatus(302)->assertRedirect('/login');
        $response->assertDontSee('rel="manifest"', false);

        $login = $this->followingRedirects()->get('/driver');

        $login->assertOk()
            ->assertSee('Log in')
            ->assertDontSee('rel="manifest"', false)
            ->assertDontSee('apple-mobile-web-app-capable', false);
    }

    public function test_authenticated_driver_page_serves_manifest_matching_start_url_and_scope(): void
    {
        $driver = User::factory()->driver()->create();

        $page = $this->actingAs($driver)->get('/driver');
        $page->assertOk();
        $this->assertDriverPwaHead($page, '/driver');

        $manifest = $this->get('/manifest-driver.webmanifest')->json();

        $this->assertSame('/driver', $manifest['start_url']);
        $this->assertSame('/', $manifest['scope']);
        $this->assertSame('standalone', $manifest['display']);
        $this->assertStringContainsString(
            '<link rel="manifest" href="'.$this->manifestUrl().'">',
            (string) $page->getContent(),
        );
    }

    public function test_login_and_return_to_driver_stay_within_the_install_scope(): void
    {
        $driver = User::factory()->driver()->create([
            'email' => 'driver@example.com',
            'password' => 'secret-password',
        ]);

        $manifest = $this->get('/manifest-driver.webmanifest')->json();
        $scope = $manifest['scope'];

        $this->assertSame('/', $scope);
        $this->assertStringStartsWith($scope, $manifest['start_url']);

        $coldStart = $this->get('/driver');
        $coldStart->assertStatus(302)->assertRedirect('/login');

        $loginUrl = $coldStart->headers->get('Location');
        $this->assertIsString($loginUrl);
        $this->assertStringStartsWith($scope, (string) parse_url($loginUrl, PHP_URL_PATH));

        $loginPage = $this->get('/login');
        $loginPage->assertOk();
        $this->assertStringStartsWith($scope, (string) parse_url('/login', PHP_URL_PATH));
        $loginPage->assertDontSee('rel="manifest"', false);

        $login = $this->post('/login', [
            'email' => $driver->email,
            'password' => 'secret-password',
        ]);

        $login->assertStatus(302)->assertRedirect('/driver');

        $driverPage = $this->get('/driver');
        $driverPage->assertOk();
        $this->assertDriverPwaHead($driverPage, '/driver');
        $this->assertStringStartsWith($scope, (string) parse_url('/driver', PHP_URL_PATH));
        $this->assertStringStartsWith($scope, (string) parse_url('/manifest-driver.webmanifest', PHP_URL_PATH));
    }

    private function assertDriverPwaHead(TestResponse $response, string $url): void
    {
        $response->assertSee('<link rel="manifest" href="/manifest-driver.webmanifest">', false)
            ->assertSee('href="/icons/driver/favicon.ico"', false)
            ->assertSee('rel="apple-touch-icon"', false)
            ->assertSee('sizes="180x180"', false)
            ->assertSee('href="/icons/driver/apple-touch-icon-180.png"', false)
            ->assertSee('<meta name="apple-mobile-web-app-capable" content="yes">', false)
            ->assertSee('<meta name="apple-mobile-web-app-title" content="Такси Водитель">', false);

        $html = (string) $response->getContent();
        $this->assertSame(1, substr_count($html, 'rel="manifest"'), $url);
    }

    private function assertNoClientPwaHead(TestResponse $response, string $url): void
    {
        $response->assertDontSee('manifest-client.webmanifest', false)
            ->assertDontSee('/icons/client/', false)
            ->assertDontSee('Такси — Клиент', false)
            ->assertDontSee('Такси Клиент', false);

        $this->assertStringNotContainsString('/icons/client/', (string) $response->getContent(), $url);
    }

    private function baseContentType(string $contentType): string
    {
        return trim(explode(';', $contentType, 2)[0]);
    }

    private function manifestUrl(): string
    {
        return '/manifest-driver.webmanifest';
    }
}
