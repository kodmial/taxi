<x-layouts.app :title="__('Log in')">
    <div class="space-y-4">
        <x-card padding="lg">
            <h2 class="text-2xl font-bold tracking-tight">{{ __('Log in') }}</h2>
            <p class="mt-2 text-sm text-taxi-muted">
                {{ __('Sign in to order or accept rides.') }}
            </p>

            <form method="POST" action="{{ route('login') }}" class="mt-5 space-y-4" data-auth-form="login">
                @csrf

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
                        class="w-full rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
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
                        class="w-full rounded-control border border-taxi-border bg-white px-3 py-2 text-base"
                    >
                </div>

                <label class="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="remember" value="1" class="h-4 w-4">
                    <span>{{ __('Remember me') }}</span>
                </label>

                <x-button type="submit" class="w-full">{{ __('Log in') }}</x-button>

                <p class="text-center text-sm text-taxi-muted">
                    {{ __('Do not have an account?') }}
                    <a href="{{ route('register') }}" class="font-semibold text-taxi-ink underline">{{ __('Register') }}</a>
                </p>
            </form>
        </x-card>
    </div>
</x-layouts.app>
