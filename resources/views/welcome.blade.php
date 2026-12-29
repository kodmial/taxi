<x-layouts.app title="{{ __('Taxi') }}" role="passenger">
    <x-slot:header>
        <div class="flex w-full min-w-0 items-center justify-between gap-3">
            <span class="text-xl font-bold tracking-tight">{{ __('Taxi') }}</span>
            <span class="shrink-0 rounded-full bg-taxi-ink px-3 py-1 text-xs font-semibold text-white">
                {{ __('Passenger') }}
            </span>
        </div>
    </x-slot:header>

    <div class="space-y-4">
        <x-card>
            <h2 class="text-2xl font-bold tracking-tight">{{ __('Where to?') }}</h2>
            <p class="mt-2 text-sm text-taxi-muted">
                {{ __('Order a taxi in a few taps. Fast, clear and comfortable on any phone.') }}
            </p>

            <div class="mt-5 grid gap-3">
                <x-button type="button" data-sheet-toggle="order-sheet">
                    {{ __('Order a ride') }}
                </x-button>
                <x-button as="a" href="#how-it-works" variant="secondary">
                    {{ __('How it works') }}
                </x-button>
            </div>
        </x-card>

        <x-card padding="sm">
            <x-map height="h-64" />
        </x-card>

        <x-card id="how-it-works" padding="lg">
            <h2 class="text-lg font-semibold">{{ __('Ready for the road') }}</h2>
            <p class="mt-2 text-sm text-taxi-muted">
                {{ __('Set your pickup point, choose a tariff and follow the driver on the map.') }}
            </p>
        </x-card>
    </div>

    <x-sheet id="order-sheet" title="{{ __('Order a ride') }}">
        <p class="text-sm text-taxi-muted">
            {{ __('Enter your destination and we will find the nearest driver.') }}
        </p>

        <div class="mt-4">
            <x-button type="button" class="w-full" data-sheet-close>
                {{ __('Got it') }}
            </x-button>
        </div>
    </x-sheet>
</x-layouts.app>
