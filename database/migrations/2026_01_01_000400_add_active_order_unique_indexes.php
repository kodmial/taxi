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
     * Reverse the migrations.
     */
    public function down(): void
    {
        DB::statement('DROP INDEX IF EXISTS orders_active_driver_unique');
        DB::statement('DROP INDEX IF EXISTS orders_active_client_unique');
    }
};
