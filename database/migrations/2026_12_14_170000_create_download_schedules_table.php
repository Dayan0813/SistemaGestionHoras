<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Horas de descarga programadas.
 *
 * Sustituye los intervalos fijos escritos en código (everyFifteenMinutes)
 * por horas concretas que el usuario administra desde la pantalla de
 * dispositivos.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('download_schedules', function (Blueprint $table) {
            $table->id();

            // Hora del día a la que debe dispararse la descarga.
            $table->time('hora');

            // Permite desactivar una hora sin borrarla.
            $table->boolean('activo')->default(true);

            // Nulo = todos los huelleros activos (descarga global).
            $table->foreignId('device_id')->nullable()
                ->constrained('devices')->nullOnDelete();

            // Trazabilidad de la última ejecución, para la pantalla.
            $table->timestamp('ultima_ejecucion')->nullable();
            $table->string('ultimo_resultado')->nullable();

            $table->timestamps();

            $table->unique(['hora', 'device_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('download_schedules');
    }
};
