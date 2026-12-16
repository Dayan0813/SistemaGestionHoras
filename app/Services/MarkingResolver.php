<?php

namespace App\Services;

use App\Models\MarkingLog;
use Carbon\Carbon;

class MarkingResolver
{
    /**
     * Devuelve las jornadas (sesiones entrada/salida) trabajadas en un día.
     *
     * - Si el turno es DIURNO (D): busca marcaciones hasta el mediodía del día siguiente.
     * - Si el turno es NOCTURNO (N): busca marcaciones entre 12:00 del día D y 12:00 del día D+1
     *
     * Las marcaciones del huellero no traen un indicador confiable de
     * entrada/salida (el campo "state" del dispositivo llega constante en
     * los datos reales), así que se emparejan por orden cronológico: marca 1-2
     * es una sesión, 3-4 otra, etc. Antes se tomaba solo la primera y la
     * última marca del día, así que una salida a almuerzo y regreso (4 marcas)
     * quedaba contada como una sola jornada continua, incluyendo el almuerzo
     * como tiempo trabajado.
     *
     * Si el número de marcas es impar, la última queda sin pareja (p. ej. se
     * olvidó marcar la salida) y se descarta esa sesión: no hay forma de saber
     * hasta cuándo trabajó.
     *
     * Retorna:
     * null  → si no hay ninguna sesión completa (menos de 2 marcas, o marcas sin pareja válida)
     * array → lista de sesiones ['worked_start' => Carbon, 'worked_end' => Carbon]
     */
    public function getDailyWork(string $employeeUid, Carbon $date, ?array $schedule = null): ?array
    {
        // Si NO hay programación: buscar marcas desde 00:00 del día hasta 06:00 del día
        // siguiente — cubre sesiones nocturnas que cruzan medianoche sin programación
        // explícita (ej. marcación a las 22:00 del día D y salida a las 05:00 del D+1).
        if (!$schedule) {
            $startWindow = $date->copy()->startOfDay();
            $endWindow   = $date->copy()->addDay()->setTime(6, 0, 0);
        } else {
            $isNocturnal = ($schedule['shift_type'] ?? 'D') === 'N';

            if ($isNocturnal) {
                // Turno nocturno: empieza a las 12:00 del día D.
                // El cierre de la ventana se basa en la hora de salida real del turno + 2h de
                // tolerancia, para evitar capturar marcaciones del turno diurno siguiente.
                // Si no viene hora de salida (ej. AlertasController), cae a 12:00 D+1 como antes.
                $startWindow = $date->copy()->setTime(12, 0, 0);

                $shiftEnd = $schedule['scheduled_end']   // Carbon completo (ConsolidationEngine)
                    ?? (isset($schedule['salida'])        // string HH:MM:SS (CalendarioMarcacionesController)
                        ? Carbon::parse($date->copy()->addDay()->toDateString() . ' ' . $schedule['salida'])
                        : null);

                if ($shiftEnd instanceof Carbon) {
                    // La salida ya viene ajustada al día D+1 desde ScheduleResolver; si por
                    // algún motivo quedó en el día D (hora_salida > 12:00, turno mal configurado),
                    // la movemos al día siguiente para que tenga sentido.
                    if ($shiftEnd->lte($startWindow)) {
                        $shiftEnd->addDay();
                    }
                    $endWindow = $shiftEnd->copy()->addHours(2);
                } else {
                    // Fallback: sin hora de salida conocida, ventana amplia hasta mediodía D+1.
                    $endWindow = $date->copy()->addDay()->setTime(12, 0, 0);
                }
            } else {
                // Turno diurno: hora_entrada - 2h (nunca antes de 00:00) → hora_salida + 2h.
                // Abrir desde la entrada real evita capturar la salida de un nocturno anterior
                // que terminó pocas horas antes (ej. 06:00 de un nocturno 22:00–06:00 cuando
                // el diurno empieza a las 09:00 — sin este ajuste el 06:00 se empareja con el
                // 09:00 y el 14:00 queda sin pareja).
                $shiftStart = $schedule['scheduled_start']   // Carbon (ConsolidationEngine)
                    ?? (isset($schedule['entrada'])
                        ? Carbon::parse($date->toDateString() . ' ' . $schedule['entrada'])
                        : null);

                $shiftEndD = $schedule['scheduled_end']
                    ?? (isset($schedule['salida'])
                        ? Carbon::parse($date->toDateString() . ' ' . $schedule['salida'])
                        : null);

                if ($shiftStart instanceof Carbon) {
                    $startWindow = $shiftStart->copy()->subHours(2);
                    // No retroceder más allá de medianoche del día D
                    if ($startWindow->lt($date->copy()->startOfDay())) {
                        $startWindow = $date->copy()->startOfDay();
                    }
                } else {
                    $startWindow = $date->copy()->startOfDay();
                }

                // Cierre siempre a las 06:00 del día siguiente: captura salidas tardías
                // sin interferir con el nocturno del día siguiente (que abre desde 12:00).
                $endWindow = $date->copy()->addDay()->setTime(6, 0, 0);
            }
        }

        // Buscar marcas
        $marks = MarkingLog::where('empleado_uid', $employeeUid)
            ->whereBetween('timestamp', [$startWindow, $endWindow])
            ->orderBy('timestamp')
            ->get();

        if ($marks->count() < 2) {
            return null;
        }

        $sessions = [];

        for ($i = 0; $i + 1 < $marks->count(); $i += 2) {
            $start = Carbon::parse($marks[$i]->timestamp);
            $end   = Carbon::parse($marks[$i + 1]->timestamp);

            if ($end->gt($start)) {
                $sessions[] = [
                    'worked_start' => $start,
                    'worked_end'   => $end,
                ];
            }
        }

        return $sessions ?: null;
    }
}
