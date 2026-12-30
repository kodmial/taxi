<?php

namespace Tests\Feature;

use App\Enums\OrderStatus;
use App\Exceptions\InvalidOrderTransitionException;
use App\Models\Order;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Symfony\Component\Process\Process;
use Tests\TestCase;
use Throwable;

class OrderCompletionConcurrencyTest extends TestCase
{
    private string $temporaryDirectory;

    private string $databasePath;

    protected function setUp(): void
    {
        parent::setUp();

        $this->temporaryDirectory = sys_get_temp_dir().'/taxi-complete-race-'.bin2hex(random_bytes(8));
        mkdir($this->temporaryDirectory);
        $this->databasePath = $this->temporaryDirectory.'/database.sqlite';
        touch($this->databasePath);

        config()->set('database.default', 'sqlite');
        config()->set('database.connections.sqlite.database', $this->databasePath);
        DB::purge('sqlite');

        $this->artisan('migrate', ['--force' => true])->assertSuccessful();
    }

    protected function tearDown(): void
    {
        DB::disconnect('sqlite');
        DB::purge('sqlite');

        if (is_dir($this->temporaryDirectory)) {
            foreach (glob($this->temporaryDirectory.'/*') ?: [] as $file) {
                @unlink($file);
            }

            @rmdir($this->temporaryDirectory);
        }

        parent::tearDown();
    }

    public function test_concurrent_completion_requests_resolve_to_one_success_and_one_conflict(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()->inProgress()->for($client, 'client')->for($driver, 'driver')->create();

        $first = $this->workerProcess('first', $order->id, $driver->id);
        $second = $this->workerProcess('second', $order->id, $driver->id);
        $workers = [$first, $second];

        try {
            foreach ($workers as $worker) {
                $worker->start();
            }

            foreach (['first', 'second'] as $index => $name) {
                $this->waitForBarrierFile('ready-'.$name, $workers[$index]);
            }

            touch($this->temporaryDirectory.'/release');

            foreach ($workers as $worker) {
                $worker->wait();
            }
        } finally {
            touch($this->temporaryDirectory.'/release');

            foreach ($workers as $worker) {
                if ($worker->isRunning()) {
                    $worker->stop(1);
                }
            }
        }

        $results = array_map(fn (Process $worker): array => $this->decodeResult($worker), $workers);
        $successes = array_values(array_filter($results, fn (array $result): bool => $result['result'] === 'completed'));
        $conflicts = array_values(array_filter(
            $results,
            fn (array $result): bool => $result['result'] === InvalidOrderTransitionException::class,
        ));

        $this->assertCount(1, $successes, $first->getErrorOutput().$second->getErrorOutput());
        $this->assertCount(1, $conflicts, $first->getErrorOutput().$second->getErrorOutput());
        $this->assertSame('completed', $successes[0]['status']);
        $this->assertSame(
            "Order status cannot transition from 'completed' to 'completed'.",
            $conflicts[0]['message'],
        );
        $this->assertSame(OrderStatus::Completed, $order->fresh()->status);
        $this->assertTrue((bool) $driver->fresh()->is_online);
    }

    private function workerProcess(string $worker, int $orderId, int $driverId): Process
    {
        $environment = array_merge(getenv(), [
            'APP_ENV' => 'testing',
            'DB_CONNECTION' => 'sqlite',
            'DB_DATABASE' => $this->databasePath,
            'DB_URL' => '',
        ]);

        return new Process([
            PHP_BINARY,
            base_path('tests/Fixtures/order-complete-race-worker.php'),
            $worker,
            (string) $orderId,
            (string) $driverId,
            $this->temporaryDirectory,
        ], base_path(), $environment, null, 15);
    }

    private function waitForBarrierFile(string $name, Process $process): void
    {
        $path = $this->temporaryDirectory.'/'.$name;
        $deadline = microtime(true) + 10;

        while (! file_exists($path)) {
            if (! $process->isRunning()) {
                $this->fail(sprintf(
                    'Worker exited before reaching the %s barrier: %s%s',
                    $name,
                    $process->getOutput(),
                    $process->getErrorOutput(),
                ));
            }

            if (microtime(true) >= $deadline) {
                $this->fail(sprintf(
                    'Timed out waiting for the %s barrier: %s%s',
                    $name,
                    $process->getOutput(),
                    $process->getErrorOutput(),
                ));
            }

            usleep(10_000);
        }
    }

    /**
     * @return array<string, mixed>
     */
    private function decodeResult(Process $process): array
    {
        $output = trim($process->getOutput());

        try {
            $decoded = json_decode($output, true, 512, JSON_THROW_ON_ERROR);
        } catch (Throwable $exception) {
            $this->fail(sprintf(
                'Worker returned invalid JSON (%s): %s%s',
                $exception->getMessage(),
                $output,
                $process->getErrorOutput(),
            ));
        }

        $this->assertIsArray($decoded, $output);

        return $decoded;
    }
}
