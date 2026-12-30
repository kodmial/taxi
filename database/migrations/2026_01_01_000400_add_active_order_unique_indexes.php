<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        $this->cancelDuplicateActiveOrders();

        DB::statement(
            'CREATE UNIQUE INDEX orders_active_client_unique ON orders (client_id) '
            ."WHERE status IN ('new', 'accepted', 'arrived', 'in_progress')"
        );

        DB::statement(
            'CREATE UNIQUE INDEX orders_active_driver_unique ON orders (driver_id) '
            ."WHERE status IN ('new', 'accepted', 'arrived', 'in_progress') AND driver_id IS NOT NULL"
        );
    }

    /**
     * Cancel older duplicate active orders before enforcing the unique indexes.
     */
    private function cancelDuplicateActiveOrders(): void
    {
        $activeStatuses = ['new', 'accepted', 'arrived', 'in_progress'];
        $occupiedClients = [];
        $occupiedDrivers = [];
        $duplicateIds = [];

        $orders = DB::table('orders')
            ->select('id', 'client_id', 'driver_id')
            ->whereIn('status', $activeStatuses)
            ->orderBy('id')
            ->get();

        foreach ($orders as $order) {
            $clientId = (string) $order->client_id;
            $driverId = $order->driver_id !== null ? (string) $order->driver_id : null;

            $clientConflict = isset($occupiedClients[$clientId]);
            $driverConflict = $driverId !== null && isset($occupiedDrivers[$driverId]);

            if ($clientConflict || $driverConflict) {
                $duplicateIds[] = $order->id;

                continue;
            }

            $occupiedClients[$clientId] = true;

            if ($driverId !== null) {
                $occupiedDrivers[$driverId] = true;
            }
        }

        if ($duplicateIds !== []) {
            DB::table('orders')
                ->whereIn('id', $duplicateIds)
                ->update([
                    'status' => 'cancelled',
                    'updated_at' => now(),
                ]);
        }
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        DB::statement('DROP INDEX IF EXISTS orders_active_driver_unique');
        DB::statement('DROP INDEX IF EXISTS orders_active_client_unique');
    }
};
