<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Reconstruir índices y claves foráneas por nombre no está soportado
        // en SQLite (la suite de pruebas). Allí el unique definitivo ya lo crea
        // la migración que define la tabla, así que esto se omite.
        if (DB::getDriverName() !== 'mysql') {
            return;
        }

        Schema::table('day_type_staffing', function (Blueprint $table) {
            // La FK area_id usa el unique index — hay que dropearla primero
            $table->dropForeign('day_type_staffing_area_id_foreign');
            $table->dropUnique('day_type_staffing_area_id_day_type_id_unique');

            // Nuevo unique que incluye work_position_id (nullable)
            $table->unique(['area_id', 'day_type_id', 'work_position_id'], 'day_type_staffing_area_day_type_position_unique');

            // Recrear la FK sobre area_id
            $table->foreign('area_id')->references('id')->on('areas')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        // Reconstruir índices y claves foráneas por nombre no está soportado
        // en SQLite (la suite de pruebas). Allí el unique definitivo ya lo crea
        // la migración que define la tabla, así que esto se omite.
        if (DB::getDriverName() !== 'mysql') {
            return;
        }

        Schema::table('day_type_staffing', function (Blueprint $table) {
            $table->dropForeign('day_type_staffing_area_id_foreign');
            $table->dropUnique('day_type_staffing_area_day_type_position_unique');
            $table->unique(['area_id', 'day_type_id'], 'day_type_staffing_area_id_day_type_id_unique');
            $table->foreign('area_id')->references('id')->on('areas')->cascadeOnDelete();
        });
    }
};
