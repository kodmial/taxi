@php
    $isOnline = $isOnline ?? (bool) auth()->user()->fresh()->is_online;
@endphp

<x-layouts.app :title="__('Driver')" role="driver" :full-bleed="true" :overlay-header="true">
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
        data-driver-home
        data-active-order-url="{{ route('driver.orders.active') }}"
        data-available-orders-url="{{ route('orders.available') }}"
        data-location-track
        data-order-poll
        data-order-poll-state="idle"
    >
        <section class="map-screen__canvas">
            <x-map
                id="driver-map"
                height="h-full min-h-full"
                :label="__('Driver map')"
                data-driver-map
                data-available-orders-map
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

        <section class="bottom-panel" aria-label="{{ __('Driver panel') }}">
            <div class="bottom-panel__handle" aria-hidden="true"><span></span></div>

            <div class="bottom-panel__body">
                <div class="min-w-0 max-w-full space-y-4">
                    <div class="flex min-w-0 items-start justify-between gap-3">
                        <div class="min-w-0">
                            <h2 class="text-xl font-bold tracking-tight">{{ __('Driver area') }}</h2>
                            <p class="mt-1 text-sm text-taxi-muted">
                                {{ __('Go online to see available ride requests.') }}
                            </p>
                        </div>
                        <x-button as="a" href="{{ route('driver.profile.show') }}" variant="secondary" size="sm" class="shrink-0" data-driver-profile-link>
                            {{ __('Vehicle profile') }}
                        </x-button>
                    </div>

                    <p class="text-sm text-taxi-danger" data-location-error role="alert" hidden></p>

                    <div
                        class="min-w-0 rounded-control border border-taxi-border bg-taxi-background/60 p-3"
                        data-available-orders
                        data-available-orders-panel
                        data-available-orders-url="{{ route('orders.available') }}"
                        data-available-orders-state="{{ $isOnline ? 'idle' : 'offline' }}"
                        data-network-error="{{ __('Connection lost. Retrying shortly.') }}"
                        data-load-error="{{ __('Unable to update available orders. Retrying shortly.') }}"
                        data-forbidden-error="{{ __('You do not have access to available orders.') }}"
                    >
                        <h3 class="text-sm font-semibold">{{ __('Available orders') }}</h3>
                        <p class="mt-1 text-xs text-taxi-muted">
                            {{ __('Available ride requests appear automatically while you are online and free.') }}
                        </p>
                        <p
                            class="mt-2 text-xs text-taxi-muted"
                            role="status"
                            aria-live="polite"
                            data-available-orders-indicator
                            hidden
                        ></p>
                        <p class="mt-2 text-xs text-taxi-danger" data-available-orders-error role="alert" hidden></p>
                        <p class="mt-2 text-xs text-taxi-danger" data-available-orders-accept-error role="alert" hidden></p>
                        <p class="mt-2 text-xs text-taxi-muted" data-available-orders-empty hidden>
                            {{ __('No available orders right now.') }}
                        </p>
                        <ul class="mt-2 space-y-2" data-available-orders-list aria-live="polite" hidden></ul>
                    </div>

                    <div
                        class="min-w-0 rounded-control border border-taxi-border bg-taxi-background/60 p-3"
                        data-order-panel
                        data-order-state="empty"
                        data-order-id=""
                    >
                        <h3 class="text-sm font-semibold">{{ __('Current order') }}</h3>
                        <p class="mt-1 text-xs text-taxi-muted" data-order-empty>{{ __('No active order yet.') }}</p>

                        <dl class="mt-2 space-y-2 text-sm" data-order-details hidden>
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
                                <dt class="shrink-0 text-taxi-muted">{{ __('Pickup') }}</dt>
                                <dd class="min-w-0 break-words text-right" data-order-pickup-address></dd>
                            </div>
                            <div class="flex items-start justify-between gap-3">
                                <dt class="shrink-0 text-taxi-muted">{{ __('Destination') }}</dt>
                                <dd class="min-w-0 break-words text-right" data-order-destination-address></dd>
                            </div>
                        </dl>

                        <p class="mt-2 text-xs text-taxi-danger" data-order-error role="alert" hidden></p>
                    </div>
                </div>
            </div>

            <div class="bottom-panel__footer space-y-3" data-driver-online-panel>
                <div class="flex items-center justify-between gap-3">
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
                    <span class="text-xs text-taxi-muted">{{ __('Driver status') }}</span>
                </div>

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
                    <x-button type="submit" size="lg" class="w-full" :disabled="$isOnline">{{ __('Go online') }}</x-button>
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
                    <x-button type="submit" variant="secondary" size="lg" class="w-full" :disabled="! $isOnline">{{ __('Go offline') }}</x-button>
                </form>
            </div>
        </section>
    </div>
</x-layouts.app>
