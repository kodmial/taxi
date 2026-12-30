@props([
    'title' => null,
    'role' => 'passenger',
    'themeColor' => '#FCE000',
    'fullBleed' => false,
    'overlayHeader' => false,
])

@include('components.layouts.app', [
    'title' => $title,
    'role' => $role,
    'themeColor' => $themeColor,
    'fullBleed' => $fullBleed,
    'overlayHeader' => $overlayHeader,
    'header' => $header ?? null,
    'slot' => $slot ?? '',
])
