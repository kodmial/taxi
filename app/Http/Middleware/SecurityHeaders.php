<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class SecurityHeaders
{
    /**
     * Handle an incoming request.
     *
     * @param  Closure(Request): Response  $next
     */
    public function handle(Request $request, Closure $next): Response
    {
        $response = $next($request);

        // X-Content-Type-Options: prevents MIME-type sniffing
        $response->headers->set('X-Content-Type-Options', 'nosniff');

        // Referrer-Policy: controls referrer information
        $response->headers->set('Referrer-Policy', 'strict-origin-when-cross-origin');

        // X-Frame-Options: prevents clickjacking by disallowing framing
        $response->headers->set('X-Frame-Options', 'DENY');

        // Content-Security-Policy: restrictive policy with Yandex Maps allowlist
        $assetOrigin = '';
        $assetUrl = config('app.asset_url');
        if (is_string($assetUrl) && $assetUrl !== '') {
            $parts = parse_url($assetUrl);
            if (is_array($parts) && isset($parts['scheme'], $parts['host'])) {
                $assetOrigin = $parts['scheme'].'://'.$parts['host'];
                if (isset($parts['port'])) {
                    $assetOrigin .= ':'.$parts['port'];
                }
            }
        }

        $scriptSources = "script-src 'self' https://api-maps.yandex.ru https://yastatic.net";
        $styleSources = "style-src 'self' 'unsafe-inline' https://yastatic.net";
        $imageSources = "img-src 'self' data: blob: https://*.maps.yandex.net https://yandex.ru https://*.yandex.ru https://yastatic.net";
        $fontSources = "font-src 'self' https://yastatic.net";
        if ($assetOrigin !== '') {
            $scriptSources .= ' '.$assetOrigin;
            $styleSources .= ' '.$assetOrigin;
            $imageSources .= ' '.$assetOrigin;
            $fontSources .= ' '.$assetOrigin;
        }

        $csp = [
            "default-src 'self'",
            "base-uri 'self'",
            "form-action 'self'",
            "object-src 'none'",
            "frame-ancestors 'none'",
            $scriptSources,
            $styleSources,
            $imageSources,
            "connect-src 'self' https://api-maps.yandex.ru https://*.maps.yandex.net https://*.yandex.ru https://yastatic.net",
            $fontSources,
        ];
        $response->headers->set('Content-Security-Policy', implode('; ', $csp));

        // Permissions-Policy: control sensitive features
        // Geolocation is allowed on self; other sensitive features are disabled
        $response->headers->set('Permissions-Policy', 'geolocation=(self)');

        return $response;
    }
}
