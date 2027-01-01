<?php

namespace Tests\Feature;

use App\Enums\OrderStatus;
use App\Exceptions\ActiveOrderExistsException;
use App\Models\Order;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Symfony\Component\Process\Process;
use Tests\TestCase;
use Throwable;

class ActiveOrderConcurrencyTest extends TestCase
{
    private string $temporaryDirectory;

    private string $databasePath;

    protected function setUp(): void
    {
        parent::setUp();

        $this->temporaryDirectory = sys_get_temp_dir().'/taxi-order-race-'.bin2hex(random_bytes(8));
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

    public function test_concurrent_active_orders_for_the_same_client_resolve_to_a_domain_conflict(): void
    {
        $client = User::factory()->client()->create();

        $this->assertConcurrentConflict(
            $client->id,
            null,
            $client->id,
            null,
            'У клиента уже есть активный заказ.',
        );
    }

    public function test_concurrent_active_orders_for_the_same_driver_resolve_to_a_domain_conflict(): void
    {
        $driver = User::factory()->driver()->create();
        $firstClient = User::factory()->client()->create();
        $secondClient = User::factory()->client()->create();

        $this->assertConcurrentConflict(
            $firstClient->id,
            $driver->id,
            $secondClient->id,
            $driver->id,
            'У водителя уже есть активный заказ.',
        );
    }

    private function assertConcurrentConflict(
        int $holderClientId,
        ?int $holderDriverId,
        int $contenderClientId,
        ?int $contenderDriverId,
        string $expectedMessageFragment,
    ): void {
        $holder = $this->workerProcess(
            'holder',
            $holderClientId,
            $holderDriverId,
        );
        $contender = null;

        try {
            $holder->start();
            $this->waitForBarrierFile('holder-checked', $holder);

            $contender = $this->workerProcess(
                'contender',
                $contenderClientId,
                $contenderDriverId,
            );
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

        $this->assertSame('created', $holderResult['result'], $holder->getErrorOutput());
        $this->assertSame(ActiveOrderExistsException::class, $contenderResult['result'], $contender->getErrorOutput());
        $this->assertStringContainsString($expectedMessageFragment, (string) ($contenderResult['message'] ?? ''));

        $this->assertSame(1, Order::query()->where('status', OrderStatus::New)->count());
        $this->assertSame(1, Order::query()->count());
    }

    private function workerProcess(string $role, int $clientId, ?int $driverId): Process
    {
        $environment = array_merge(getenv(), [
            'APP_ENV' => 'testing',
            'DB_CONNECTION' => 'sqlite',
            'DB_DATABASE' => $this->databasePath,
            'DB_URL' => '',
        ]);

        return new Process([
            PHP_BINARY,
            base_path('tests/Fixtures/order-race-worker.php'),
            $role,
            (string) $clientId,
            $driverId === null ? '' : (string) $driverId,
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
