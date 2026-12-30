@php
    $isOnline = $isOnline ?? (bool) auth()->user()->fresh()->is_online;
@endphp

<x-layouts.app :title="__('Driver')" role="driver">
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
        data-driver-home
        data-active-order-url="{{ route('driver.orders.active') }}"
        data-available-orders-url="{{ route('orders.available') }}"
        data-location-track
        data-order-poll
        data-order-poll-state="idle"
    >
        <p class="text-sm text-taxi-danger" data-location-error role="alert" hidden></p>

        <x-card padding="sm">
            <x-map height="h-64" :label="__('Driver map')" data-driver-map data-available-orders-map />
        </x-card>

        <x-card padding="lg">
            <h2 class="text-2xl font-bold tracking-tight">{{ __('Driver area') }}</h2>
            <p class="mt-2 text-sm text-taxi-muted">
                {{ __('Go online to see available ride requests.') }}
            </p>

            <div class="mt-5 space-y-3" data-driver-online-panel>
                <p
                    class="text-sm font-semibold"
                    role="status"
                    aria-live="polite"
                    data-driver-online-state="{{ $isOnline ? 'online' : 'offline' }}"
                    data-online-label="{{ __('Online') }}"
                    data-offline-label="{{ __('Offline') }}"
                >
                    {{ $isOnline ? __('Online') : __('Offline') }}
                </p>

                <p class="text-sm text-taxi-danger" data-driver-online-error role="alert" hidden></p>

                <form
                    method="POST"
                    action="{{ route('driver.online') }}"
                    data-driver-online-form="online"
                    data-network-error="{{ __('Network error. Please try again.') }}"
                    data-error-409="{{ __('Driver cannot change online status while an order is active.') }}"
                    data-error-419="{{ __('Session expired. Reload the page and try again.') }}"
                    data-generic-error="{{ __('Could not update online status.') }}"
                    @if ($isOnline) hidden @endif
                >
                    @csrf
                    <x-button type="submit" class="w-full" :disabled="$isOnline">{{ __('Go online') }}</x-button>
                </form>

                <form
                    method="POST"
                    action="{{ route('driver.offline') }}"
                    data-driver-online-form="offline"
                    data-network-error="{{ __('Network error. Please try again.') }}"
                    data-error-409="{{ __('Driver cannot change online status while an order is active.') }}"
                    data-error-419="{{ __('Session expired. Reload the page and try again.') }}"
                    data-generic-error="{{ __('Could not update online status.') }}"
                    @if (! $isOnline) hidden @endif
                >
                    @csrf
                    <x-button type="submit" variant="secondary" class="w-full" :disabled="! $isOnline">{{ __('Go offline') }}</x-button>
                </form>
            </div>

            <div class="mt-5 space-y-3">
                <x-button as="a" href="{{ route('driver.profile.show') }}" variant="secondary" class="w-full" data-driver-profile-link>
                    {{ __('Vehicle profile') }}
                </x-button>

                <form method="POST" action="{{ route('logout') }}">
                    @csrf
                    <x-button type="submit" variant="secondary" class="w-full">{{ __('Log out') }}</x-button>
                </form>
            </div>
        </x-card>

        <x-card
            padding="lg"
            data-available-orders
            data-available-orders-panel
            data-available-orders-url="{{ route('orders.available') }}"
            data-available-orders-state="{{ $isOnline ? 'idle' : 'offline' }}"
            data-network-error="{{ __('Connection lost. Retrying shortly.') }}"
            data-load-error="{{ __('Unable to update available orders. Retrying shortly.') }}"
            data-forbidden-error="{{ __('You do not have access to available orders.') }}"
        >
            <h2 class="text-lg font-semibold">{{ __('Available orders') }}</h2>
            <p class="mt-2 text-sm text-taxi-muted">
                {{ __('Available ride requests appear automatically while you are online and free.') }}
            </p>
            <p
                class="mt-2 text-sm text-taxi-muted"
                role="status"
                aria-live="polite"
                data-available-orders-indicator
                hidden
            ></p>
            <p class="mt-2 text-sm text-taxi-danger" data-available-orders-error role="alert" hidden></p>
            <p class="mt-2 text-sm text-taxi-danger" data-available-orders-accept-error role="alert" hidden></p>
            <p class="mt-3 text-sm text-taxi-muted" data-available-orders-empty hidden>
                {{ __('No available orders right now.') }}
            </p>
            <ul class="mt-3 space-y-3" data-available-orders-list aria-live="polite" hidden></ul>
        </x-card>

        <x-card padding="sm">
            <x-map height="h-64" :label="__('Order map')" data-order-map />
        </x-card>

        <x-card padding="lg" data-order-panel data-order-state="empty" data-order-id="">
            <h2 class="text-lg font-semibold">{{ __('Current order') }}</h2>
            <p class="mt-2 text-sm text-taxi-muted" data-order-empty>{{ __('No active order yet.') }}</p>

            <dl class="mt-3 space-y-2 text-sm" data-order-details hidden>
                <div class="flex items-start justify-between gap-3">
                    <dt class="text-taxi-muted">{{ __('Status') }}</dt>
                    <dd class="font-semibold" data-order-status="empty"></dd>
                </div>
                <div class="flex items-start justify-between gap-3" data-order-driver hidden>
                    <dt class="text-taxi-muted">{{ __('Driver') }}</dt>
                    <dd class="text-right font-semibold" data-order-driver-name></dd>
                </div>
                <div class="flex items-start justify-between gap-3" data-order-vehicle-details hidden>
                    <dt class="text-taxi-muted">{{ __('Vehicle') }}</dt>
                    <dd class="text-right">
                        <span data-order-vehicle></span>
                        <span class="block text-xs text-taxi-muted">
                            <span data-order-vehicle-model></span>
                            <span data-order-vehicle-color></span>
                            <span data-order-vehicle-number></span>
                        </span>
                    </dd>
                </div>
                <div class="flex items-start justify-between gap-3">
                    <dt class="text-taxi-muted">{{ __('Pickup') }}</dt>
                    <dd class="text-right" data-order-pickup-address></dd>
                </div>
                <div class="flex items-start justify-between gap-3">
                    <dt class="text-taxi-muted">{{ __('Destination') }}</dt>
                    <dd class="text-right" data-order-destination-address></dd>
                </div>
            </dl>

            <p class="mt-3 text-sm text-taxi-danger" data-order-error role="alert" hidden></p>
        </x-card>
    </div>
</x-layouts.app>
