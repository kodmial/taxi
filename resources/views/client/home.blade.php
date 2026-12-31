<x-layouts.app :title="__('Client')" role="client" :full-bleed="true" :overlay-header="true">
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
        data-client-home
        data-active-order-url="{{ route('client.orders.active') }}"
        data-location-track
        data-order-poll
        data-order-poll-state="idle"
    >
        <section class="map-screen__canvas" data-client-map-section>
            <x-map
                id="client-map"
                height="h-full min-h-full"
                :label="__('Client map')"
                data-client-map
                data-order-map
                data-address-map
            />

            <div class="map-overlay-controls" data-map-controls>
                <span class="map-status-chip" data-map-status role="status">{{ __('Map ready') }}</span>
                <button type="button" class="map-location-button" aria-label="Моё местоположение" data-map-location-button>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-12S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>
                    </svg>
                </button>
            </div>
        </section>

        <section class="bottom-panel" data-client-order-card data-order-card aria-label="{{ __('New order') }}">
            <div class="bottom-panel__handle" aria-hidden="true"><span></span></div>

            <div class="bottom-panel__body">
                <div class="min-w-0 max-w-full space-y-4">
                    <div class="flex min-w-0 items-start justify-between gap-3">
                        <div class="min-w-0">
                            <h2 class="text-xl font-bold tracking-tight">{{ __('Client area') }}</h2>
                            <p class="mt-1 text-sm text-taxi-muted">
                                {{ __('Where to? Choose pickup and destination addresses or select points on the map.') }}
                            </p>
                        </div>
                    </div>

                    <p class="text-sm text-taxi-danger" data-location-error role="alert" hidden></p>

                    <div class="min-w-0 max-w-full" data-client-order-form>
                        <x-address
                            id="client-order-form"
                            :show-submit="false"
                            data-address-redirect-url="{{ route('client.orders.active', [], false) }}"
                        />
                    </div>

                    <div
                        class="min-w-0 rounded-control border border-taxi-border bg-taxi-background/60 p-3"
                        data-order-panel
                        data-order-state="empty"
                        data-order-id=""
                    >
                        <h3 class="text-sm font-semibold">{{ __('Current order') }}</h3>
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
                                <dd class="min-w-0 break-words text-right">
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

                        <p class="mt-3 text-sm text-taxi-danger" data-order-error role="alert" hidden></p>
                    </div>
                </div>
            </div>

            <div class="bottom-panel__footer">
                <x-button type="submit" form="client-order-form" size="lg" class="w-full" data-address-submit>
                    {{ __('Order a taxi') }}
                </x-button>
            </div>
        </section>
    </div>
</x-layouts.app>
