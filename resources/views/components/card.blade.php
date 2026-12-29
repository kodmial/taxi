@props([
    'as' => 'div',
    'padding' => 'md',
])

@php
    $paddings = [
        'none' => 'p-0',
        'sm' => 'p-3',
        'md' => 'p-4',
        'lg' => 'p-6',
    ];

    $tag = in_array($as, ['article', 'section', 'div', 'li'], true) ? $as : 'div';
    $resolvedPadding = array_key_exists($padding, $paddings) ? $padding : 'md';
    $classes = 'card min-w-0 max-w-full overflow-hidden rounded-card bg-taxi-surface text-taxi-ink shadow-card '.$paddings[$resolvedPadding];
@endphp

<{{ $tag }} {{ $attributes->merge(['class' => $classes]) }}>
    @isset($header)
        <div class="mb-3 flex min-w-0 items-start justify-between gap-3">
            {{ $header }}
        </div>
    @endisset

    <div class="min-w-0 break-words">
        {{ $slot }}
    </div>

    @isset($footer)
        <div class="mt-4 border-t border-taxi-border pt-3">
            {{ $footer }}
        </div>
    @endisset
</{{ $tag }}>
