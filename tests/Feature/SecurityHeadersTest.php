<?php

namespace Tests\Feature;

use Tests\TestCase;

class SecurityHeadersTest extends TestCase
{
    public function test_public_page_has_all_security_headers(): void
    {
        $response = $this->get('/');

        $response->assertOk();

        // X-Content-Type-Options
        $response->assertHeader('X-Content-Type-Options', 'nosniff');

        // Referrer-Policy
        $response->assertHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

        // X-Frame-Options
        $response->assertHeader('X-Frame-Options', 'DENY');

        // Content-Security-Policy must exist and contain key directives
        $response->assertHeader('Content-Security-Policy');
        $response->assertHeaderContains('Content-Security-Policy', 'default-src');
        $response->assertHeaderContains('Content-Security-Policy', 'script-src');
        $response->assertHeaderContains('Content-Security-Policy', 'style-src');
        $response->assertHeaderContains('Content-Security-Policy', 'img-src');
        $response->assertHeaderContains('Content-Security-Policy', 'connect-src');
        $response->assertHeaderContains('Content-Security-Policy', 'font-src');
        $response->assertHeaderContains('Content-Security-Policy', 'api-maps.yandex.ru');

        // frame-ancestors must be 'none' within the CSP
        $response->assertHeaderContains('Content-Security-Policy', "frame-ancestors 'none'");

        // Permissions-Policy
        $response->assertHeader('Permissions-Policy', 'geolocation=(self)');
    }

    public function test_login_page_has_all_security_headers(): void
    {
        $response = $this->get('/login');

        $response->assertOk();

        $response->assertHeader('X-Content-Type-Options', 'nosniff');
        $response->assertHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
        $response->assertHeader('X-Frame-Options', 'DENY');
        $response->assertHeader('Content-Security-Policy');
        $response->assertHeaderContains('Content-Security-Policy', 'api-maps.yandex.ru');
        $response->assertHeaderContains('Content-Security-Policy', "frame-ancestors 'none'");
        $response->assertHeader('Permissions-Policy', 'geolocation=(self)');
    }

    public function test_health_endpoint_has_all_security_headers(): void
    {
        $response = $this->get('/health');

        $response->assertOk();

        $response->assertHeader('X-Content-Type-Options', 'nosniff');
        $response->assertHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
        $response->assertHeader('X-Frame-Options', 'DENY');
        $response->assertHeader('Content-Security-Policy');
        $response->assertHeaderContains('Content-Security-Policy', 'api-maps.yandex.ru');
        $response->assertHeaderContains('Content-Security-Policy', "frame-ancestors 'none'");
        $response->assertHeader('Permissions-Policy', 'geolocation=(self)');
    }

    public function test_authenticated_json_api_has_security_headers(): void
    {
        $response = $this->withHeader('Authorization', 'Bearer test')
            ->json('GET', '/api/orders/active');

        // Even for JSON API responses, security headers should be present
        $response->assertHeader('X-Content-Type-Options', 'nosniff');
        $response->assertHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
        $response->assertHeader('X-Frame-Options', 'DENY');
        $response->assertHeader('Content-Security-Policy');
        $response->assertHeader('Permissions-Policy', 'geolocation=(self)');
    }

    public function test_error_response_has_security_headers(): void
    {
        $response = $this->get('/nonexistent-route-12345');

        $response->assertStatus(404);

        $response->assertHeader('X-Content-Type-Options', 'nosniff');
        $response->assertHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
        $response->assertHeader('X-Frame-Options', 'DENY');
        $response->assertHeader('Content-Security-Policy');
        $response->assertHeader('Permissions-Policy', 'geolocation=(self)');
    }

    public function test_csp_frame_ancestors_none_prevents_iframe_embedding(): void
    {
        // Verify that frame-ancestors 'none' and X-Frame-Options: DENY are set
        $response = $this->get('/');

        $response->assertHeaderContains('Content-Security-Policy', "frame-ancestors 'none'");
        $response->assertHeader('X-Frame-Options', 'DENY');
    }

    public function test_csp_allows_configured_asset_origin(): void
    {
        config(['app.asset_url' => 'https://cdn.jsdelivr.net/gh/kodmial/taxi@assets-build']);

        $response = $this->get('/');

        $response->assertOk();
        $response->assertHeader('Content-Security-Policy');
        $csp = $response->headers->get('Content-Security-Policy');
        $this->assertIsString($csp);

        $this->assertStringContainsString("script-src 'self' https://api-maps.yandex.ru https://yastatic.net https://cdn.jsdelivr.net", $csp);
        $this->assertStringContainsString("style-src 'self' 'unsafe-inline' https://yastatic.net https://cdn.jsdelivr.net", $csp);
        $this->assertStringContainsString("img-src 'self' data: blob: https://*.maps.yandex.net https://yandex.ru https://*.yandex.ru https://yastatic.net https://cdn.jsdelivr.net", $csp);
        $this->assertStringContainsString("font-src 'self' https://yastatic.net https://cdn.jsdelivr.net", $csp);
    }

    public function test_csp_allows_yandex_map_runtime_and_inline_styles(): void
    {
        $response = $this->get('/');

        $response->assertOk();
        $response->assertHeader('Content-Security-Policy');
        $csp = $response->headers->get('Content-Security-Policy');
        $this->assertIsString($csp);

        $this->assertStringContainsString("script-src 'self' https://api-maps.yandex.ru https://yastatic.net", $csp);
        $this->assertStringContainsString("style-src 'self' 'unsafe-inline' https://yastatic.net", $csp);
        $this->assertStringContainsString('img-src', $csp);
        $this->assertStringContainsString('https://*.maps.yandex.net', $csp);
        $this->assertStringContainsString('https://*.yandex.ru', $csp);
        $this->assertStringContainsString('https://yandex.ru', $csp);
        $this->assertStringContainsString("connect-src 'self' https://api-maps.yandex.ru https://*.maps.yandex.net https://*.yandex.ru https://yastatic.net", $csp);
    }

    public function test_csp_has_yandex_maps_domains(): void
    {
        $response = $this->get('/');

        // api-maps.yandex.ru must be present for script-src/connect-src
        $response->assertHeaderContains('Content-Security-Policy', 'api-maps.yandex.ru');

        // Other key directives must be present
        $response->assertHeaderContains('Content-Security-Policy', 'default-src');
        $response->assertHeaderContains('Content-Security-Policy', 'base-uri');
        $response->assertHeaderContains('Content-Security-Policy', 'form-action');
        $response->assertHeaderContains('Content-Security-Policy', 'object-src');
    }
}
