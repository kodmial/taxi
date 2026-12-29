<?php

namespace App\Providers;

use App\Models\Order;
use App\Policies\OrderPolicy;
use Illuminate\Http\Middleware\TrustProxies;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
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
    }
}
