@props([
    'action' => null,
    'endpoint' => null,
    'mapKey' => null,
    'lang' => null,
    'pickupLabel' => null,
    'destinationLabel' => null,
    'submitLabel' => null,
    'showSubmit' => true,
])

@php
    $resolvedAction = $action ?? $endpoint ?? route('orders.store');
    $configuredKey = config('services.yandex_maps.key');
    $viteKey = env('VITE_YANDEX_MAPS_API_KEY');
    $resolvedKey = trim((string) ($mapKey ?? $configuredKey ?? ''));

    if ($resolvedKey === '') {
        $resolvedKey = trim((string) ($viteKey ?? ''));
    }

    $resolvedLang = trim((string) ($lang ?? config('services.yandex_maps.lang', 'ru_RU'))) ?: 'ru_RU';
    $resolvedPickupLabel = $pickupLabel ?? __('Pickup address');
    $resolvedDestinationLabel = $destinationLabel ?? __('Destination address');
    $resolvedSubmitLabel = $submitLabel ?? __('Order a taxi');
@endphp

<form
    method="POST"
    action="{{ $resolvedAction }}"
    data-address-form
    data-address-endpoint="{{ $resolvedAction }}"
    data-map-key="{{ $resolvedKey }}"
    data-map-lang="{{ $resolvedLang }}"
    data-address-geolocation="auto"
    data-address-active-field="pickup"
    novalidate
    {{ $attributes->merge(['class' => 'space-y-4']) }}
>
    @csrf

    <p
        class="text-sm text-taxi-muted"
        data-address-geolocation-status
        role="status"
        hidden
    ></p>

    <div class="space-y-2" data-address-field="pickup" data-address-source="initial" data-address-state="empty">
        <label for="pickup-address" class="block text-sm font-semibold">
            {{ $resolvedPickupLabel }}
        </label>
        <div class="flex min-w-0 items-stretch gap-2">
            <input
                id="pickup-address"
                name="pickup_address"
                type="text"
                autocomplete="street-address"
                placeholder="{{ __('Start address') }}"
                data-address-input="pickup"
                class="min-h-11 min-w-0 flex-1 rounded-control border border-taxi-border bg-taxi-surface px-3 py-2 text-base text-taxi-ink"
            >
            <button
                type="button"
                data-address-pick="pickup"
                class="touch-target inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-control border border-taxi-border bg-taxi-surface px-3 text-sm font-semibold"
            >
                {{ __('Pick on map') }}
            </button>
        </div>
        <input type="hidden" name="pickup_lat" data-address-lat="pickup" data-address-coordinate="pickup_lat" value="">
        <input type="hidden" name="pickup_lng" data-address-lng="pickup" data-address-coordinate="pickup_lng" value="">
        <ul
            class="overflow-hidden rounded-control border border-taxi-border bg-taxi-surface"
            data-address-suggestions="pickup"
            role="listbox"
            aria-label="{{ __('Pickup address suggestions') }}"
            hidden
        ></ul>
        <p class="text-sm text-taxi-danger" data-address-field-error="pickup" role="alert" hidden></p>
    </div>

    <div class="space-y-2" data-address-field="destination" data-address-source="initial" data-address-state="empty">
        <label for="destination-address" class="block text-sm font-semibold">
            {{ $resolvedDestinationLabel }}
        </label>
        <div class="flex min-w-0 items-stretch gap-2">
            <input
                id="destination-address"
                name="destination_address"
                type="text"
                autocomplete="street-address"
                placeholder="{{ __('Destination address') }}"
                data-address-input="destination"
                class="min-h-11 min-w-0 flex-1 rounded-control border border-taxi-border bg-taxi-surface px-3 py-2 text-base text-taxi-ink"
            >
            <button
                type="button"
                data-address-pick="destination"
                class="touch-target inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-control border border-taxi-border bg-taxi-surface px-3 text-sm font-semibold"
            >
                {{ __('Pick on map') }}
            </button>
        </div>
        <input type="hidden" name="destination_lat" data-address-lat="destination" data-address-coordinate="destination_lat" value="">
        <input type="hidden" name="destination_lng" data-address-lng="destination" data-address-coordinate="destination_lng" value="">
        <ul
            class="overflow-hidden rounded-control border border-taxi-border bg-taxi-surface"
            data-address-suggestions="destination"
            role="listbox"
            aria-label="{{ __('Destination address suggestions') }}"
            hidden
        ></ul>
        <p class="text-sm text-taxi-danger" data-address-field-error="destination" role="alert" hidden></p>
    </div>

    <p class="text-sm text-taxi-danger" data-address-error role="alert" hidden></p>
    <p class="text-sm text-taxi-success" data-address-feedback role="status" hidden></p>

    @if ($showSubmit)
        <x-button type="submit" class="w-full" data-address-submit>
            {{ $resolvedSubmitLabel }}
        </x-button>
    @endif
</form>
