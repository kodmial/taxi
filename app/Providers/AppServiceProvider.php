<?php

namespace App\Providers;

use App\Models\Order;
use App\Policies\OrderPolicy;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Middleware\TrustProxies;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;
use Symfony\Component\HttpFoundation\Response;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Maximum number of authenticated mutation requests per user per minute.
     */
    public const AUTHENTICATED_MUTATIONS_PER_MINUTE = 30;

    /**
     * Maximum number of order polling requests per user per minute.
     */
    public const ORDER_POLLING_PER_MINUTE = 120;

    /**
     * Named rate limiter for authenticated mutations (POST/PUT/PATCH/DELETE).
     */
    public const AUTHENTICATED_MUTATIONS_LIMITER = 'authenticated-mutations';

    /**
     * Named rate limiter for order polling GET endpoints.
     */
    public const ORDER_POLLING_LIMITER = 'order-polling';

    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        $trustedProxies = config('app.trusted_proxies');

        if (is_string($trustedProxies)) {
            $trustedProxies = array_values(array_filter(
                array_map('trim', explode(',', $trustedProxies)),
                static fn (string $proxy): bool => $proxy !== '',
            ));
        }

        if (is_array($trustedProxies) && $trustedProxies !== []) {
            TrustProxies::at($trustedProxies);
        }

        Gate::policy(Order::class, OrderPolicy::class);

        $this->registerRateLimiters();
    }

    /**
     * Register the named rate limiters used by the throttled routes.
     */
    private function registerRateLimiters(): void
    {
        $this->registerRateLimiter(self::AUTHENTICATED_MUTATIONS_LIMITER, self::AUTHENTICATED_MUTATIONS_PER_MINUTE);
        $this->registerRateLimiter(self::ORDER_POLLING_LIMITER, self::ORDER_POLLING_PER_MINUTE);
        $this->registerRateLimiter('health', 60); // 60 requests per minute per IP
    }

    /**
     * Register a named rate limiter with the given per-minute limit.
     */
    private function registerRateLimiter(string $name, int $maxAttemptsPerMinute): void
    {
        RateLimiter::for($name, function (Request $request) use ($maxAttemptsPerMinute) {
            return Limit::perMinute($maxAttemptsPerMinute)
                ->by($this->limiterKey($request))
                ->response(fn (Request $request, array $headers): Response => $this->tooManyRequestsResponse($request, $headers));
        });
    }

    /**
     * Resolve the rate limiter key: authenticated user id, falling back to the request IP.
     */
    private function limiterKey(Request $request): string
    {
        $user = $request->user();

        return (string) ($user?->getAuthIdentifier() ?? $request->ip());
    }

    /**
     * Build the 429 response for a throttled request.
     *
     * JSON/API requests receive a JSON payload; other (HTML) requests
     * receive a plain HTML document. Both carry the throttle headers,
     * including a positive Retry-After value.
     */
    private function tooManyRequestsResponse(Request $request, array $headers): Response
    {
        // Guarantee a positive Retry-After even if the rate limiter window
        // already elapsed when the limit was hit.
        $headers['Retry-After'] = max(1, (int) ($headers['Retry-After'] ?? 0));

        if ($request->is('api/*') || $request->expectsJson()) {
            return response()->json([
                'message' => __('Too many requests. Please try again later.'),
            ], 429, $headers);
        }

        return response()->make($this->htmlTooManyRequests(), 429, $headers);
    }

    /**
     * Human-readable HTML body used for non-JSON (HTML) throttled requests.
     */
    private function htmlTooManyRequests(): string
    {
        $message = __("You have sent too many requests. Please wait a moment and try again.");
        return <<<"HTML"
<!DOCTYPE html>
<html lang="ru">
<head>
    <meta charset="utf-8">
    <title>Too Many Requests</title>
</head>
<body>
    <h1>Too Many Requests</h1>
    <p>$message</p>
</body>
</html>
HTML;
    }
}
