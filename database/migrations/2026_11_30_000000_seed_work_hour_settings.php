<?php

use App\Models\CompanySetting;
use Illuminate\Database\Migrations\Migration;

/**
 * Valores por defecto para las variables de jornada laboral:
 *   - min_weekly_hours: horas mínimas semanales para empleados fijos (antes: constante 42).
 *   - absence_day_hours: horas que cuenta un día de vacaciones/incapacidad (antes: constante 7).
 *   - night_hour_start: hora (0-23) desde la que empieza la jornada nocturna (antes: 19 hardcodeado).
 *   - night_hour_end: hora (0-23) en que termina la jornada nocturna (antes: 6 hardcodeado).
 *   - extra_night_buffer_start: hora desde la que las extras fuera de turno se clasifican como
 *     nocturnas aunque aún no llegue night_hour_start (antes: 3 hardcodeado).
 *
 * Solo inserta si la clave no existe, para no pisar valores que ya haya configurado el admin.
 */
return new class extends Migration
{
    private array $defaults = [
        'min_weekly_hours'         => 42,
        'absence_day_hours'        => 7,
        'night_hour_start'         => 19,
        'night_hour_end'           => 6,
        'extra_night_buffer_start' => 3,
    ];

    public function up(): void
    {
        foreach ($this->defaults as $key => $value) {
            if (CompanySetting::find($key) === null) {
                CompanySetting::set($key, $value);
            }
        }
    }

    public function down(): void
    {
        foreach (array_keys($this->defaults) as $key) {
            CompanySetting::where('key', $key)->delete();
        }
    }
};
