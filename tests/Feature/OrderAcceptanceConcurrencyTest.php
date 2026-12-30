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
        $holderDriver = User::factory()->driver()->withVehicleProfile()->create(['is_online' => true]);
        $contenderDriver = User::factory()->driver()->withVehicleProfile()->create(['is_online' => true]);

        $order = Order::factory()
            ->newOrder()
            ->for($client, 'client')
            ->create(['driver_id' => null]);

        $holder = $this->workerProcess($order->id, $holderDriver->id, 'holder');
        $contender = $this->workerProcess($order->id, $contenderDriver->id, 'contender');

        try {
            $holder->start();
            $contender->start();
            $this->waitForBarrierFile('holder-ready', $holder);
            $this->waitForBarrierFile('contender-ready', $contender);

            touch($this->temporaryDirectory.'/start');

            $holder->wait();
            $contender->wait();
        } finally {
            touch($this->temporaryDirectory.'/start');

            foreach ([$holder, $contender] as $process) {
                if ($process->isRunning()) {
                    $process->stop(1);
                }
            }
        }

        $holderResult = $this->decodeResult($holder);
        $contenderResult = $this->decodeResult($contender);

        $results = [$holderResult, $contenderResult];
        $accepted = array_values(array_filter($results, fn (array $result): bool => $result['result'] === 'accepted'));
        $conflicts = array_values(array_filter($results, fn (array $result): bool => $result['result'] === OrderAcceptanceConflictException::class));

        $this->assertCount(1, $accepted, $holder->getErrorOutput().$contender->getErrorOutput());
        $this->assertCount(1, $conflicts, $holder->getErrorOutput().$contender->getErrorOutput());

        $winner = $accepted[0];
        $winnerDriverId = $winner['driver_id'];
        $loserDriverId = $winnerDriverId === $holderDriver->id ? $contenderDriver->id : $holderDriver->id;

        $this->assertContains($winnerDriverId, [$holderDriver->id, $contenderDriver->id]);
        $this->assertSame(OrderStatus::Accepted->value, $winner['status']);
        $this->assertStringContainsString('not available', (string) ($conflicts[0]['message'] ?? ''));

        $stored = Order::query()->findOrFail($order->id);
        $this->assertSame($winnerDriverId, $stored->driver_id);
        $this->assertSame(OrderStatus::Accepted, $stored->status);
        $this->assertSame(1, Order::query()->activeForDriver($winnerDriverId)->count());
        $this->assertSame(0, Order::query()->activeForDriver($loserDriverId)->count());
        $this->assertSame(1, Order::query()->count());
    }

    public function test_two_concurrent_acceptances_by_the_same_driver_resolve_to_one_success_and_one_conflict(): void
    {
        $driver = User::factory()->driver()->withVehicleProfile()->create(['is_online' => true]);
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
        $contender = $this->workerProcess($secondOrder->id, $driver->id, 'contender');

        try {
            $holder->start();
            $contender->start();
            $this->waitForBarrierFile('holder-ready', $holder);
            $this->waitForBarrierFile('contender-ready', $contender);

            touch($this->temporaryDirectory.'/start');

            $holder->wait();
            $contender->wait();
        } finally {
            touch($this->temporaryDirectory.'/start');

            foreach ([$holder, $contender] as $process) {
                if ($process->isRunning()) {
                    $process->stop(1);
                }
            }
        }

        $holderResult = $this->decodeResult($holder);
        $contenderResult = $this->decodeResult($contender);

        $results = [$holderResult, $contenderResult];
        $accepted = array_values(array_filter($results, fn (array $result): bool => $result['result'] === 'accepted'));
        $conflicts = array_values(array_filter($results, fn (array $result): bool => $result['result'] === ActiveOrderExistsException::class));

        $this->assertCount(1, $accepted, $holder->getErrorOutput().$contender->getErrorOutput());
        $this->assertCount(1, $conflicts, $holder->getErrorOutput().$contender->getErrorOutput());

        $this->assertSame(OrderStatus::Accepted->value, $accepted[0]['status']);
        $this->assertSame($driver->id, $accepted[0]['driver_id']);
        $this->assertStringContainsString(
            "Driver [{$driver->id}] already has an active order.",
            (string) ($conflicts[0]['message'] ?? ''),
        );

        $winnerOrderId = $holderResult['result'] === 'accepted' ? $firstOrder->id : $secondOrder->id;
        $loserOrderId = $winnerOrderId === $firstOrder->id ? $secondOrder->id : $firstOrder->id;

        $storedWinner = Order::query()->findOrFail($winnerOrderId);
        $storedLoser = Order::query()->findOrFail($loserOrderId);

        $this->assertSame($driver->id, $storedWinner->driver_id);
        $this->assertSame(OrderStatus::Accepted, $storedWinner->status);
        $this->assertNull($storedLoser->driver_id);
        $this->assertSame(OrderStatus::New, $storedLoser->status);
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
