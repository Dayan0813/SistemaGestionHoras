<?php

namespace App\Http\Controllers;

use App\Models\Employee;
use App\Models\MarkingLog;
use App\Models\Programations;
use App\Services\MarkingResolver;
use Carbon\Carbon;
use Carbon\CarbonPeriod;
use Illuminate\Http\Request;

class CalendarioMarcacionesController extends Controller
{
    public function data(Request $request)
    {
        $request->validate([
            'empleado_uid' => 'required|string|exists:employees,uid',
            'desde'        => 'required|date',
            'hasta'        => 'required|date|after_or_equal:desde',
        ]);

        $uid   = $request->input('empleado_uid');
        $desde = Carbon::parse($request->input('desde'), config('app.timezone'))->startOfDay();
        $hasta = Carbon::parse($request->input('hasta'), config('app.timezone'))->endOfDay();

        // ── Marcaciones del rango agrupadas por fecha ─────────────────────
        $marcacionesPorFecha = MarkingLog::where('empleado_uid', $uid)
            ->whereBetween('fecha', [$desde->toDateString(), $hasta->toDateString()])
            ->orderBy('timestamp')
            ->get()
            ->groupBy(fn($m) => Carbon::parse($m->fecha)->toDateString());

        // ── Programaciones que se solapan con el rango ────────────────────
        $programaciones = Programations::where('employee_uid', $uid)
            ->where('start_date', '<=', $hasta->toDateString())
            ->where('end_date', '>=', $desde->toDateString())
            ->whereIn('status', ['Programado', 'Completado'])
            ->with(['calendar', 'overrides.calendar'])
            ->get();

        $resolver = new MarkingResolver();
        $resultado = [];

        foreach (CarbonPeriod::create($desde->toDateString(), $hasta->toDateString()) as $dia) {

            $fechaStr  = $dia->toDateString();
            $diaSemana = (int) $dia->isoFormat('E'); // 1=Lun … 7=Dom

            // ── Turno del día ─────────────────────────────────────────────
            $turno = null;

            foreach ($programaciones as $prog) {
                if ($dia->lt($prog->start_date) || $dia->gt($prog->end_date)) {
                    continue;
                }

                // ¿Trabaja este día de la semana?
                $workDays = $prog->work_days; // null = todos los días
                if ($workDays !== null && !in_array($diaSemana, $workDays)) {
                    continue;
                }

                // Override puntual para esta fecha
                $override = $prog->overrides->firstWhere('date', $fechaStr);
                $calendar = $override ? $override->calendar : $prog->calendar;

                if ($calendar) {
                    $turno = [
                        'entrada'    => $calendar->hora_entrada,
                        'salida'     => $calendar->hora_salida,
                        'shift_type' => $calendar->shift_type ?? 'D',
                    ];
                }

                break; // primera programación activa gana
            }

            // ── Marcaciones del día ───────────────────────────────────────
            $logs = $marcacionesPorFecha->get($fechaStr, collect());
            $marcaciones = $logs->map(fn ($m) => Carbon::parse($m->timestamp)->format('H:i:s'))->values()->all();

            // ── Sesiones entrada/salida usando MarkingResolver ────────────
            $sesiones = null;
            if (count($marcaciones) >= 2) {
                $sesiones = $resolver->getDailyWork($uid, $dia->copy(), $turno);
            }

            // ── Estado del día ────────────────────────────────────────────
            $estado = $this->calcularEstado($turno, $marcaciones, $sesiones);

            $resultado[] = [
                'fecha'       => $fechaStr,
                'dia_semana'  => $diaSemana,
                'turno'       => $turno,
                'marcaciones' => $marcaciones,
                'sesiones'    => $sesiones
                    ? array_map(fn ($s) => [
                        'entrada' => $s['worked_start']->format('H:i:s'),
                        'salida'  => $s['worked_end']->format('H:i:s'),
                    ], $sesiones)
                    : [],
                'estado'      => $estado,
            ];
        }

        $empleado = Employee::where('uid', $uid)->first(['uid', 'nombres', 'apellidos']);

        return response()->json([
            'empleado'  => $empleado,
            'desde'     => $desde->toDateString(),
            'hasta'     => $hasta->toDateString(),
            'dias'      => $resultado,
        ]);
    }

    private function calcularEstado(?array $turno, array $marcaciones, ?array $sesiones): string
    {
        $tieneTurno      = $turno !== null;
        $tieneMarcaciones = count($marcaciones) > 0;
        $tieneParImpar   = count($marcaciones) % 2 !== 0;

        if (!$tieneTurno && !$tieneMarcaciones) {
            return 'Sin programación';
        }

        if (!$tieneTurno && $tieneMarcaciones) {
            return 'Marcación sin turno';
        }

        if ($tieneTurno && !$tieneMarcaciones) {
            return 'Ausente';
        }

        // Tiene turno y marcaciones
        if ($tieneParImpar) {
            return 'Incompleto';
        }

        if (!empty($sesiones)) {
            return 'Cumplido';
        }

        return 'Incompleto';
    }
}
