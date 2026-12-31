<x-layouts.app :title="__('Log in')">
    <div class="auth-screen" data-auth-screen="login">
        <div class="card flex min-h-0 flex-1 flex-col p-5 sm:p-6">
            <div class="min-w-0">
                <p class="text-xs font-semibold uppercase tracking-[0.18em] text-taxi-muted">{{ __('Taxi') }}</p>
                <h2 class="mt-1 text-2xl font-bold tracking-tight">{{ __('Log in') }}</h2>
                <p class="mt-2 text-sm text-taxi-muted">
                    {{ __('Sign in to order or accept rides.') }}
                </p>
            </div>

            <form method="POST" action="{{ route('login') }}" class="mt-5 flex min-h-0 flex-1 flex-col gap-3" data-auth-form="login">
                @csrf

                @include('components.errors')

                <div class="space-y-1">
                    <label for="email" class="block text-sm font-medium">{{ __('Email') }}</label>
                    <input
                        id="email"
                        name="email"
                        type="email"
                        value="{{ old('email') }}"
                        required
                        autofocus
                        autocomplete="email"
                        inputmode="email"
                        class="min-h-11 w-full min-w-0 rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
                    >
                </div>

                <div class="space-y-1">
                    <label for="password" class="block text-sm font-medium">{{ __('Password') }}</label>
                    <input
                        id="password"
                        name="password"
                        type="password"
                        required
                        autocomplete="current-password"
                        class="min-h-11 w-full min-w-0 rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
                    >
                </div>

                <label class="flex min-h-11 items-center gap-2 text-sm">
                    <input type="checkbox" name="remember" value="1" class="h-4 w-4">
                    <span>{{ __('Remember me') }}</span>
                </label>

                @error('email')
    <span class="text-sm text-red-600">{{ $message }}</span>
@enderror

@error('password')
    <span class="text-sm text-red-600">{{ $message }}</span>
@enderror

<div class="thumb-footer space-y-3 pt-3">
                    <x-button type="submit" size="lg" class="w-full">{{ __('Log in') }}</x-button>

                    <p class="text-center text-sm text-taxi-muted">
                        {{ __('Do not have an account?') }}
                        <a href="{{ route('register') }}" class="font-semibold text-taxi-ink underline">{{ __('Register') }}</a>
                    </p>
                </div>
            </form>
        </div>
    </div>
</x-layouts.app>
