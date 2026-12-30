<x-layouts.app :title="__('Vehicle profile')" role="driver">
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

    <div class="auth-screen" data-driver-profile-page>
        <div class="card full-height-card flex-1 p-5 sm:p-6">
            <div class="min-w-0">
                <p class="text-xs font-semibold uppercase tracking-[0.18em] text-taxi-muted">{{ __('Taxi driver') }}</p>
                <h2 class="mt-1 text-2xl font-bold tracking-tight">{{ __('Vehicle profile') }}</h2>
                <p class="mt-2 text-sm text-taxi-muted">
                    {{ $profile ? __('Update your car details.') : __('Add your car details to start accepting rides.') }}
                </p>
            </div>

            <form
                method="POST"
                action="{{ route('driver.profile.store') }}"
                class="mt-5 flex min-h-0 flex-1 flex-col gap-4"
                data-driver-profile-form
            >
                @csrf
                <input type="hidden" name="_method" value="{{ $profile ? 'PUT' : 'POST' }}">

                <div class="space-y-1">
                    <label for="car_model" class="block text-sm font-medium">{{ __('Car model') }}</label>
                    <input
                        id="car_model"
                        name="car_model"
                        type="text"
                        value="{{ old('car_model', $profile?->car_model ?? '') }}"
                        required
                        maxlength="50"
                        autocomplete="off"
                        class="min-h-11 w-full min-w-0 rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
                    >
                </div>

                <div class="space-y-1">
                    <label for="car_color" class="block text-sm font-medium">{{ __('Car color') }}</label>
                    <input
                        id="car_color"
                        name="car_color"
                        type="text"
                        value="{{ old('car_color', $profile?->car_color ?? '') }}"
                        required
                        maxlength="30"
                        autocomplete="off"
                        class="min-h-11 w-full min-w-0 rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
                    >
                </div>

                <div class="space-y-1">
                    <label for="car_number" class="block text-sm font-medium">{{ __('Car number') }}</label>
                    <input
                        id="car_number"
                        name="car_number"
                        type="text"
                        value="{{ old('car_number', $profile?->car_number ?? '') }}"
                        required
                        maxlength="20"
                        autocomplete="off"
                        class="min-h-11 w-full min-w-0 rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
                    >
                </div>

                <div class="thumb-footer space-y-3 pt-3">
                    <p class="hidden text-sm font-medium" role="status" aria-live="polite" data-profile-feedback></p>

                    <ul class="hidden list-disc space-y-1 rounded-card border border-taxi-danger/30 bg-red-50 px-4 py-3 pl-8 text-sm text-red-900" role="alert" data-profile-errors></ul>

                    <x-button type="submit" size="lg" class="w-full">
                        {{ $profile ? __('Update profile') : __('Save profile') }}
                    </x-button>

                    <x-button as="a" href="{{ route('driver.home') }}" variant="secondary" class="w-full">
                        {{ __('Back') }}
                    </x-button>
                </div>
            </form>
        </div>
    </div>
</x-layouts.app>
