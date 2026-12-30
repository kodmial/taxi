<x-layouts.app :title="__('Driver')" role="driver">
    <x-slot:header>
        <div class="flex w-full min-w-0 items-center justify-between gap-3">
            <span class="text-xl font-bold tracking-tight">{{ __('Taxi') }}</span>
            <span class="rounded-full bg-taxi-ink px-3 py-1 text-xs font-semibold text-white" data-user-role="driver">
                {{ __('Driver') }}
            </span>
        </div>
    </x-slot:header>

    <div class="space-y-4" data-location-track>
        <x-card padding="lg">
            <h2 class="text-2xl font-bold tracking-tight">{{ __('Driver area') }}</h2>
            <p class="mt-2 text-sm text-taxi-muted">
                {{ __('Go online to see available ride requests.') }}
            </p>

            <div class="mt-5 space-y-3">
                <x-button as="a" href="{{ route('driver.profile.show') }}" variant="secondary" class="w-full">
                    {{ __('Vehicle profile') }}
                </x-button>

                <form method="POST" action="{{ route('logout') }}">
                    @csrf
                    <x-button type="submit" variant="secondary" class="w-full">{{ __('Log out') }}</x-button>
                </form>
            </div>
        </x-card>
    </div>
</x-layouts.app>
