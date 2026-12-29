<?php

namespace Tests\Unit;

use PHPUnit\Framework\TestCase;

class CoverageConfigurationTest extends TestCase
{
    private string $root;

    protected function setUp(): void
    {
        parent::setUp();
        $this->root = dirname(__DIR__, 2);
    }

    public function test_ci_workflow_runs_independent_php_and_js_coverage_gates_with_pcov(): void
    {
        $ci = $this->read('.github/workflows/ci.yml');

        $this->assertStringContainsString('php_coverage: pcov', $ci);
        $this->assertMatchesRegularExpression('/^\s+coverage: pcov$/m', $ci);
        $this->assertStringContainsString(
            'php artisan test --coverage --min=80 --coverage-clover=coverage/php/clover.xml --coverage-html=coverage/php/html',
            $ci
        );
        $this->assertStringContainsString('npm run test:coverage', $ci);
        $this->assertStringContainsString('name: Run PHP coverage gate', $ci);
        $this->assertStringContainsString('id: php_coverage', $ci);
        $this->assertStringContainsString('name: Run JS coverage gate', $ci);
        $this->assertStringContainsString('id: js_coverage', $ci);
        $this->assertStringContainsString('name: Verify PHP and JS coverage gates', $ci);
        $this->assertStringContainsString('if: always()', $ci);
        $this->assertStringContainsString('coverage/php/clover.xml', $ci);
        $this->assertStringContainsString('coverage/php/html', $ci);
        $this->assertStringContainsString('coverage/js', $ci);
        $this->assertGreaterThan(
            strpos($ci, 'name: Run JS coverage gate'),
            strpos($ci, 'name: Upload CI artifacts')
        );
    }

    public function test_ci_workflow_runs_both_gates_before_failing_and_never_uses_bash_only_pipestatus(): void
    {
        $ci = $this->read('.github/workflows/ci.yml');

        $this->assertStringNotContainsString('PIPESTATUS', $ci);
        $this->assertSame(1, substr_count($ci, 'set +e'));
        $this->assertSame(2, substr_count($ci, 'php_status=$?'));
        $this->assertSame(2, substr_count($ci, 'npm_status=$?'));
        $this->assertStringContainsString(
            'php artisan test --coverage --min=80 --coverage-clover=coverage/php/clover.xml --coverage-html=coverage/php/html > storage/logs/phpunit.log 2>&1',
            $ci
        );
        $this->assertStringContainsString(
            'npm run test:coverage > storage/logs/vitest.log 2>&1',
            $ci
        );
        $this->assertStringContainsString('if [ "$php_status" -ne 0 ] || [ "$npm_status" -ne 0 ]; then', $ci);
        $this->assertSame(2, substr_count($ci, 'continue-on-error: true'));
        $this->assertStringContainsString("steps.php_coverage.outcome != 'skipped'", $ci);
        $this->assertStringContainsString('PHP_COVERAGE_OUTCOME: ${{ steps.php_coverage.outcome }}', $ci);
        $this->assertStringContainsString('JS_COVERAGE_OUTCOME: ${{ steps.js_coverage.outcome }}', $ci);
        $this->assertStringContainsString('test "$PHP_COVERAGE_OUTCOME" = "success"', $ci);
        $this->assertStringContainsString('test "$JS_COVERAGE_OUTCOME" = "success"', $ci);
    }

    public function test_package_declares_matching_vitest_versions_and_scripts(): void
    {
        $package = $this->json('package.json');

        $this->assertSame('vitest run', $package['scripts']['test'] ?? null);
        $this->assertSame('vitest run --coverage', $package['scripts']['test:coverage'] ?? null);

        $vitest = $package['devDependencies']['vitest'] ?? null;
        $coverage = $package['devDependencies']['@vitest/coverage-v8'] ?? null;
        $this->assertIsString($vitest);
        $this->assertIsString($coverage);
        $this->assertSame($vitest, $coverage);
    }

    public function test_lockfile_tracks_the_same_vitest_versions(): void
    {
        $package = $this->json('package.json');
        $lock = $this->json('package-lock.json');
        $version = $package['devDependencies']['vitest'];

        $this->assertSame($version, $lock['packages']['node_modules/vitest']['version'] ?? null);
        $this->assertSame($version, $lock['packages']['node_modules/@vitest/coverage-v8']['version'] ?? null);
    }

    public function test_vitest_config_scopes_coverage_and_enforces_line_threshold(): void
    {
        $config = $this->read('vitest.config.js');

        $this->assertStringContainsString("provider: 'v8'", $config);
        $this->assertStringContainsString("include: ['resources/js/**/*.js']", $config);
        $this->assertStringContainsString("exclude: ['**/*.test.js', 'resources/js/bootstrap.js']", $config);
        $this->assertStringContainsString('lines: 80', $config);
        $this->assertStringContainsString("reporter: ['text', 'html', 'clover', 'json-summary']", $config);
        $this->assertStringContainsString("reportsDirectory: 'coverage/js'", $config);
    }

    public function test_phpunit_scopes_source_to_app_and_gitignore_excludes_coverage(): void
    {
        $phpunit = $this->read('phpunit.xml');
        $gitignore = $this->read('.gitignore');

        $this->assertStringContainsString('<directory>app</directory>', $phpunit);
        $this->assertMatchesRegularExpression('/^coverage\/$/m', $gitignore);
    }

    public function test_readme_documents_coverage_scope_gates_and_dod(): void
    {
        $readme = $this->read('README.md');

        $this->assertStringContainsString('## Tests', $readme);

        foreach (['config/', 'bootstrap/', 'database/', 'routes/', 'vendor/', 'tests/'] as $excluded) {
            $this->assertStringContainsString($excluded, $readme);
        }

        $this->assertStringContainsString('80%', $readme);
        $this->assertStringContainsString('DoD', $readme);
        $this->assertStringContainsString('php artisan test --coverage --min=80', $readme);
        $this->assertStringContainsString('npm run test:coverage', $readme);
    }

    private function read(string $relativePath): string
    {
        $contents = file_get_contents($this->root.'/'.$relativePath);
        $this->assertIsString($contents, $relativePath);

        return $contents;
    }

    /**
     * @return array<string, mixed>
     */
    private function json(string $relativePath): array
    {
        $decoded = json_decode($this->read($relativePath), true, 512, JSON_THROW_ON_ERROR);
        $this->assertIsArray($decoded);

        return $decoded;
    }
}
