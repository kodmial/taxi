@props([
    'title' => null,
    'role' => 'passenger',
    'themeColor' => '#FCE000',
    'fullBleed' => false,
    'overlayHeader' => false,
])

@php
    $appName = config('app.name', 'Taxi');
    $resolvedTitle = trim((string) ($title ?? $__env->yieldContent('title')));
    $pageTitle = $resolvedTitle !== '' ? $resolvedTitle.' — '.$appName : $appName;
    $normalizedRole = strtolower(trim((string) $role));
    $resolvedRole = preg_match('/^[a-z0-9_-]+$/', $normalizedRole) === 1 ? $normalizedRole : 'passenger';
    $isFullBleed = (bool) $fullBleed;
    $hasOverlayHeader = (bool) $overlayHeader;

    $headerFromSlot = $header ?? $attributes->get('header');
    $headerFromSection = trim($__env->yieldContent('header'));
    $hasCustomHeader = $headerFromSlot !== null || $headerFromSection !== '';
    $showHeader = $hasCustomHeader || $resolvedTitle !== '';

    $flashMessages = [
        'success' => session('success'),
        'status' => session('status'),
        'info' => session('info'),
        'warning' => session('warning'),
        'error' => session('error'),
    ];
    $hasFlashMessages = collect($flashMessages)->contains(fn ($message) => filled($message));
    $hasValidationErrors = ($errors ?? null) instanceof \Illuminate\Support\ViewErrorBag && $errors->any();

    $isPwaPage = in_array($resolvedRole, ['client', 'driver'], true);
    $pwaConfig = $isPwaPage
        ? config("pwa.{$resolvedRole}")
        : null;
    $pwaManifest = is_array($pwaConfig) ? ($pwaConfig['manifest'] ?? null) : null;
    $hasPwaHead = is_string($pwaManifest) && (
        file_exists(public_path(ltrim($pwaManifest, '/')))
        || file_exists(resource_path('pwa/'.basename($pwaManifest)))
    );
    $pwaSwEnabled = (bool) config('pwa.sw_enabled', true);
@endphp
<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}" class="h-full">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="csrf-token" content="{{ csrf_token() }}">
    <meta name="theme-color" content="{{ $themeColor }}">
    <meta name="color-scheme" content="light">
    <meta name="format-detection" content="telephone=no">

    <title>{{ $pageTitle }}</title>

    @if ($isPwaPage)
        <meta name="pwa-sw-enabled" content="{{ $pwaSwEnabled ? '1' : '0' }}">
    @endif

    @if ($hasPwaHead)
        <link rel="manifest" href="{{ $pwaManifest }}">
        <link rel="icon" href="{{ $pwaConfig['favicon'] }}" type="image/x-icon">
        <link rel="apple-touch-icon" sizes="180x180" href="{{ $pwaConfig['apple_touch_icon'] }}">
        <meta name="apple-mobile-web-app-capable" content="yes">
        <meta name="apple-mobile-web-app-title" content="{{ $pwaConfig['short_name'] }}">
    @endif

    @fonts

    @if (file_exists(public_path('build/manifest.json')) || file_exists(public_path('hot')))
        @vite(['resources/css/app.css', 'resources/js/app.js'])
    @endif
</head>
<body
    {{ $attributes->except('header')->merge([
        'data-role' => $resolvedRole,
        'class' => 'app-shell min-h-dvh min-w-0 overflow-x-hidden bg-taxi-background font-sans text-taxi-ink antialiased',
    ]) }}
>
    <a href="#main-content" class="skip-link">
        {{ __('Skip to content') }}
    </a>

    <div class="page-shell flex w-full flex-col safe-x {{ $isFullBleed ? 'relative h-dvh min-h-dvh overflow-hidden' : 'min-h-dvh' }}">
        @if ($showHeader)
            <header class="app-header {{ $hasOverlayHeader ? 'absolute inset-x-0 top-0' : 'sticky top-0' }} z-40 w-full border-b border-black/5 safe-top" data-layout-header>
                <div class="mx-auto flex min-h-14 w-full max-w-lg items-center gap-3 px-4 py-2">
                    @if ($hasCustomHeader)
                        <div class="flex min-w-0 flex-1 items-center gap-3">
                            @if ($headerFromSlot !== null)
                                {{ $headerFromSlot }}
                            @else
                                {!! $headerFromSection !!}
                            @endif
                        </div>
                    @else
                        <h1 class="min-w-0 flex-1 truncate text-lg font-semibold">{{ $resolvedTitle }}</h1>
                    @endif
                </div>
            </header>
        @endif

        <main id="main-content" class="app-main min-w-0 flex-1 pb-safe {{ $isFullBleed ? 'app-main--full relative h-dvh w-full overflow-hidden' : 'px-4 pt-4' }}" tabindex="-1">
            @if ($hasFlashMessages || $hasValidationErrors)
                <div class="mb-4 space-y-3" aria-label="{{ __('Notifications') }}">
                    @foreach ($flashMessages as $type => $message)
                        @if (filled($message))
                            <x-flash :type="$type === 'status' ? 'info' : $type" :message="$message" />
                        @endif
                    @endforeach


                    <x-errors />
                </div>
            @endif

            {{ $slot ?? '' }}
            @yield('content')
        </main>
    </div>
</body>
</html>
