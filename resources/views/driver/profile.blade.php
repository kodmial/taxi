<x-layouts.app :title="__('Vehicle profile')" role="driver">
    <x-slot:header>
        <div class="flex w-full min-w-0 items-center justify-between gap-3">
            <span class="text-xl font-bold tracking-tight">{{ __('Taxi') }}</span>
            <span class="rounded-full bg-taxi-ink px-3 py-1 text-xs font-semibold text-white" data-user-role="driver">
                {{ __('Driver') }}
            </span>
        </div>
    </x-slot:header>

    <div class="space-y-4">
        <x-card padding="lg">
            <h2 class="text-2xl font-bold tracking-tight">{{ __('Vehicle profile') }}</h2>
            <p class="mt-2 text-sm text-taxi-muted">
                {{ $profile ? __('Update your car details.') : __('Add your car details to start accepting rides.') }}
            </p>

            <form
                method="POST"
                action="{{ route('driver.profile.store') }}"
                class="mt-5 space-y-4"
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
                        class="w-full rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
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
                        class="w-full rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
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
                        class="w-full rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
                    >
                </div>

                <p class="hidden text-sm font-medium" role="status" aria-live="polite" data-profile-feedback></p>

                <ul class="hidden list-disc space-y-1 rounded-card border border-taxi-danger/30 bg-red-50 px-4 py-3 pl-8 text-sm text-red-900" role="alert" data-profile-errors></ul>

                <x-button type="submit" class="w-full">
                    {{ $profile ? __('Update profile') : __('Save profile') }}
                </x-button>
            </form>

            <x-button as="a" href="{{ route('driver.home') }}" variant="secondary" class="mt-3 w-full">
                {{ __('Back') }}
            </x-button>
        </x-card>
    </div>
</x-layouts.app>
