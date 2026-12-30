<x-layouts.app :title="__('Client')" role="client">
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
        data-client-home
        data-active-order-url="{{ route('client.orders.active') }}"
        data-location-track
        data-order-poll
        data-order-poll-state="idle"
    >
        <section class="min-w-0 max-w-full" data-client-map-section>
            <x-map
                id="client-map"
                height="h-[calc(100dvh-11rem)] min-h-80"
                :label="__('Client map')"
                data-client-map
                data-order-map
                data-address-map
            />
        </section>

        <section class="min-w-0 max-w-full" data-client-order-card data-order-card>
            <x-card padding="lg">
                <div class="flex min-w-0 items-start justify-between gap-3">
                    <div class="min-w-0">
                        <h2 class="text-2xl font-bold tracking-tight">{{ __('Client area') }}</h2>
                        <p class="mt-2 text-sm text-taxi-muted">
                            {{ __('Where to? Choose pickup and destination addresses or select points on the map.') }}
                        </p>
                    </div>
                </div>

                <p class="mt-3 text-sm text-taxi-danger" data-location-error role="alert" hidden></p>

                <div class="mt-4 min-w-0 max-w-full" data-client-order-form>
                    <x-address
                        data-address-redirect-url="{{ route('client.orders.active', [], false) }}"
                    />
                </div>

                <div
                    class="mt-5 min-w-0 border-t border-taxi-border pt-4"
                    data-order-panel
                    data-order-state="empty"
                    data-order-id=""
                >
                    <h3 class="text-lg font-semibold">{{ __('Current order') }}</h3>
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
                </div>

                <form method="POST" action="{{ route('logout') }}" class="mt-5">
                    @csrf
                    <x-button type="submit" variant="secondary" class="w-full">{{ __('Log out') }}</x-button>
                </form>
            </x-card>
        </section>
    </div>
</x-layouts.app>
