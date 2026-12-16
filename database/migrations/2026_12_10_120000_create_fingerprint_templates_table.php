<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Respaldo de los templates biométricos leídos de los huelleros.
 *
 * Permite restaurar las huellas en un dispositivo nuevo o reemplazado sin
 * tener que volver a enrolar el dedo de cada empleado.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('fingerprint_templates', function (Blueprint $table) {
            $table->id();

            $table->foreignId('employee_id')
                ->constrained('employees')
                ->onDelete('cascade');

            // uid del empleado dentro del huellero (employees.zk_uid al momento
            // del respaldo). Se guarda aparte porque el template va atado a él.
            $table->unsignedSmallInteger('zk_uid');

            // Dedo 0-9 según la convención de ZKTeco.
            $table->unsignedTinyInteger('finger_id');

            // Template binario en base64 (puede contener bytes nulos).
            $table->longText('template');

            $table->unsignedInteger('template_size')->nullable();

            // Dispositivo del que se leyó.
            $table->foreignId('device_id')
                ->nullable()
                ->constrained('devices')
                ->onDelete('set null');

            $table->timestamps();

            // Un solo respaldo vigente por empleado y dedo.
            $table->unique(['employee_id', 'finger_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('fingerprint_templates');
    }
};
