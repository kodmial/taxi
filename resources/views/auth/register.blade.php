<x-layouts.app :title="__('Create account')">
    <div class="auth-screen" data-auth-screen="register">
        <div class="card flex min-h-0 flex-1 flex-col p-5 sm:p-6">
            <div class="min-w-0">
                <p class="text-xs font-semibold uppercase tracking-[0.18em] text-taxi-muted">{{ __('Taxi') }}</p>
                <h2 class="mt-1 text-2xl font-bold tracking-tight">{{ __('Create account') }}</h2>
                <p class="mt-1 text-sm text-taxi-muted">
                    {{ __('Register as a client or a driver.') }}
                </p>
            </div>

            <form method="POST" action="{{ route('register') }}" class="mt-4 flex min-h-0 flex-1 flex-col gap-3" data-auth-form="register">
                @csrf

                @include('components.errors')

                <div class="space-y-1">
                    <label for="name" class="block text-xs font-medium">{{ __('Name') }}</label>
                    <input
                        id="name"
                        name="name"
                        type="text"
                        value="{{ old('name') }}"
                        required
                        autofocus
                        autocomplete="name"
                        class="min-h-11 w-full min-w-0 rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
                    >
                    @error('name')
                        <span class="text-sm text-red-600">{{ $message }}</span>
                    @enderror
                </div>

                <div class="space-y-1">
                    <label for="email" class="block text-xs font-medium">{{ __('Email') }}</label>
                    <input
                        id="email"
                        name="email"
                        type="email"
                        value="{{ old('email') }}"
                        required
                        autocomplete="email"
                        inputmode="email"
                        class="min-h-11 w-full min-w-0 rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
                    >
                    @error('email')
                        <span class="text-sm text-red-600">{{ $message }}</span>
                    @enderror
                </div>

                <div class="space-y-1">
                    <label for="role" class="block text-xs font-medium">{{ __('Role') }}</label>
                    <select
                        id="role"
                        name="role"
                        required
                        class="min-h-11 w-full min-w-0 rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
                    >
                        <option value="client" @selected(old('role', 'client') === 'client')>{{ __('Client') }}</option>
                        <option value="driver" @selected(old('role') === 'driver')>{{ __('Driver') }}</option>
                    </select>
                    @error('role')
                        <span class="text-sm text-red-600">{{ $message }}</span>
                    @enderror
                </div>

                <div class="space-y-1">
                    <label for="password" class="block text-xs font-medium">{{ __('Password') }}</label>
                    <input
                        id="password"
                        name="password"
                        type="password"
                        required
                        minlength="8"
                        autocomplete="new-password"
                        class="min-h-11 w-full min-w-0 rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
                    >
                    @error('password')
                        <span class="text-sm text-red-600">{{ $message }}</span>
                    @enderror
                </div>

                <div class="space-y-1">
                    <label for="password_confirmation" class="block text-xs font-medium">{{ __('Confirm password') }}</label>
                    <input
                        id="password_confirmation"
                        name="password_confirmation"
                        type="password"
                        required
                        minlength="8"
                        autocomplete="new-password"
                        class="min-h-11 w-full min-w-0 rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
                    >
                    @error('password_confirmation')
                        <span class="text-sm text-red-600">{{ $message }}</span>
                    @enderror
                </div>

                <div class="thumb-footer space-y-2 pt-2">
                    <x-button type="submit" size="lg" class="w-full">{{ __('Register') }}</x-button>

                    <p class="text-center text-sm text-taxi-muted">
                        {{ __('Already have an account?') }}
                        <a href="{{ route('login') }}" class="font-semibold text-taxi-ink underline">{{ __('Log in') }}</a>
                    </p>
                </div>
            </form>
        </div>
    </div>
</x-layouts.app>
