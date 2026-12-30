<?php

namespace Tests\Feature;

use App\Enums\OrderStatus;
use App\Exceptions\ActiveOrderExistsException;
use App\Exceptions\OrderAcceptanceConflictException;
use App\Models\Order;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Symfony\Component\Process\Process;
use Tests\TestCase;
use Throwable;

class OrderAcceptanceConcurrencyTest extends TestCase
{
    private string $temporaryDirectory;

    private string $databasePath;

    protected function setUp(): void
    {
        parent::setUp();

        $this->temporaryDirectory = sys_get_temp_dir().'/taxi-accept-race-'.bin2hex(random_bytes(8));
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

    public function test_two_concurrent_acceptances_yield_one_success_and_one_conflict(): void
    {
        $client = User::factory()->client()->create();
        $holderDriver = User::factory()->driver()->create(['is_online' => true]);
        $contenderDriver = User::factory()->driver()->create(['is_online' => true]);

        $order = Order::factory()
            ->newOrder()
            ->for($client, 'client')
            ->create(['driver_id' => null]);

        $holder = $this->workerProcess($order->id, $holderDriver->id, 'holder');
        $contender = null;

        try {
            $holder->start();
            $this->waitForBarrierFile('holder-locked', $holder);

            $contender = $this->workerProcess($order->id, $contenderDriver->id, 'contender');
            $contender->start();
            $this->waitForBarrierFile('contender-started', $contender);

            usleep(200_000);
            touch($this->temporaryDirectory.'/release');

            $holder->wait();
            $contender->wait();
        } finally {
            touch($this->temporaryDirectory.'/release');

            foreach ([$holder, $contender] as $process) {
                if ($process instanceof Process && $process->isRunning()) {
                    $process->stop(1);
                }
            }
        }

        $holderResult = $this->decodeResult($holder);
        $contenderResult = $this->decodeResult($contender);

        $this->assertSame('accepted', $holderResult['result'], $holder->getErrorOutput());
        $this->assertSame(OrderStatus::Accepted->value, $holderResult['status']);
        $this->assertSame($holderDriver->id, $holderResult['driver_id']);

        $this->assertSame(OrderAcceptanceConflictException::class, $contenderResult['result'], $contender->getErrorOutput());
        $this->assertStringContainsString('not available', (string) ($contenderResult['message'] ?? ''));

        $stored = Order::query()->findOrFail($order->id);
        $this->assertSame($holderDriver->id, $stored->driver_id);
        $this->assertSame(OrderStatus::Accepted, $stored->status);
        $this->assertSame(1, Order::query()->activeForDriver($holderDriver->id)->count());
        $this->assertSame(0, Order::query()->activeForDriver($contenderDriver->id)->count());
        $this->assertSame(1, Order::query()->count());
    }

    public function test_two_concurrent_acceptances_by_the_same_driver_resolve_to_one_success_and_one_conflict(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $firstClient = User::factory()->client()->create();
        $secondClient = User::factory()->client()->create();

        $firstOrder = Order::factory()
            ->newOrder()
            ->for($firstClient, 'client')
            ->create(['driver_id' => null]);
        $secondOrder = Order::factory()
            ->newOrder()
            ->for($secondClient, 'client')
            ->create(['driver_id' => null]);

        $holder = $this->workerProcess($firstOrder->id, $driver->id, 'holder');
        $contender = null;

        try {
            $holder->start();
            $this->waitForBarrierFile('holder-locked', $holder);

            $contender = $this->workerProcess($secondOrder->id, $driver->id, 'contender');
            $contender->start();
            $this->waitForBarrierFile('contender-started', $contender);

            usleep(200_000);
            touch($this->temporaryDirectory.'/release');

            $holder->wait();
            $contender->wait();
        } finally {
            touch($this->temporaryDirectory.'/release');

            foreach ([$holder, $contender] as $process) {
                if ($process instanceof Process && $process->isRunning()) {
                    $process->stop(1);
                }
            }
        }

        $holderResult = $this->decodeResult($holder);
        $contenderResult = $this->decodeResult($contender);

        $this->assertSame('accepted', $holderResult['result'], $holder->getErrorOutput());
        $this->assertSame(OrderStatus::Accepted->value, $holderResult['status']);
        $this->assertSame($driver->id, $holderResult['driver_id']);

        $this->assertSame(ActiveOrderExistsException::class, $contenderResult['result'], $contender->getErrorOutput());
        $this->assertStringContainsString(
            "Driver [{$driver->id}] already has an active order.",
            (string) ($contenderResult['message'] ?? ''),
        );

        $storedFirst = Order::query()->findOrFail($firstOrder->id);
        $storedSecond = Order::query()->findOrFail($secondOrder->id);

        $this->assertSame($driver->id, $storedFirst->driver_id);
        $this->assertSame(OrderStatus::Accepted, $storedFirst->status);
        $this->assertNull($storedSecond->driver_id);
        $this->assertSame(OrderStatus::New, $storedSecond->status);
        $this->assertSame(1, Order::query()->activeForDriver($driver->id)->count());
        $this->assertSame(2, Order::query()->count());
    }

    private function workerProcess(int $orderId, int $driverId, string $role): Process
    {
        $environment = array_merge(getenv(), [
            'APP_ENV' => 'testing',
            'DB_CONNECTION' => 'sqlite',
            'DB_DATABASE' => $this->databasePath,
            'DB_URL' => '',
        ]);

        return new Process([
            PHP_BINARY,
            base_path('tests/Fixtures/order-accept-race-worker.php'),
            $role,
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
