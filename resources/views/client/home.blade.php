<x-layouts.app :title="__('Client')" role="client">
    <x-slot:header>
        <div class="flex w-full min-w-0 items-center justify-between gap-3">
            <span class="text-xl font-bold tracking-tight">{{ __('Taxi') }}</span>
            <span class="rounded-full bg-taxi-ink px-3 py-1 text-xs font-semibold text-white" data-user-role="client">
                {{ __('Client') }}
            </span>
        </div>
    </x-slot:header>

    <div class="space-y-4" data-location-track>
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
    </div>
</x-layouts.app>
