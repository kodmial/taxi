<x-layouts.app :title="__('Create account')">
    <div class="space-y-4">
        <x-card padding="lg">
            <h2 class="text-2xl font-bold tracking-tight">{{ __('Create account') }}</h2>
            <p class="mt-2 text-sm text-taxi-muted">
                {{ __('Register as a client or a driver.') }}
            </p>

            <form method="POST" action="{{ route('register') }}" class="mt-5 space-y-4" data-auth-form="register">
                @csrf

                <div class="space-y-1">
                    <label for="name" class="block text-sm font-medium">{{ __('Name') }}</label>
                    <input
                        id="name"
                        name="name"
                        type="text"
                        value="{{ old('name') }}"
                        required
                        autofocus
                        autocomplete="name"
                        class="w-full rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
                    >
                </div>

                <div class="space-y-1">
                    <label for="email" class="block text-sm font-medium">{{ __('Email') }}</label>
                    <input
                        id="email"
                        name="email"
                        type="email"
                        value="{{ old('email') }}"
                        required
                        autocomplete="email"
                        inputmode="email"
                        class="w-full rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
                    >
                </div>

                <div class="space-y-1">
                    <label for="role" class="block text-sm font-medium">{{ __('Role') }}</label>
                    <select
                        id="role"
                        name="role"
                        required
                        class="w-full rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
                    >
                        <option value="client" @selected(old('role', 'client') === 'client')>{{ __('Client') }}</option>
                        <option value="driver" @selected(old('role') === 'driver')>{{ __('Driver') }}</option>
                    </select>
                </div>

                <div class="space-y-1">
                    <label for="password" class="block text-sm font-medium">{{ __('Password') }}</label>
                    <input
                        id="password"
                        name="password"
                        type="password"
                        required
                        minlength="8"
                        autocomplete="new-password"
                        class="w-full rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
                    >
                </div>

                <div class="space-y-1">
                    <label for="password_confirmation" class="block text-sm font-medium">{{ __('Confirm password') }}</label>
                    <input
                        id="password_confirmation"
                        name="password_confirmation"
                        type="password"
                        required
                        minlength="8"
                        autocomplete="new-password"
                        class="w-full rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
                    >
                </div>

                <x-button type="submit" class="w-full">{{ __('Register') }}</x-button>

                <p class="text-center text-sm text-taxi-muted">
                    {{ __('Already have an account?') }}
                    <a href="{{ route('login') }}" class="font-semibold text-taxi-ink underline">{{ __('Log in') }}</a>
                </p>
            </form>
        </x-card>
    </div>
</x-layouts.app>
