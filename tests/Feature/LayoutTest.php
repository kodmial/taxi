<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\Blade;
use Illuminate\Support\Facades\View;
use Illuminate\Support\MessageBag;
use Illuminate\Support\ViewErrorBag;
use Tests\TestCase;

class LayoutTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
    }

    public function test_layout_renders_mobile_shell_for_passenger_and_driver_roles(): void
    {
        $this->startSession();

        foreach (['passenger', 'driver'] as $role) {
            $html = Blade::render(<<<'BLADE'
<x-layouts.app :title="$title" :role="$role">
    <x-slot:header>
        <span data-test-header>Custom header</span>
    </x-slot:header>
    <p data-test-content>Screen content</p>
</x-layouts.app>
BLADE, [
                'title' => 'Ride '.$role,
                'role' => $role,
            ]);

            $appName = config('app.name');

            $this->assertStringContainsString(
                '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
                $html,
            );
            $this->assertMatchesRegularExpression('/<meta name="csrf-token" content="[^"]+">/', $html);
            $this->assertStringContainsString(
                '<meta name="theme-color" content="#FCE000">',
                $html,
            );
            $this->assertStringContainsString('<title>Ride '.$role.' — '.$appName.'</title>', $html);
            $this->assertStringContainsString('data-role="'.$role.'"', $html);
            $this->assertStringContainsString('overflow-x-hidden', $html);
            $this->assertStringContainsString('safe-x', $html);
            $this->assertStringContainsString('safe-top', $html);
            $this->assertStringContainsString('pb-safe', $html);
            $this->assertStringContainsString('href="#main-content"', $html);
            $this->assertStringContainsString('id="main-content"', $html);
            $this->assertStringContainsString('data-test-header', $html);
            $this->assertStringContainsString('data-test-content', $html);
        }
    }

    public function test_layout_supports_title_without_a_custom_header(): void
    {
        $html = Blade::render('<x-layouts.app title="Profile"><p>Body</p></x-layouts.app>');

        $this->assertStringContainsString('<title>Profile — '.config('app.name').'</title>', $html);
        $this->assertStringContainsString('data-layout-header', $html);
        $this->assertStringContainsString('>Profile</h1>', $html);
        $this->assertStringContainsString('<p>Body</p>', $html);
    }

    public function test_layout_forwards_attributes_to_the_body_and_supports_header_attribute(): void
    {
        $html = Blade::render(
            '<x-layouts.app title="Ride" class="custom-shell" data-test-layout header="Plain header"><p>Body</p></x-layouts.app>'
        );

        $this->assertStringContainsString('data-test-layout', $html);
        $this->assertStringContainsString('custom-shell', $html);
        $this->assertStringContainsString('data-role="passenger"', $html);
        $this->assertStringContainsString('Plain header', $html);
        $this->assertDoesNotMatchRegularExpression('/<body[^>]*header="/s', $html);
    }

    public function test_layout_can_be_used_with_blade_inheritance(): void
    {
        $html = Blade::render(<<<'BLADE'
@extends('layouts.app')

@section('title', 'Section title')

@section('header')
    <span data-section-header>Section header</span>
@endsection

@section('content')
    <p data-section-content>Section content</p>
@endsection
BLADE);

        $this->assertStringContainsString('<title>Section title — '.config('app.name').'</title>', $html);
        $this->assertStringContainsString('data-section-header', $html);
        $this->assertStringContainsString('data-section-content', $html);
    }

    public function test_layout_renders_flash_messages_and_validation_errors(): void
    {
        $response = $this->withSession([
            'success' => 'Ride saved successfully.',
            'info' => 'Driver is nearby.',
            'warning' => 'Driver arrival time changed.',
            'error' => 'Payment failed.',
        ])->get('/');

        $response->assertOk()
            ->assertSee('Ride saved successfully.')
            ->assertSee('Driver is nearby.')
            ->assertSee('Driver arrival time changed.')
            ->assertSee('Payment failed.');

        $errors = (new ViewErrorBag)->put('default', new MessageBag([
            'phone' => ['The phone field is required.'],
        ]));
        View::share('errors', $errors);

        $html = Blade::render('<x-layouts.app title="Form"><p>Body</p></x-layouts.app>');

        $this->assertStringContainsString('The phone field is required.', $html);
        $this->assertStringContainsString('data-validation-errors', $html);
        $this->assertStringContainsString('role="alert"', $html);
    }

    public function test_welcome_page_uses_the_mobile_layout_and_sheet(): void
    {
        $response = $this->get('/');

        $response->assertOk()
            ->assertSee('name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"', false)
            ->assertSee('name="csrf-token"', false)
            ->assertSee('data-role="passenger"', false)
            ->assertSee('id="main-content"', false)
            ->assertSee('id="order-sheet"', false)
            ->assertSee('data-sheet-toggle="order-sheet"', false);
    }

    public function test_mobile_styles_define_safe_areas_touch_targets_and_no_horizontal_overflow(): void
    {
        $css = file_get_contents(resource_path('css/app.css'));

        $this->assertStringContainsString('env(safe-area-inset-top', $css);
        $this->assertStringContainsString('env(safe-area-inset-right', $css);
        $this->assertStringContainsString('env(safe-area-inset-bottom', $css);
        $this->assertStringContainsString('env(safe-area-inset-left', $css);
        $this->assertStringContainsString('overflow-x: hidden', $css);
        $this->assertStringContainsString('min-height: 44px', $css);
        $this->assertStringContainsString('min-width: 44px', $css);
        $this->assertStringContainsString('--color-taxi-yellow: #fce000', $css);
        $this->assertStringContainsString('--radius-card: 1rem', $css);
        $this->assertStringContainsString('--radius-sheet: 1.5rem', $css);
        $this->assertStringContainsString('--shadow-card:', $css);
        $this->assertStringContainsString('--shadow-sheet:', $css);
    }
}
