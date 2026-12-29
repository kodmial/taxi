<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\Blade;
use Tests\TestCase;

class ComponentsTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
    }

    public function test_button_component_renders_accessible_touch_targets_and_variants(): void
    {
        $primary = Blade::render('<x-button>Book a ride</x-button>');

        $this->assertStringContainsString('<button', $primary);
        $this->assertStringContainsString('type="button"', $primary);
        $this->assertStringContainsString('Book a ride', $primary);
        $this->assertStringContainsString('touch-target', $primary);
        $this->assertStringContainsString('min-h-11', $primary);
        $this->assertStringContainsString('min-w-11', $primary);
        $this->assertStringContainsString('bg-taxi-yellow', $primary);

        $danger = Blade::render('<x-button variant="danger" type="submit" disabled>Delete</x-button>');

        $this->assertStringContainsString('type="submit"', $danger);
        $this->assertStringContainsString('bg-taxi-danger', $danger);
        $this->assertMatchesRegularExpression('/<button[^>]*\bdisabled\b/s', $danger);

        $link = Blade::render('<x-button as="a" href="/trips" variant="secondary">Trips</x-button>');

        $this->assertStringContainsString('<a', $link);
        $this->assertStringContainsString('href="/trips"', $link);
        $this->assertStringContainsString('bg-taxi-surface', $link);
        $this->assertStringNotContainsString('type="button"', $link);
    }

    public function test_card_component_renders_header_body_footer_and_custom_tag(): void
    {
        $html = Blade::render(<<<'BLADE'
<x-card as="article" padding="lg">
    <x-slot:header>
        <h2>Tariff</h2>
    </x-slot:header>
    <p>Comfort class</p>
    <x-slot:footer>
        <span>From 500 ₽</span>
    </x-slot:footer>
</x-card>
BLADE);

        $this->assertStringContainsString('<article', $html);
        $this->assertStringContainsString('rounded-card', $html);
        $this->assertStringContainsString('bg-taxi-surface', $html);
        $this->assertStringContainsString('p-6', $html);
        $this->assertStringContainsString('<h2>Tariff</h2>', $html);
        $this->assertStringContainsString('<p>Comfort class</p>', $html);
        $this->assertStringContainsString('From 500 ₽', $html);
    }

    public function test_sheet_component_renders_dialog_handle_slots_and_close_target(): void
    {
        $closed = Blade::render(<<<'BLADE'
<x-sheet id="tariff-sheet" title="Choose tariff">
    <p>Sheet body</p>
    <x-slot:footer>
        <button type="button">Confirm</button>
    </x-slot:footer>
</x-sheet>
BLADE);

        $this->assertStringContainsString('id="tariff-sheet"', $closed);
        $this->assertStringContainsString('data-sheet', $closed);
        $this->assertStringContainsString('role="dialog"', $closed);
        $this->assertStringContainsString('aria-modal="true"', $closed);
        $this->assertStringContainsString('aria-hidden="true"', $closed);
        $this->assertStringContainsString('aria-labelledby="tariff-sheet-title"', $closed);
        $this->assertStringContainsString('id="tariff-sheet-title"', $closed);
        $this->assertStringContainsString('Choose tariff', $closed);
        $this->assertStringContainsString('Sheet body', $closed);
        $this->assertStringContainsString('Confirm', $closed);
        $this->assertStringContainsString('safe-bottom', $closed);
        $this->assertStringContainsString('rounded-t-sheet', $closed);
        $this->assertStringContainsString('aria-label="Close"', $closed);
        $this->assertStringContainsString('min-h-11', $closed);
        $this->assertStringContainsString('min-w-11', $closed);
        $this->assertMatchesRegularExpression('/\shidden(?=[\s>])/', $this->sheetOpeningTag($closed, 'tariff-sheet'));

        $open = Blade::render('<x-sheet id="open-sheet" title="Open sheet" :open="true">Body</x-sheet>');

        $this->assertStringContainsString('aria-hidden="false"', $open);
        $this->assertDoesNotMatchRegularExpression('/\shidden(?=[\s>])/', $this->sheetOpeningTag($open, 'open-sheet'));

        $static = Blade::render('<x-sheet id="static-sheet" title="Static sheet" :dismissible="false">Body</x-sheet>');

        $this->assertStringContainsString('data-sheet-dismissible="false"', $static);
        $this->assertStringNotContainsString('data-sheet-close', $static);
        $this->assertStringNotContainsString('aria-label="Close"', $static);
    }

    private function sheetOpeningTag(string $html, string $id): string
    {
        $this->assertMatchesRegularExpression('/<div[^>]*id="'.preg_quote($id, '/').'"[^>]*>/s', $html);

        preg_match('/<div[^>]*id="'.preg_quote($id, '/').'"[^>]*>/s', $html, $matches);

        return $matches[0];
    }

    public function test_flash_component_renders_success_error_and_dismiss_control(): void
    {
        $success = Blade::render('<x-flash type="success" message="Saved." />');

        $this->assertStringContainsString('role="status"', $success);
        $this->assertStringContainsString('data-flash="success"', $success);
        $this->assertStringContainsString('Saved.', $success);
        $this->assertStringContainsString('aria-label="Dismiss"', $success);
        $this->assertStringContainsString('min-h-11', $success);

        $error = Blade::render('<x-flash type="error" message="Something went wrong." />');

        $this->assertStringContainsString('role="alert"', $error);
        $this->assertStringContainsString('aria-live="assertive"', $error);
        $this->assertStringContainsString('Something went wrong.', $error);

        $empty = Blade::render('<x-flash type="info" :message="null" :dismissible="false" />');

        $this->assertSame('', trim($empty));
    }

    public function test_errors_component_renders_validation_errors(): void
    {
        $this->withViewErrors([
            'phone' => ['The phone field is required.'],
            'address' => ['The address field is required.'],
        ]);

        $html = Blade::render('<x-errors />');

        $this->assertStringContainsString('role="alert"', $html);
        $this->assertStringContainsString('data-validation-errors', $html);
        $this->assertStringContainsString('The phone field is required.', $html);
        $this->assertStringContainsString('The address field is required.', $html);

        $this->withViewErrors([]);

        $empty = Blade::render('<x-errors />');

        $this->assertSame('', trim($empty));
    }

    public function test_csrf_component_renders_a_hidden_token_input(): void
    {
        $this->startSession();

        $html = Blade::render('<x-csrf />');

        $this->assertMatchesRegularExpression(
            '/<input type="hidden" name="_token" value="[^"]+" autocomplete="off">/',
            $html,
        );
    }

    public function test_sheet_javascript_wires_toggle_close_escape_and_flash_dismissal(): void
    {
        $js = file_get_contents(resource_path('js/app.js'));

        $this->assertStringContainsString('data-sheet-toggle', $js);
        $this->assertStringContainsString('data-sheet-close', $js);
        $this->assertStringContainsString('data-flash-dismiss', $js);
        $this->assertStringContainsString('data-sheet-dismissible', $js);
        $this->assertStringContainsString("event.key === 'Escape'", $js);
    }
}
