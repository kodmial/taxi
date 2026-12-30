<?php

namespace Tests\Feature;

use App\Models\Order;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class PwaClientManifestTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
    }

    public function test_client_manifest_file_and_endpoint_have_exact_values(): void
    {
        $path = public_path('manifest-client.webmanifest');
        $this->assertFileExists($path);

        $manifest = json_decode((string) file_get_contents($path), true, 512, JSON_THROW_ON_ERROR);

        $this->assertSame([
            'name' => 'Такси — Клиент',
            'short_name' => 'Такси Клиент',
            'start_url' => '/client',
            'scope' => '/',
            'id' => '/client',
            'display' => 'standalone',
            'icons' => [
                [
                    'src' => '/icons/client/icon-192.png',
                    'sizes' => '192x192',
                    'type' => 'image/png',
                    'purpose' => 'any',
                ],
                [
                    'src' => '/icons/client/icon-512.png',
                    'sizes' => '512x512',
                    'type' => 'image/png',
                    'purpose' => 'any',
                ],
                [
                    'src' => '/icons/client/icon-maskable-512.png',
                    'sizes' => '512x512',
                    'type' => 'image/png',
                    'purpose' => 'maskable',
                ],
            ],
        ], $manifest);

        $response = $this->get('/manifest-client.webmanifest');

        $response->assertOk();
        $contentType = (string) $response->headers->get('Content-Type');
        $this->assertStringStartsWith('application/manifest+json', $contentType);
        $this->assertSame($manifest, $response->json());
    }

    public function test_client_manifest_icons_are_served_with_png_mime_type(): void
    {
        foreach ([
            '/icons/client/icon-192.png',
            '/icons/client/icon-512.png',
            '/icons/client/icon-maskable-512.png',
            '/icons/client/apple-touch-icon-180.png',
        ] as $url) {
            $response = $this->get($url);

            $response->assertOk();
            $this->assertSame('image/png', $response->headers->get('Content-Type'), $url);
            $this->assertSame("\x89PNG\r\n\x1a\n", substr($response->getContent(), 0, 8), $url);
        }

        $favicon = $this->get('/icons/client/favicon.ico');

        $favicon->assertOk();
        $this->assertContains(
            $favicon->headers->get('Content-Type'),
            ['image/x-icon', 'image/vnd.microsoft.icon'],
        );
    }

    public function test_client_pages_render_only_client_pwa_tags(): void
    {
        $client = User::factory()->client()->create();

        foreach (['/client', '/client/orders/active'] as $url) {
            if ($url === '/client/orders/active') {
                Order::factory()
                    ->newOrder()
                    ->for($client, 'client')
                    ->create(['driver_id' => null]);
            }

            $html = $this->actingAs($client)->get($url)->assertOk()->getContent();

            $this->assertStringContainsString(
                '<link rel="manifest" href="/manifest-client.webmanifest">',
                $html,
                $url,
            );
            $this->assertStringContainsString(
                '<link rel="icon" href="/icons/client/favicon.ico"',
                $html,
                $url,
            );
            $this->assertStringContainsString(
                '<link rel="apple-touch-icon" sizes="180x180" href="/icons/client/apple-touch-icon-180.png">',
                $html,
                $url,
            );
            $this->assertStringContainsString(
                '<meta name="apple-mobile-web-app-capable" content="yes">',
                $html,
                $url,
            );
            $this->assertStringContainsString(
                '<meta name="apple-mobile-web-app-title" content="Такси Клиент">',
                $html,
                $url,
            );

            $this->assertStringNotContainsString('/icons/driver/', $html, $url);
            $this->assertStringNotContainsString('manifest-driver.webmanifest', $html, $url);
            $this->assertStringNotContainsString('driver.webmanifest', $html, $url);
            $this->assertStringNotContainsString('Такси Водитель', $html, $url);
        }
    }

    public function test_auth_pages_have_no_role_specific_pwa_tags(): void
    {
        foreach (['/login', '/register'] as $url) {
            $html = $this->get($url)->assertOk()->getContent();

            $this->assertStringNotContainsString('<link rel="manifest"', $html, $url);
            $this->assertStringNotContainsString('manifest-client.webmanifest', $html, $url);
            $this->assertStringNotContainsString('/icons/client/', $html, $url);
            $this->assertStringNotContainsString('/icons/driver/', $html, $url);
            $this->assertStringNotContainsString('apple-touch-icon', $html, $url);
            $this->assertStringNotContainsString('apple-mobile-web-app-capable', $html, $url);
            $this->assertStringNotContainsString('apple-mobile-web-app-title', $html, $url);
        }
    }

    public function test_driver_pages_do_not_render_the_client_manifest_or_client_icons(): void
    {
        $driver = User::factory()->driver()->create();

        $html = $this->actingAs($driver)->get('/driver')->assertOk()->getContent();

        $this->assertStringNotContainsString('manifest-client.webmanifest', $html);
        $this->assertStringNotContainsString('/icons/client/', $html);
        $this->assertStringNotContainsString('Такси Клиент', $html);
    }

    public function test_cold_start_requires_login_and_returns_to_client_in_pwa_scope(): void
    {
        $guestResponse = $this->get('/client');

        $guestResponse->assertStatus(302)->assertRedirect('/login');
        $this->assertStringNotContainsString('manifest-client.webmanifest', (string) $guestResponse->getContent());

        $loginHtml = $this->get('/login')->assertOk()->getContent();
        $this->assertStringNotContainsString('rel="manifest"', $loginHtml);
        $this->assertStringNotContainsString('/icons/client/', $loginHtml);

        $client = User::factory()->client()->create([
            'email' => 'pwa-client@example.com',
            'password' => 'secret-password',
        ]);

        $this->post('/login', [
            'email' => 'pwa-client@example.com',
            'password' => 'secret-password',
        ])->assertStatus(302)->assertRedirect('/client');

        $clientHtml = $this->get('/client')->assertOk()->getContent();

        $this->assertStringContainsString('href="/manifest-client.webmanifest"', $clientHtml);
        $this->assertStringContainsString('apple-mobile-web-app-capable" content="yes"', $clientHtml);

        $manifest = json_decode((string) file_get_contents(public_path('manifest-client.webmanifest')), true, 512, JSON_THROW_ON_ERROR);
        $this->assertSame('/client', $manifest['start_url']);
        $this->assertSame('/', $manifest['scope']);
        $this->assertSame('/client', $manifest['id']);

        foreach (['/client', '/client/orders/active'] as $path) {
            if ($path === '/client/orders/active') {
                Order::factory()
                    ->newOrder()
                    ->for($client, 'client')
                    ->create(['driver_id' => null]);
            }

            $response = $this->get($path);
            $response->assertOk();
            $this->assertStringContainsString(
                '<link rel="manifest" href="/manifest-client.webmanifest">',
                $response->getContent(),
                $path,
            );
        }

        $manifestResponse = $this->get('/manifest-client.webmanifest');
        $manifestResponse->assertOk();
        $this->assertSame($manifest, $manifestResponse->json());
    }
}
