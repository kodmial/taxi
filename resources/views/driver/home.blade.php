@php
    $isOnline = (bool) auth()->user()->fresh()->is_online;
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

    <div class="space-y-4" data-location-track>
        <p class="text-sm text-taxi-danger" data-location-error role="alert" hidden></p>

        <x-card padding="sm">
            <x-map height="h-64" />
        </x-card>

        <x-card padding="lg">
            <h2 class="text-2xl font-bold tracking-tight">{{ __('Driver area') }}</h2>
            <p class="mt-2 text-sm text-taxi-muted">
                {{ __('Go online to see available ride requests.') }}
            </p>

            <div class="mt-5 space-y-3" data-driver-online-panel>
                <p
                    class="text-sm font-semibold"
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
                    @if ($isOnline) hidden @endif
                >
                    @csrf
                    <x-button type="submit" class="w-full">{{ __('Go online') }}</x-button>
                </form>

                <form
                    method="POST"
                    action="{{ route('driver.offline') }}"
                    data-driver-online-form="offline"
                    @if (! $isOnline) hidden @endif
                >
                    @csrf
                    <x-button type="submit" variant="secondary" class="w-full">{{ __('Go offline') }}</x-button>
                </form>
            </div>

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
