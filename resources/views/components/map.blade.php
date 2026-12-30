@props([
    'id' => null,
    'center' => null,
    'zoom' => null,
    'height' => 'h-72',
    'markers' => [],
    'apiKey' => null,
    'errorMessage' => null,
    'label' => null,
])

@php
    $mapId = $id ?: 'taxi-map-'.\Illuminate\Support\Str::uuid();
    $configuredKey = config('services.yandex_maps.key');
    $viteKey = env('VITE_YANDEX_MAPS_API_KEY');
    $resolvedKey = trim((string) ($apiKey ?? $configuredKey ?? ''));

    if ($resolvedKey === '') {
        $resolvedKey = trim((string) ($viteKey ?? ''));
    }
    $resolvedCenter = $center ?? config('services.yandex_maps.default_center', [55.751244, 37.618423]);
    $resolvedZoom = $zoom ?? config('services.yandex_maps.default_zoom', 14);
    $resolvedLang = trim((string) config('services.yandex_maps.lang', 'ru_RU')) ?: 'ru_RU';
    $resolvedMarkers = $markers;

    if (is_string($resolvedMarkers)) {
        $decodedMarkers = json_decode($resolvedMarkers, true);
        $resolvedMarkers = is_array($decodedMarkers) ? $decodedMarkers : [];
    } elseif (! is_array($resolvedMarkers)) {
        $resolvedMarkers = [];
    }

    $centerJson = json_encode($resolvedCenter, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    $markersJson = json_encode($resolvedMarkers, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    $mapLabel = $label ?? __('Map');
    $errorText = $errorMessage ?? __('Yandex Maps API key is not configured. Set YANDEX_MAPS_API_KEY in .env.');
    $heightClass = is_string($height) && trim($height) !== '' ? $height : 'h-72';
@endphp

<div {{ $attributes->except('data-order-map', 'data-address-map')->merge(['class' => 'taxi-map '.$heightClass.' w-full min-w-0 overflow-hidden rounded-card border border-taxi-border bg-taxi-surface']) }}>
    @if ($resolvedKey === '')
        <div
            role="alert"
            data-map-error="configuration"
            class="flex min-h-11 w-full items-center rounded-card border border-taxi-danger/30 bg-red-50 px-4 py-3 text-sm text-red-900"
        >
            {{ $errorText }}
        </div>
    @else
        <div
            id="{{ $mapId }}"
            data-taxi-map
            @if ($attributes->has('data-order-map'))
                data-order-map
            @endif
            @if ($attributes->has('data-address-map'))
                data-address-map
            @endif
            data-map-key="{{ $resolvedKey }}"
            data-map-center="{{ $centerJson }}"
            data-map-zoom="{{ $resolvedZoom }}"
            data-map-lang="{{ $resolvedLang }}"
            data-map-markers="{{ $markersJson }}"
            class="h-full w-full"
            role="region"
            aria-label="{{ $mapLabel }}"
        ></div>
    @endif
</div>
