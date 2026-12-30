<x-layouts.app :title="__('Active order')" role="client">
    <x-slot:header>
        <div class="flex w-full min-w-0 items-center justify-between gap-3">
            <span class="text-xl font-bold tracking-tight">{{ __('Taxi') }}</span>
            <span class="rounded-full bg-taxi-ink px-3 py-1 text-xs font-semibold text-white" data-user-role="client">
                {{ __('Client') }}
            </span>
        </div>
    </x-slot:header>

    <div class="min-w-0 max-w-full space-y-4" data-client-active-order-page>
        <x-card padding="lg">
            <h2 class="text-2xl font-bold tracking-tight">{{ __('Active order') }}</h2>
            <p class="mt-2 text-sm text-taxi-muted" data-client-active-order-placeholder>
                {{ __('Active order details will appear here.') }}
            </p>

            <div class="mt-5 space-y-3">
                <form method="POST" action="{{ route('logout') }}">
                    @csrf
                    <x-button type="submit" variant="secondary" class="w-full">{{ __('Log out') }}</x-button>
                </form>
            </div>
        </x-card>
    </div>
</x-layouts.app>
