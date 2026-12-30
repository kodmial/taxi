<?php

namespace Tests\Unit;

use PHPUnit\Framework\TestCase;
use Symfony\Component\Process\Process;

class WorkflowSecurityTest extends TestCase
{
    private const CONTINUUM_SHA = 'c4af69ece31817ffe0a4f29fc104b0087daa6afb';
    private const CONTINUUM_DATE = '2026-12-04';

    private string $root;

    protected function setUp(): void
    {
        parent::setUp();
        $this->root = dirname(__DIR__, 2);
    }

    public function test_continuum_reusable_workflows_are_pinned_to_immutable_sha_with_version_date(): void
    {
        $pinned = 0;

        foreach ($this->workflowFiles() as $file) {
            $contents = $this->read($file);

            $this->assertDoesNotMatchRegularExpression(
                '/kodmial\/continuum\/\.github\/workflows\/[^@\s]+@main\b/',
                $contents,
                $file.' must not call a mutable Continuum ref.'
            );

            preg_match_all(
                '/^\s*uses:\s+kodmial\/continuum\/\.github\/workflows\/[A-Za-z0-9._-]+@([^\s#]+)(?:\s+#\s*(.*))?$/m',
                $contents,
                $matches,
                PREG_SET_ORDER
            );

            foreach ($matches as $match) {
                $this->assertSame(self::CONTINUUM_SHA, $match[1], $file.' must pin the reviewed Continuum commit.');
                $this->assertStringContainsString(
                    self::CONTINUUM_DATE,
                    trim($match[2] ?? ''),
                    $file.' must document the pinned Continuum version date next to uses.'
                );
                $pinned++;
            }
        }

        $this->assertGreaterThanOrEqual(20, $pinned);
    }

    public function test_continuum_ref_inputs_match_pinned_reusable_workflow_sha(): void
    {
        $checked = 0;

        foreach ($this->workflowFiles() as $file) {
            $contents = $this->read($file);

            preg_match_all('/^\s*continuum_ref:\s*([^\s#]+)\s*$/m', $contents, $matches);

            foreach ($matches[1] as $value) {
                $this->assertSame(self::CONTINUUM_SHA, $value, $file.' continuum_ref must match its pinned uses ref.');
                $checked++;
            }

            if (preg_match('/^\s*continuum_ref:\s*$/m', $contents) === 1) {
                $this->assertMatchesRegularExpression(
                    '/^\s*continuum_ref:\s*\n(?:\s+(?:description|required):.*\n)*\s+default:\s*'.self::CONTINUUM_SHA.'\s*$/m',
                    $contents,
                    $file.' continuum_ref input default must match the pinned workflow SHA.'
                );
            }
        }

        $this->assertGreaterThanOrEqual(20, $checked);
    }

    public function test_ci_narrows_write_permissions_to_trusted_reusable_workflow_job(): void
    {
        $ci = $this->parseWorkflow('ci.yml');

        $this->assertSame(['contents' => 'read'], $ci['permissions']);
        $this->assertSame([
            'actions' => 'write',
            'contents' => 'read',
            'pull-requests' => 'read',
            'statuses' => 'write',
        ], $ci['jobs']['call']['permissions']);

        foreach (['laravel', 'docker'] as $job) {
            $this->assertArrayNotHasKey(
                'permissions',
                $ci['jobs'][$job],
                'ci.yml '.$job.' job must stay on the read-only top-level permission ceiling.'
            );
        }
    }

    public function test_secrets_are_explicit_where_required_and_inherit_is_removed_where_unused(): void
    {
        $removeReviewLabel = $this->read('.github/workflows/continuum-remove-review-label.yml');
        $this->assertStringNotContainsString('secrets: inherit', $removeReviewLabel);
        $this->assertStringNotContainsString('secrets:', $removeReviewLabel);

        $bootstrap = $this->read('.github/workflows/continuum-bootstrap-runtime-secret.yml');
        $this->assertStringNotContainsString('secrets: inherit', $bootstrap);
        $this->assertMatchesRegularExpression(
            '/^    secrets:\n      TAP_PAT: \$\{\{ secrets\.TAP_PAT \}\}$/m',
            $bootstrap
        );

        foreach (['ci.yml', 'contract-gate.yml'] as $file) {
            $this->assertStringNotContainsString('secrets:', $this->read('.github/workflows/'.$file));
        }

        $expectedInherit = [
            'continuum-add-review-label.yml',
            'continuum-auto-merge.yml',
            'continuum-coderabbit-retry.yml',
            'continuum-coderabbit-unresolved.yml',
            'continuum-docker-qualification.yml',
            'continuum-issue-scheduler.yml',
            'continuum-opencode-repair.yml',
            'continuum-opencode-watchdog.yml',
            'continuum-opencode.yml',
            'continuum-pr-agent-auto-merge.yml',
            'continuum-pr-agent-canary.yml',
            'continuum-pr-agent-recovery.yml',
            'continuum-pr-agent-repair.yml',
            'continuum-pr-agent-router.yml',
            'continuum-pr-agent.yml',
            'continuum-render-executor.yml',
        ];

        $actualInherit = [];
        foreach ($this->workflowFiles() as $file) {
            if (str_contains($this->read($file), 'secrets: inherit')) {
                $actualInherit[] = basename($file);
            }
        }

        sort($actualInherit);
        $this->assertSame($expectedInherit, $actualInherit);
    }

    public function test_all_workflows_parse_as_yaml_and_shell_blocks_pass_syntax_check(): void
    {
        $runBlocks = 0;

        foreach ($this->workflowFiles() as $file) {
            $workflow = $this->parseWorkflow(basename($file));

            foreach ($workflow['jobs'] ?? [] as $job) {
                foreach ($job['steps'] ?? [] as $step) {
                    if (! isset($step['run'])) {
                        continue;
                    }

                    $syntax = new Process(['bash', '-n']);
                    $syntax->setInput($step['run']);
                    $syntax->mustRun();
                    $runBlocks++;
                }
            }
        }

        $this->assertGreaterThanOrEqual(22, $runBlocks);
    }

    /**
     * @return list<string>
     */
    private function workflowFiles(): array
    {
        $files = glob($this->root.'/.github/workflows/*.yml');
        $this->assertIsArray($files);
        sort($files);

        return $files;
    }

    private function read(string $path): string
    {
        $fullPath = str_starts_with($path, '/') ? $path : $this->root.'/'.$path;
        $contents = file_get_contents($fullPath);
        $this->assertIsString($contents);

        return $contents;
    }

    /**
     * @return array<string, mixed>
     */
    private function parseWorkflow(string $file): array
    {
        $parse = new Process([
            'ruby',
            '-ryaml',
            '-rjson',
            '-e',
            'puts JSON.generate(YAML.load_file(ARGV[0]))',
            $this->root.'/.github/workflows/'.$file,
        ]);
        $parse->mustRun();

        $workflow = json_decode($parse->getOutput(), true, 512, JSON_THROW_ON_ERROR);
        $this->assertIsArray($workflow);

        return $workflow;
    }
}
