@props([
    'title' => null,
    'role' => 'passenger',
    'themeColor' => '#FCE000',
])

@include('components.layouts.app', [
    'title' => $title,
    'role' => $role,
    'themeColor' => $themeColor,
    'header' => $header ?? null,
    'slot' => $slot ?? '',
])
