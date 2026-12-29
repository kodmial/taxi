@props([
    'id' => null,
    'title' => null,
    'open' => false,
    'dismissible' => true,
])

@php
    $sheetId = $id ?: 'sheet-'.\Illuminate\Support\Str::uuid();
    $titleId = $sheetId.'-title';
    $isOpen = (bool) $open;
    $hasFooter = isset($footer);
@endphp

<div
    id="{{ $sheetId }}"
    data-sheet
    class="bottom-sheet fixed inset-0 z-50 w-full max-w-full {{ $isOpen ? '' : 'hidden' }}"
    role="dialog"
    aria-modal="true"
    aria-hidden="{{ $isOpen ? 'false' : 'true' }}"
    data-sheet-dismissible="{{ $dismissible ? 'true' : 'false' }}"
    @if ($title) aria-labelledby="{{ $titleId }}" @endif
    @unless ($isOpen) hidden @endunless
    tabindex="-1"
>
    <div @if ($dismissible) data-sheet-close @endif class="absolute inset-0 h-full w-full bg-black/40" aria-hidden="true"></div>

    <div class="bottom-sheet__panel absolute inset-x-0 bottom-0 mx-auto flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-sheet bg-taxi-surface shadow-sheet {{ $hasFooter ? '' : 'safe-bottom' }}">
        <div class="flex shrink-0 justify-center pt-2 pb-1">
            <span class="h-1.5 w-10 rounded-full bg-neutral-300" aria-hidden="true"></span>
        </div>

        <div class="flex shrink-0 items-start justify-between gap-3 px-4 pb-2">
            @if ($title)
                <h2 id="{{ $titleId }}" class="min-w-0 flex-1 break-words text-xl font-semibold text-taxi-ink">{{ $title }}</h2>
            @else
                <span aria-hidden="true"></span>
            @endif

            @if ($dismissible)
                <button
                    type="button"
                    data-sheet-close
                    class="touch-target inline-flex h-11 w-11 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-taxi-ink hover:bg-black/5"
                    aria-label="{{ __('Close') }}"
                >
                    <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M6 6l12 12M18 6L6 18" />
                    </svg>
                </button>
            @endif
        </div>

        <div class="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-4 pb-4">
            {{ $slot }}
        </div>

        @if ($hasFooter)
            <div class="shrink-0 border-t border-taxi-border px-4 py-3 safe-bottom">
                {{ $footer }}
            </div>
        @endif
    </div>
</div>
