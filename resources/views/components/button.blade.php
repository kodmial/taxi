@props([
    'as' => 'button',
    'variant' => 'primary',
    'size' => 'md',
    'type' => 'button',
    'href' => null,
    'disabled' => false,
])

@php
    $variants = [
        'primary' => 'bg-taxi-yellow text-taxi-ink hover:bg-taxi-yellow-hover active:bg-taxi-yellow-active border border-transparent',
        'secondary' => 'bg-taxi-surface text-taxi-ink border border-taxi-border hover:bg-neutral-50 active:bg-neutral-100',
        'ghost' => 'bg-transparent text-taxi-ink border border-transparent hover:bg-black/5 active:bg-black/10',
        'danger' => 'bg-taxi-danger text-white border border-transparent hover:bg-red-600 active:bg-red-700',
    ];

    $sizes = [
        'sm' => 'min-h-11 min-w-11 px-3 py-2 text-sm',
        'md' => 'min-h-11 min-w-11 px-4 py-2.5 text-base',
        'lg' => 'min-h-13 min-w-13 px-5 py-3 text-base',
        'icon' => 'h-11 w-11 min-h-11 min-w-11 p-0 text-lg',
    ];

    $resolvedVariant = array_key_exists($variant, $variants) ? $variant : 'primary';
    $resolvedSize = array_key_exists($size, $sizes) ? $size : 'md';
    $isDisabled = (bool) $disabled;
    $isLink = $as === 'a' || $as === 'link';
    $tag = $isLink ? 'a' : 'button';

    $classes = implode(' ', array_filter([
        'btn touch-target inline-flex items-center justify-center gap-2 rounded-control font-semibold no-underline transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-taxi-ink focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-55',
        $variants[$resolvedVariant],
        $sizes[$resolvedSize],
    ]));
@endphp

@if ($isLink)
    <a
        @if (! $isDisabled && filled($href)) href="{{ $href }}" @endif
        @if ($isDisabled) aria-disabled="true" tabindex="-1" @endif
        {{ $attributes->merge([
            'class' => $classes.($isDisabled ? ' pointer-events-none' : ''),
        ]) }}
    >{{ $slot }}</a>
@else
    <button
        type="{{ $type }}"
        @disabled($isDisabled)
        {{ $attributes->merge(['class' => $classes, 'data-variant' => $resolvedVariant]) }}
    >{{ $slot }}</button>
@endif
