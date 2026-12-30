@php
    $clientLocation = $order->client?->location;
    $clientMarkers = [];

    if ($clientLocation !== null) {
        $clientMarkers[] = [
            'id' => 'order-client',
            'coords' => [(float) $clientLocation->latitude, (float) $clientLocation->longitude],
            'properties' => [
                'hintContent' => __('Client'),
                'balloonContent' => __('Client location'),
            ],
            'options' => [
                'preset' => 'islands#redIcon',
            ],
        ];
    }

    $status = $order->status->value;
    $isAccepted = $order->status === \App\Enums\OrderStatus::Accepted;
@endphp

<x-layouts.app :title="__('Active order')" role="driver">
    <x-slot:header>
        <div class="flex w-full min-w-0 items-center justify-between gap-3">
            <span class="text-xl font-bold tracking-tight">{{ __('Taxi') }}</span>
            <span class="rounded-full bg-taxi-ink px-3 py-1 text-xs font-semibold text-white" data-user-role="driver">
                {{ __('Driver') }}
            </span>
        </div>
    </x-slot:header>

    <div
        class="min-w-0 max-w-full space-y-4"
        data-driver-active-order-page
        data-driver-home-url="{{ route('driver.home', [], false) }}"
        data-order-endpoint="{{ route('orders.active', [], false) }}"
        data-order-poll
        data-order-poll-state="idle"
        data-location-track
    >
        <p class="text-sm text-taxi-danger" data-location-error role="alert" hidden></p>

        <x-card padding="sm">
            <x-map
                height="h-64"
                :center="[(float) $order->pickup_lat, (float) $order->pickup_lng]"
                :markers="$clientMarkers"
                :label="__('Order map')"
                data-order-map
            />
        </x-card>

        <x-card
            padding="lg"
            data-order-panel
            data-order-state="active"
            data-order-id="{{ $order->id }}"
        >
            <div class="flex items-start justify-between gap-3">
                <h2 class="text-2xl font-bold tracking-tight">{{ __('Active order') }}</h2>
                <span
                    class="rounded-full bg-taxi-yellow-soft px-3 py-1 text-xs font-semibold text-taxi-ink"
                    data-order-status="{{ $status }}"
                >{{ $status }}</span>
            </div>

            <p class="mt-2 text-sm text-taxi-muted" data-order-empty hidden>{{ __('No active order yet.') }}</p>

            <dl class="mt-4 space-y-3 text-sm" data-order-details>
                <div class="flex items-start justify-between gap-3">
                    <dt class="shrink-0 text-taxi-muted">{{ __('Pickup') }}</dt>
                    <dd class="min-w-0 text-right font-medium" data-order-pickup-address>{{ $order->pickup_address }}</dd>
                </div>
                <div class="flex items-start justify-between gap-3">
                    <dt class="shrink-0 text-taxi-muted">{{ __('Destination') }}</dt>
                    <dd class="min-w-0 text-right font-medium" data-order-destination-address>{{ $order->destination_address }}</dd>
                </div>
            </dl>

            @if ($isAccepted)
                <form
                    method="POST"
                    action="{{ route('driver.orders.arrive', $order) }}"
                    class="mt-4"
                    data-order-arrive-form
                    data-order-id="{{ $order->id }}"
                    data-error-403="{{ __('You cannot update this order.') }}"
                    data-error-409="{{ __('Order status has already changed. Reload the page.') }}"
                    data-error-419="{{ __('Session expired. Reload the page and try again.') }}"
                    data-generic-error="{{ __('Could not mark arrival.') }}"
                    data-network-error="{{ __('Network error. Please try again.') }}"
                >
                    @csrf
                    <x-button type="submit" class="w-full">{{ __('I have arrived') }}</x-button>
                </form>
            @endif

            <p class="mt-3 text-sm text-taxi-danger" data-order-arrive-error role="alert" hidden></p>
            <p class="mt-3 text-sm text-taxi-danger" data-order-error role="alert" hidden></p>
        </x-card>

        <x-card padding="lg">
            <div class="space-y-3">
                <x-button as="a" href="{{ route('driver.profile.show') }}" variant="secondary" class="w-full">
                    {{ __('Vehicle profile') }}
                </x-button>

                <form method="POST" action="{{ route('logout') }}">
                    @csrf
                    <x-button type="submit" variant="secondary" class="w-full">{{ __('Log out') }}</x-button>
                </form>
            </div>
        </x-card>
    </div>
</x-layouts.app>
