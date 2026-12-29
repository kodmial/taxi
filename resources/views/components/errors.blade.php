@props([
    'title' => null,
])

@php
    $errorBag = $errors ?? null;
@endphp

@if ($errorBag instanceof \Illuminate\Support\ViewErrorBag && $errorBag->any())
    <div
        role="alert"
        data-validation-errors
        {{ $attributes->merge(['class' => 'flex w-full max-w-full min-w-0 flex-col gap-2 rounded-card border border-taxi-danger/30 bg-red-50 px-4 py-3 text-sm text-red-900']) }}
    >
        <p class="font-semibold">{{ $title ?? __('Please check the highlighted fields.') }}</p>
        <ul class="list-disc space-y-1 pl-5 break-words">
            @foreach ($errorBag->all() as $error)
                <li>{{ $error }}</li>
            @endforeach
        </ul>
    </div>
@endif
