@props([
    'type' => 'info',
    'message' => null,
    'dismissible' => true,
])

@php
    $resolvedType = in_array($type, ['success', 'error', 'warning', 'info'], true) ? $type : 'info';
    $resolvedMessage = $message ?? session($resolvedType);

    $styles = [
        'success' => 'border-taxi-success/30 bg-green-50 text-green-900',
        'error' => 'border-taxi-danger/30 bg-red-50 text-red-900',
        'warning' => 'border-taxi-warning/30 bg-amber-50 text-amber-900',
        'info' => 'border-taxi-border bg-white text-taxi-ink',
    ];
@endphp

@if (filled($resolvedMessage))
    <div
        role="{{ $resolvedType === 'error' ? 'alert' : 'status' }}"
        aria-live="{{ $resolvedType === 'error' ? 'assertive' : 'polite' }}"
        data-flash="{{ $resolvedType }}"
        {{ $attributes->merge(['class' => 'flash flex w-full max-w-full min-w-0 items-start gap-3 rounded-card border px-4 py-3 text-sm '.$styles[$resolvedType]]) }}
    >
        <span class="min-w-0 flex-1 break-words">{{ $resolvedMessage }}</span>

        @if ($dismissible)
            <button
                type="button"
                data-flash-dismiss
                class="touch-target -my-2 -mr-2 inline-flex h-11 w-11 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full hover:bg-black/5"
                aria-label="{{ __('Dismiss') }}"
            >
                <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M6 6l12 12M18 6L6 18" />
                </svg>
            </button>
        @endif
    </div>
@endif
