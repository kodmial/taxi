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
    $canCancel = $canCancel ?? (
        $order->status instanceof \App\Enums\OrderStatus
        && $order->status->isActive()
        && auth()->check()
        && auth()->user()->can('cancel', $order)
    );
@endphp

<x-layouts.app :title="__('Active order')" role="client">
    <x-slot:header>
        <div class="flex w-full min-w-0 items-center justify-between gap-3">
            <span class="text-xl font-bold tracking-tight">{{ __('Taxi') }}</span>
            <span class="rounded-full bg-taxi-ink px-3 py-1 text-xs font-semibold text-white" data-user-role="client">
                {{ __('Client') }}
            </span>
        </div>
    </x-slot:header>

    <div
        class="min-w-0 max-w-full space-y-4"
        data-client-active-order-page
        data-client-home-url="{{ route('client.home', [], false) }}"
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
                :markers="$driverMarkers"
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
            <div class="flex min-w-0 items-start justify-between gap-3">
                <h2 class="min-w-0 text-2xl font-bold tracking-tight">{{ __('Active order') }}</h2>
                <span
                    class="shrink-0 rounded-full bg-taxi-yellow-soft px-3 py-1 text-xs font-semibold text-taxi-ink"
                    data-order-status="{{ $status }}"
                >{{ $status }}</span>
            </div>

            <p class="mt-2 text-sm text-taxi-muted" data-order-empty hidden>{{ __('No active order yet.') }}</p>

            <dl class="mt-4 space-y-3 text-sm" data-order-details>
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

            @if ($canCancel)
                <form
                    method="POST"
                    action="{{ route('client.orders.cancel', $order) }}"
                    class="mt-4"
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
                        class="w-full"
                        data-order-cancel-button
                        data-confirm="{{ __('Cancel this order?') }}"
                    >{{ __('Cancel order') }}</x-button>
                </form>
            @endif

            <p class="mt-3 text-sm text-taxi-danger" data-order-cancel-error role="alert" hidden></p>
            <p class="mt-3 text-sm text-taxi-danger" data-order-error role="alert" hidden></p>
        </x-card>

        <x-card padding="lg">
            <form method="POST" action="{{ route('logout') }}">
                @csrf
                <x-button type="submit" variant="secondary" class="w-full">{{ __('Log out') }}</x-button>
            </form>
        </x-card>
    </div>
</x-layouts.app>
