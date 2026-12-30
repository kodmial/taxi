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
     * @return Response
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
        $csp = [
            "default-src 'self'",
            "base-uri 'self'",
            "form-action 'self'",
            "object-src 'none'",
            "frame-ancestors 'none'",
            "script-src 'self' https://api-maps.yandex.ru",
            "style-src 'self'",
            "img-src 'self'",
            "connect-src 'self' https://api-maps.yandex.ru",
            "font-src 'self'",
        ];
        $response->headers->set('Content-Security-Policy', implode('; ', $csp));

        // Permissions-Policy: control sensitive features
        // Geolocation is allowed on self; other sensitive features are disabled
        $response->headers->set('Permissions-Policy', 'geolocation=(self)');

        return $response;
    }
}