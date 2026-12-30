<?php

namespace Tests\Unit;

use PHPUnit\Framework\TestCase;
use Symfony\Component\Process\Process;

class SmokeWorkflowTest extends TestCase
{
    private string $root;

    protected function setUp(): void
    {
        parent::setUp();
        $this->root = dirname(__DIR__, 2);
    }

    public function test_workflow_is_manual_with_optional_base_url_and_can_consume_hosting_outputs(): void
    {
        $workflow = $this->read('.github/workflows/smoke.yml');

        $this->assertMatchesRegularExpression('/^name: Smoke test temporary hosting$/m', $workflow);
        $this->assertMatchesRegularExpression('/^on:\n  workflow_dispatch:/m', $workflow);
        $this->assertMatchesRegularExpression('/^  workflow_call:/m', $workflow);
        $this->assertMatchesRegularExpression('/^      base_url:\n        description: .+\n        required: false\n        default: \'\'$/m', $workflow);
        $this->assertStringNotContainsString('required: true', $workflow);
        $this->assertStringContainsString('hosting_run_id:', $workflow);
        $this->assertStringContainsString('step_summary:', $workflow);
        $this->assertStringContainsString('tunnel-url.txt', $workflow);
        $this->assertStringContainsString('tunnel-url', $workflow);
        $this->assertStringContainsString('[.jobs[].outputs.base_url // empty]', $workflow);
        $this->assertStringContainsString('scripts/smoke-check.mjs --extract-url', $workflow);
        $this->assertStringContainsString('base_url: ${{ steps.resolve.outputs.base_url }}', $workflow);
        $this->assertStringContainsString('value: ${{ jobs.smoke.outputs.base_url }}', $workflow);
        $this->assertStringContainsString('node scripts/smoke-check.mjs --base-url "$BASE_URL"', $workflow);
        $this->assertStringContainsString('for attempt in $(seq 1 5); do', $workflow);
        $this->assertStringContainsString('sleep 15', $workflow);
        $this->assertStringContainsString('actions: read', $workflow);
        $this->assertStringContainsString('contents: read', $workflow);
    }

    public function test_workflow_yaml_parses_and_shell_blocks_pass_syntax_check(): void
    {
        $path = $this->root.'/.github/workflows/smoke.yml';
        $parse = new Process([
            'ruby',
            '-ryaml',
            '-rjson',
            '-e',
            'puts JSON.generate(YAML.load_file(ARGV[0]))',
            $path,
        ]);
        $parse->mustRun();

        $workflow = json_decode($parse->getOutput(), true, 512, JSON_THROW_ON_ERROR);

        $this->assertSame('Smoke test temporary hosting', $workflow['name']);
        $this->assertSame('ubuntu-latest', $workflow['jobs']['smoke']['runs-on']);
        $this->assertSame(
            ['Checkout', 'Setup Node.js', 'Resolve public URL', 'Run smoke checks with mobile User-Agent'],
            array_column($workflow['jobs']['smoke']['steps'], 'name')
        );

        $checked = 0;
        foreach ($workflow['jobs']['smoke']['steps'] as $step) {
            if (! isset($step['run'])) {
                continue;
            }

            $syntax = new Process(['bash', '-n']);
            $syntax->setInput($step['run']);
            $syntax->mustRun();
            $checked++;
        }

        $this->assertGreaterThanOrEqual(2, $checked);
    }

    public function test_script_uses_mobile_user_agent_and_covers_required_public_routes(): void
    {
        $script = $this->read('scripts/smoke-check.mjs');

        $this->assertStringContainsString('Mozilla/5.0 (Linux; Android 14; Pixel 8)', $script);
        $this->assertStringContainsString("'User-Agent': MOBILE_USER_AGENT", $script);
        $this->assertStringContainsString("'X-Pinggy-No-Screen': 'true'", $script);
        $this->assertStringContainsString("get('health', '/health'", $script);
        $this->assertStringContainsString("get('root', '/'", $script);
        $this->assertStringContainsString("get('login', '/login'", $script);
        $this->assertStringContainsString("get('register', '/register'", $script);
        $this->assertStringContainsString('build\\/assets\\/', $script);
        $this->assertStringContainsString('viewport', $script);
        $this->assertStringContainsString('<!doctype html>', $script);
        $this->assertStringContainsString('SHELL_MARKERS', $script);
        $this->assertStringContainsString('tunnel-url', $script);
        $this->assertStringContainsString('AbortController', $script);
        $this->assertStringContainsString('GITHUB_STEP_SUMMARY', $script);
        $this->assertStringContainsString('process.exitCode = 1', $script);
        $this->assertStringContainsString('expected HTTP', $script);
        $this->assertStringContainsString('body:', $script);
    }

    public function test_readme_documents_smoke_workflow_and_local_usage(): void
    {
        $readme = $this->read('README.md');

        $this->assertStringContainsString('## Smoke test (GitHub Actions)', $readme);
        $this->assertStringContainsString('Smoke test temporary hosting', $readme);
        $this->assertStringContainsString('node scripts/smoke-check.mjs --base-url', $readme);
        $this->assertStringContainsString('hosting_run_id', $readme);
        $this->assertStringContainsString('PWA', $readme);
        $this->assertStringContainsString('#42', $readme);
    }

    public function test_javascript_smoke_test_file_exists_and_exercises_the_script(): void
    {
        $test = $this->read('resources/js/smoke-check.test.js');

        $this->assertStringContainsString("from '../../scripts/smoke-check.mjs'", $test);
        $this->assertStringContainsString("describe('smoke-check'", $test);
        $this->assertStringContainsString('runSmokeChecks', $test);
        $this->assertStringContainsString('rejects.toThrow', $test);
    }

    private function read(string $relativePath): string
    {
        $contents = file_get_contents($this->root.'/'.$relativePath);
        $this->assertIsString($contents, $relativePath);

        return $contents;
    }
}
