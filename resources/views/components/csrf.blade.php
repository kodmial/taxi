@props([
    'name' => '_token',
])

<input type="hidden" name="{{ $name }}" value="{{ csrf_token() }}" autocomplete="off">
