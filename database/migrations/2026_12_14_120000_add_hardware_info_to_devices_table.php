<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Datos de hardware que el huellero reporta por red.
 *
 * Sirven para avisar ANTES de propagar que dos equipos no son compatibles:
 * los templates sólo se pueden intercambiar si la familia del algoritmo de
 * huella coincide (ZKFinger VX 9.0 vs 10.0). Sin esto, el usuario sólo se
 * entera al recibir un código 2001 del dispositivo.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('devices', function (Blueprint $table) {
            if (!Schema::hasColumn('devices', 'serial_number')) {
                $table->string('serial_number')->nullable()->after('State');
            }

            if (!Schema::hasColumn('devices', 'firmware_version')) {
                $table->string('firmware_version')->nullable()->after('serial_number');
            }

            if (!Schema::hasColumn('devices', 'platform')) {
                $table->string('platform')->nullable()->after('firmware_version');
            }

            // Versión del algoritmo de huella tal como la reporta el equipo
            // (fmVersion). Es el dato que decide la compatibilidad.
            if (!Schema::hasColumn('devices', 'fingerprint_algorithm')) {
                $table->string('fingerprint_algorithm')->nullable()->after('platform');
            }

            // Cuándo se leyeron estos datos del equipo.
            if (!Schema::hasColumn('devices', 'hardware_synced_at')) {
                $table->timestamp('hardware_synced_at')->nullable()->after('fingerprint_algorithm');
            }
        });
    }

    public function down(): void
    {
        Schema::table('devices', function (Blueprint $table) {
            $table->dropColumn([
                'serial_number',
                'firmware_version',
                'platform',
                'fingerprint_algorithm',
                'hardware_synced_at',
            ]);
        });
    }
};
