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
    $statusRussian = match ($status) {
        'new' => 'Новый',
        'accepted' => 'Принят',
        'arrived' => 'Водитель прибыл',
        'in_progress' => 'Поездка идёт',
        'completed' => 'Завершён',
        'cancelled' => 'Отменён',
        default => $status,
    };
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

<x-layouts.app :title="__('Active order')" role="driver" :full-bleed="true" :overlay-header="true">
    <x-slot:header>
        <div class="flex w-full min-w-0 items-center justify-between gap-3">
            <span class="text-xl font-bold tracking-tight">{{ __('Taxi') }}</span>
            <div class="flex shrink-0 items-center gap-2">
                <span class="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-white" data-user-role="driver">
                    {{ __('Driver') }}
                </span>
                <form method="POST" action="{{ route('logout') }}">
                    @csrf
                    <x-button type="submit" variant="ghost" size="sm" class="!px-3 !text-white hover:!bg-white/10">{{ __('Log out') }}</x-button>
                </form>
            </div>
        </div>
    </x-slot:header>

    <div
        class="map-screen min-w-0 max-w-full"
        data-driver-active-order-page
        data-driver-home-url="{{ route('driver.home', [], false) }}"
        data-order-endpoint="{{ route('orders.active', [], false) }}"
        data-order-poll
        data-order-poll-state="idle"
        data-location-track
    >
        <section class="map-screen__canvas">
            <x-map
                id="driver-active-order-map"
                height="h-full min-h-full"
                :center="[(float) $order->pickup_lat, (float) $order->pickup_lng]"
                :markers="$clientMarkers"
                :label="__('Order map')"
                data-order-map
            />

            <div class="map-overlay-controls" data-map-controls>
                <span class="map-status-chip" data-map-status role="status">{{ __('Live map') }}</span>
                <button type="button" class="map-location-button" aria-label="Моё местоположение" data-map-location-button>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-12S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>
                    </svg>
                </button>
            </div>
        </section>

        <section
            class="bottom-panel bottom-panel--order"
            data-order-panel
            data-order-state="active"
            data-order-id="{{ $order->id }}"
            aria-label="{{ __('Active order') }}"
        >
            <div class="bottom-panel__handle" aria-hidden="true"><span></span></div>

            <div class="bottom-panel__body">
                <div class="min-w-0 max-w-full space-y-4">
                    <div class="flex min-w-0 items-start justify-between gap-3">
                        <h2 class="min-w-0 text-xl font-bold tracking-tight">{{ __('Active order') }}</h2>
                        <span
                            class="shrink-0 rounded-full bg-taxi-yellow-soft px-3 py-1 text-xs font-semibold text-taxi-ink"
                            data-order-status="{{ $status }}"
                        >{{ $statusRussian }}</span>
                    </div>

                    <p class="text-sm text-taxi-danger" data-location-error role="alert" hidden></p>
                    <p class="text-sm text-taxi-muted" data-order-empty hidden>{{ __('No active order yet.') }}</p>

                    <dl class="space-y-2 text-sm" data-order-details>
                        <div class="flex items-start justify-between gap-3">
                            <dt class="shrink-0 text-taxi-muted">{{ __('Pickup') }}</dt>
                            <dd class="min-w-0 break-words text-right font-medium" data-order-pickup-address>{{ $order->pickup_address }}</dd>
                        </div>
                        <div class="flex items-start justify-between gap-3">
                            <dt class="shrink-0 text-taxi-muted">{{ __('Destination') }}</dt>
                            <dd class="min-w-0 break-words text-right font-medium" data-order-destination-address>{{ $order->destination_address }}</dd>
                        </div>
                    </dl>

                    <p class="text-sm text-taxi-danger" data-order-error role="alert" hidden></p>
                </div>
            </div>

            <div class="bottom-panel__footer space-y-2">
                <section
                    class="space-y-1"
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
                    <p class="text-[11px] font-semibold uppercase tracking-wide text-taxi-muted">Цель маршрута</p>
                    <p class="break-words text-xs font-medium" data-route-navigation-target>{{ $routeNavigation['target_address'] }}</p>

                    <x-button type="button" size="lg" class="mt-1 w-full" data-route-navigation-button>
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
                        data-order-arrive-form
                        data-order-id="{{ $order->id }}"
                        data-error-403="{{ __('You cannot update this order.') }}"
                        data-error-409="{{ __('Order status has already changed. Reload the page.') }}"
                        data-error-419="{{ __('Session expired. Reload the page and try again.') }}"
                        data-generic-error="{{ __('Could not mark arrival.') }}"
                        data-network-error="{{ __('Network error. Please try again.') }}"
                    >
                        @csrf
                        <x-button type="submit" size="lg" class="w-full">{{ __('I have arrived') }}</x-button>
                    </form>
                @endif

                @if ($isArrived)
                    <form
                        method="POST"
                        action="{{ route('driver.orders.start', $order) }}"
                        data-order-start-form
                        data-order-id="{{ $order->id }}"
                        data-error-403="{{ __('You cannot update this order.') }}"
                        data-error-409="{{ __('Order status has already changed. Reload the page.') }}"
                        data-error-419="{{ __('Session expired. Reload the page and try again.') }}"
                        data-generic-error="{{ __('Could not start the trip.') }}"
                        data-network-error="{{ __('Network error. Please try again.') }}"
                    >
                        @csrf
                        <x-button type="submit" size="lg" class="w-full" data-order-start-button>{{ __('Start trip') }}</x-button>
                    </form>
                @endif

                @if ($isInProgress)
                    <form
                        method="POST"
                        action="{{ route('driver.orders.complete', $order) }}"
                        data-order-complete-form
                        data-order-id="{{ $order->id }}"
                        data-error-403="{{ __('You cannot update this order.') }}"
                        data-error-409="{{ __('Order status has already changed. Reload the page.') }}"
                        data-error-419="{{ __('Session expired. Reload the page and try again.') }}"
                        data-generic-error="{{ __('Could not complete the trip.') }}"
                        data-network-error="{{ __('Network error. Please try again.') }}"
                    >
                        @csrf
                        <x-button type="submit" size="lg" class="w-full" data-order-complete-button>{{ __('Complete trip') }}</x-button>
                    </form>
                @endif

                @if ($canCancel)
                    <form
                        method="POST"
                        action="{{ route('driver.orders.cancel', $order) }}"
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

                <p class="text-sm text-taxi-danger" data-order-cancel-error role="alert" hidden></p>
                <p class="text-sm text-taxi-danger" data-order-arrive-error role="alert" hidden></p>
                <p class="text-sm text-taxi-danger" data-order-start-error role="alert" hidden></p>
                <p class="text-sm text-taxi-danger" data-order-complete-error role="alert" hidden></p>

                <x-button
                    as="a"
                    href="{{ route('driver.profile.show') }}"
                    variant="secondary"
                    size="lg"
                    class="w-full"
                    data-driver-profile-link
                >{{ __('Vehicle profile') }}</x-button>
            </div>
        </section>
    </div>
</x-layouts.app>
