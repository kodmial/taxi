@php
    $driver = $order->driver;
    $profile = $driver?->driverProfile;
    $driverLocation = $driver?->location;

    $driverName = trim((string) ($driver?->name ?? ''));
    $vehicleModel = trim((string) ($profile?->car_model ?? ''));
    $vehicleColor = trim((string) ($profile?->car_color ?? ''));
    $vehicleNumber = trim((string) ($profile?->car_number ?? ''));
    $vehicleParts = array_values(array_filter(
        [$vehicleColor, $vehicleModel, $vehicleNumber],
        static fn (string $part): bool => $part !== '',
    ));
    $vehicleSummary = implode(' · ', $vehicleParts);
    $hasDriver = $driverName !== '';
    $hasVehicle = $vehicleSummary !== '';

    $driverMarkers = [];

    if ($driverLocation !== null) {
        $balloon = implode(' · ', array_values(array_filter(
            [$driverName, $vehicleSummary],
            static fn (string $part): bool => $part !== '',
        )));

        $driverMarkers[] = [
            'id' => 'order-driver',
            'coords' => [(float) $driverLocation->latitude, (float) $driverLocation->longitude],
            'properties' => [
                'hintContent' => __('Driver'),
                'balloonContent' => $balloon !== '' ? $balloon : __('Driver location'),
            ],
            'options' => [
                'preset' => 'islands#blueIcon',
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
    $canCancel = $canCancel ?? (
        $order->status instanceof \App\Enums\OrderStatus
        && $order->status->isActive()
        && auth()->check()
        && auth()->user()->can('cancel', $order)
    );
@endphp

<x-layouts.app :title="__('Active order')" role="client" :full-bleed="true" :overlay-header="true">
    <x-slot:header>
        <div class="flex w-full min-w-0 items-center justify-between gap-3">
            <span class="text-xl font-bold tracking-tight">{{ __('Taxi') }}</span>
            <div class="flex shrink-0 items-center gap-2">
                <span class="rounded-full bg-taxi-ink px-3 py-1 text-xs font-semibold text-white" data-user-role="client">
                    {{ __('Client') }}
                </span>
                <form method="POST" action="{{ route('logout') }}">
                    @csrf
                    <x-button type="submit" variant="ghost" size="sm" class="!px-3">{{ __('Log out') }}</x-button>
                </form>
            </div>
        </div>
    </x-slot:header>

    <div
        class="map-screen min-w-0 max-w-full"
        data-client-active-order-page
        data-client-home-url="{{ route('client.home', [], false) }}"
        data-order-endpoint="{{ route('orders.active', [], false) }}"
        data-order-poll
        data-order-poll-state="idle"
        data-location-track
    >
        <section class="map-screen__canvas">
            <x-map
                id="client-active-order-map"
                height="h-full min-h-full"
                :center="[(float) $order->pickup_lat, (float) $order->pickup_lng]"
                :markers="$driverMarkers"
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
            class="bottom-panel"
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
                        <div class="flex items-start justify-between gap-3" data-order-driver @if (! $hasDriver) hidden @endif>
                            <dt class="shrink-0 text-taxi-muted">{{ __('Driver') }}</dt>
                            <dd class="min-w-0 break-words text-right font-semibold" data-order-driver-name>{{ $driverName }}</dd>
                        </div>
                        <div class="flex items-start justify-between gap-3" data-order-vehicle-details @if (! $hasVehicle) hidden @endif>
                            <dt class="shrink-0 text-taxi-muted">{{ __('Vehicle') }}</dt>
                            <dd class="min-w-0 break-words text-right">
                                <span data-order-vehicle>{{ $vehicleSummary }}</span>
                                <span class="block text-xs text-taxi-muted">
                                    <span data-order-vehicle-model>{{ $vehicleModel }}</span>
                                    <span data-order-vehicle-color>{{ $vehicleColor }}</span>
                                    <span data-order-vehicle-number>{{ $vehicleNumber }}</span>
                                </span>
                            </dd>
                        </div>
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

            <div class="bottom-panel__footer">
                @if ($canCancel)
                    <form
                        method="POST"
                        action="{{ route('client.orders.cancel', $order) }}"
                        data-order-cancel-form
                        data-order-id="{{ $order->id }}"
                        data-home-url="{{ route('client.home', [], false) }}"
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
                            size="lg"
                            class="w-full"
                            data-order-cancel-button
                            data-confirm="{{ __('Cancel this order?') }}"
                        >{{ __('Cancel order') }}</x-button>
                    </form>
                @endif

                <p class="mt-3 text-sm text-taxi-danger" data-order-cancel-error role="alert" hidden></p>
            </div>
        </section>
    </div>
</x-layouts.app>
