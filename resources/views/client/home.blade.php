<x-layouts.app :title="__('Client')" role="client">
    <x-slot:header>
        <div class="flex w-full min-w-0 items-center justify-between gap-3">
            <span class="text-xl font-bold tracking-tight">{{ __('Taxi') }}</span>
            <span class="rounded-full bg-taxi-ink px-3 py-1 text-xs font-semibold text-white" data-user-role="client">
                {{ __('Client') }}
            </span>
        </div>
    </x-slot:header>

    <div class="space-y-4" data-location-track data-order-poll data-order-poll-state="idle">
        <p class="text-sm text-taxi-danger" data-location-error role="alert" hidden></p>

        <x-card padding="sm">
            <x-map height="h-64" />
        </x-card>

        <x-card padding="lg">
            <h2 class="text-2xl font-bold tracking-tight">{{ __('Client area') }}</h2>
            <p class="mt-2 text-sm text-taxi-muted">
                {{ __('Order a taxi and follow your ride on the map.') }}
            </p>

            <form method="POST" action="{{ route('logout') }}" class="mt-5">
                @csrf
                <x-button type="submit" variant="secondary" class="w-full">{{ __('Log out') }}</x-button>
            </form>
        </x-card>

        <x-card padding="lg">
            <h2 class="text-lg font-semibold">{{ __('Where to?') }}</h2>
            <p class="mt-2 text-sm text-taxi-muted">
                {{ __('Choose pickup and destination addresses or select points on the map.') }}
            </p>
            <div class="mt-4">
                <x-address />
            </div>
        </x-card>

        <x-card padding="sm">
            <x-map height="h-64" :label="__('Order map')" data-order-map data-address-map />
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
