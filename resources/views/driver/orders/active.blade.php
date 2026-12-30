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
    $routeNavigation = $routeNavigation ?? [
        'available' => false,
        'status' => $status,
        'target_lat' => null,
        'target_lng' => null,
        'target_address' => null,
        'pickup_lat' => $order->pickup_lat,
        'pickup_lng' => $order->pickup_lng,
        'pickup_address' => $order->pickup_address,
        'destination_lat' => $order->destination_lat,
        'destination_lng' => $order->destination_lng,
        'destination_address' => $order->destination_address,
    ];
    $isAccepted = $order->status === \App\Enums\OrderStatus::Accepted;
    $isArrived = $order->status === \App\Enums\OrderStatus::Arrived;
    $isInProgress = $order->status === \App\Enums\OrderStatus::InProgress;
    $canCancel = $order->status->isActive()
        && auth()->check()
        && auth()->user()->can('cancel', $order);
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

            <section
                class="mt-4 space-y-2 border-t border-taxi-border pt-4"
                data-route-navigation
                data-status="{{ $routeNavigation['status'] }}"
                data-route-status="{{ $routeNavigation['status'] }}"
                data-target-lat="{{ $routeNavigation['target_lat'] }}"
                data-target-lng="{{ $routeNavigation['target_lng'] }}"
                data-target-address="{{ $routeNavigation['target_address'] }}"
                data-pickup-lat="{{ $routeNavigation['pickup_lat'] }}"
                data-pickup-lng="{{ $routeNavigation['pickup_lng'] }}"
                data-pickup-address="{{ $routeNavigation['pickup_address'] }}"
                data-destination-lat="{{ $routeNavigation['destination_lat'] }}"
                data-destination-lng="{{ $routeNavigation['destination_lng'] }}"
                data-destination-address="{{ $routeNavigation['destination_address'] }}"
                aria-label="Маршрут в навигаторе"
                @if (! $routeNavigation['available']) hidden @endif
            >
                <p class="text-xs font-semibold uppercase tracking-wide text-taxi-muted">Цель маршрута</p>
                <p class="break-words text-sm font-medium" data-route-navigation-target>{{ $routeNavigation['target_address'] }}</p>

                <x-button type="button" class="mt-2 w-full" data-route-navigation-button>
                    Маршрут в навигаторе
                </x-button>

                <p
                    class="text-sm text-taxi-danger"
                    data-route-navigation-error
                    role="alert"
                    hidden
                >Недостаточно координат для построения маршрута</p>
            </section>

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

            @if ($isArrived)
                <form
                    method="POST"
                    action="{{ route('driver.orders.start', $order) }}"
                    class="mt-4"
                    data-order-start-form
                    data-order-id="{{ $order->id }}"
                    data-error-403="{{ __('You cannot update this order.') }}"
                    data-error-409="{{ __('Order status has already changed. Reload the page.') }}"
                    data-error-419="{{ __('Session expired. Reload the page and try again.') }}"
                    data-generic-error="{{ __('Could not start the trip.') }}"
                    data-network-error="{{ __('Network error. Please try again.') }}"
                >
                    @csrf
                    <x-button type="submit" class="w-full" data-order-start-button>{{ __('Start trip') }}</x-button>
                </form>
            @endif

            @if ($isInProgress)
                <form
                    method="POST"
                    action="{{ route('driver.orders.complete', $order) }}"
                    class="mt-4"
                    data-order-complete-form
                    data-order-id="{{ $order->id }}"
                    data-error-403="{{ __('You cannot update this order.') }}"
                    data-error-409="{{ __('Order status has already changed. Reload the page.') }}"
                    data-error-419="{{ __('Session expired. Reload the page and try again.') }}"
                    data-generic-error="{{ __('Could not complete the trip.') }}"
                    data-network-error="{{ __('Network error. Please try again.') }}"
                >
                    @csrf
                    <x-button type="submit" class="w-full" data-order-complete-button>{{ __('Complete trip') }}</x-button>
                </form>
            @endif

            @if ($canCancel)
                <form
                    method="POST"
                    action="{{ route('driver.orders.cancel', $order) }}"
                    class="mt-4"
                    data-order-cancel-form
                    data-order-id="{{ $order->id }}"
                    data-home-url="{{ route('driver.home', [], false) }}"
                    data-confirm="{{ __('Cancel this order?') }}"
                    data-error-401="{{ __('Your session has expired. Please log in again.') }}"
                    data-error-403="{{ __('You cannot cancel this order.') }}"
                    data-error-404="{{ __('Order not found.') }}"
                    data-error-409="{{ __('Order status has already changed. Reload the page.') }}"
                    data-error-419="{{ __('Session expired. Reload the page and try again.') }}"
                    data-error-422="{{ __('The cancellation request is invalid.') }}"
                    data-generic-error="{{ __('Could not cancel the order.') }}"
                    data-network-error="{{ __('Network error. Please try again.') }}"
                >
                    @csrf
                    <x-button
                        type="submit"
                        variant="danger"
                        class="w-full"
                        data-order-cancel-button
                        data-confirm="{{ __('Cancel this order?') }}"
                    >{{ __('Cancel order') }}</x-button>
                </form>
            @endif

            <p class="mt-3 text-sm text-taxi-danger" data-order-cancel-error role="alert" hidden></p>
            <p class="mt-3 text-sm text-taxi-danger" data-order-arrive-error role="alert" hidden></p>
            <p class="mt-3 text-sm text-taxi-danger" data-order-start-error role="alert" hidden></p>
            <p class="mt-3 text-sm text-taxi-danger" data-order-complete-error role="alert" hidden></p>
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
