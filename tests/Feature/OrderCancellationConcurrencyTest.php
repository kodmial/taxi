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

class OrderCancellationConcurrencyTest extends TestCase
{
    private string $temporaryDirectory;

    private string $databasePath;

    protected function setUp(): void
    {
        parent::setUp();

        $this->temporaryDirectory = sys_get_temp_dir().'/taxi-cancel-race-'.bin2hex(random_bytes(8));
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

    public function test_concurrent_cancellation_requests_resolve_to_one_success_and_one_conflict(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();

        $clientWorker = $this->workerProcess('client', $order->id, $client->id);
        $driverWorker = $this->workerProcess('driver', $order->id, $driver->id);
        $workers = [$clientWorker, $driverWorker];

        try {
            foreach ($workers as $worker) {
                $worker->start();
            }

            foreach (['client', 'driver'] as $name) {
                $this->waitForBarrierFile('ready-'.$name, $workers[$name === 'client' ? 0 : 1]);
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
        $successes = array_values(array_filter($results, fn (array $result): bool => $result['result'] === 'cancelled'));
        $conflicts = array_values(array_filter(
            $results,
            fn (array $result): bool => $result['result'] === InvalidOrderTransitionException::class,
        ));

        $this->assertCount(1, $successes, $clientWorker->getErrorOutput().$driverWorker->getErrorOutput());
        $this->assertCount(1, $conflicts, $clientWorker->getErrorOutput().$driverWorker->getErrorOutput());
        $this->assertSame('cancelled', $successes[0]['status']);
        $this->assertSame(
            "Order status cannot transition from 'cancelled' to 'cancelled'.",
            $conflicts[0]['message'],
        );
        $this->assertSame(OrderStatus::Cancelled, $order->fresh()->status);
        $this->assertSame(0, Order::query()->activeForClient($client->id)->count());
        $this->assertSame(0, Order::query()->activeForDriver($driver->id)->count());
    }

    private function workerProcess(string $worker, int $orderId, int $actorId): Process
    {
        $environment = array_merge(getenv(), [
            'APP_ENV' => 'testing',
            'DB_CONNECTION' => 'sqlite',
            'DB_DATABASE' => $this->databasePath,
            'DB_URL' => '',
        ]);

        return new Process([
            PHP_BINARY,
            base_path('tests/Fixtures/order-cancel-race-worker.php'),
            $worker,
            (string) $orderId,
            (string) $actorId,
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
