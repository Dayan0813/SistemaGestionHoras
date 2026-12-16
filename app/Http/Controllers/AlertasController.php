<?php 

namespace App\Http\Controllers;

use App\Models\Employee;
use App\Models\MarkingLog;
use App\Models\Programations;
use App\Models\OperatingDay;
use App\Services\MarkingResolver;
use App\Services\OperatingCalendar;
use Carbon\Carbon;
use Carbon\CarbonPeriod;
use Illuminate\Http\Request;

class AlertasController extends Controller

{
    public function debug(Request $request)
    {
        $fecha = $request->input('fecha', now()->toDateString());
        $desde = Carbon::parse($fecha)->startOfDay();
        $hasta = Carbon::parse($fecha)->endOfDay();
        // Marcaciones del día
        $marcaciones = MarkingLog::with('employee')
            ->whereBetween('fecha', [$desde->toDateString(), $hasta->toDateString()])
            ->get()
            ->map(fn($m) => [
                'userid'    => $m->empleado_uid,
                'nombre' => $m->employee?->name,
                'fecha'  => \Carbon\Carbon::parse($m->fecha)->toDateString(),
                'hora'   => $m->hora,
            ]);

        // Programaciones del día
        $progs = Programations::with('employee')
            ->whereIn('status', ['Programado', 'Completado'])
            ->where('start_date', '<=', $fecha)
            ->where('end_date', '>=', $fecha)
            ->get()
            ->map(fn($p) => [
                'userid'       => $p->employee_uid,
                'nombre'    => $p->employee?->name,
                'work_days' => $p->work_days,
                'dia_iso'   => (int) Carbon::parse($fecha)->isoFormat('E'),
            ]);

        $diasConTurno = [];
        foreach ($progs as $p) {
            $diaSemana = $p['dia_iso'];
            if ($p['work_days'] !== null && !in_array($diaSemana, $p['work_days'])) continue;
            $diasConTurno[$p['userid']] = true;
        }

        $sinProg = $marcaciones->filter(fn($m) => empty($diasConTurno[$m['userid']]));

        return response()->json([
            'fecha'          => $fecha,
            'dia_iso'        => (int) Carbon::parse($fecha)->isoFormat('E'),
            'marcaciones'    => $marcaciones->values(),
            'programaciones' => $progs->values(),
            'dias_con_turno' => array_keys($diasConTurno),
            'sin_programacion' => $sinProg->values(),
        ]);
    }

    public function data (Request $request)
    {
        $request->validate([
            'fecha_desde' =>'required|date',
            'fecha_hasta' => 'required|date|after_or_equal:fecha_desde',
            'area_id' => 'nullable|integer|exists:areas,id',
        ]);

        $desde = Carbon::parse($request->input('fecha_desde'),config('app.timezone'))->startOfDay();
        $hasta = Carbon::parse($request->input('fecha_hasta'), config('app.timezone'))->endOfDay();
        $areaId = $request->input('area_id');

        $alertas = array_merge(
            $this->alertasAusentes($desde, $hasta, $areaId),
            $this->alertasFueraDeHorario($desde, $hasta, $areaId),
            $this->alertasDiasSeguidos($desde, $hasta, $areaId),
            $this->alertasSobrecupo($desde, $hasta, $areaId),
            $this->alertasCambioUltimaHora($desde, $hasta, $areaId),
            $this->alertasMarcacionSinProgramacion($desde, $hasta, $areaId),
            $this->alertasSinMarcacionSalida($desde, $hasta, $areaId),
        );

        usort($alertas, function ($a, $b){
            $fechaCmp = strcmp($a['fecha'], $b['fecha']);
            if ($fechaCmp !== 0 ) return $fechaCmp;
            $orden = ['alta' => 0 , 'media' =>1 , 'info' =>2];
            return ($orden[$a['severidad']]?? 3) <=> ($orden[$b['severidad']] ?? 3);
        });

        return response()->json(['alertas' => $alertas]);
    }

    private function alertasAusentes(Carbon $desde, Carbon $hasta , ?int $areaId): array 
    {
        $alertas = [];
        $resolver = new MarkingResolver();

        $programaciones = $this->getProgramaciones($desde, $hasta, $areaId);

        foreach($programaciones as $prog){
           foreach (CarbonPeriod :: create($desde->toDateString(), $hasta->toDateString()) as $dia){

             if ($dia->lt($prog->start_date) || $dia->gt($prog->end_date)) continue;

              $diaSemana = (int) $dia->isoFormat('E');
              if($prog->work_days !== null && !in_array($diaSemana, $prog->work_days)) continue;

              $override = $prog->overrides->firstWhere('date', $dia->toDateString());
              $calendar = $override ? $override->calendar : $prog->calendar;

              if(!$calendar) continue;

              $sesiones = $resolver->getDailyWork(
                $prog->employee_uid,
                $dia->copy(),
                ['shift_type' => $calendar->shift_type ?? 'D', 'entrada' => $calendar->hora_entrada, 'salida' => $calendar->hora_salida]
             );

             if($sesiones === null ) { 
                $alertas[] = [
                    'tipo' => 'ausente',
                    'severidad' => 'alta',
                    'fecha' => $dia->toDateString(),
                    'empleado' =>[
                        'userid' => $prog->employee->uid,
                        'name' => $prog->employee->name,
                    ],
                    'area' => $prog->area->nombre ?? null,
                    'detalle' => "Tenia turno {$calendar->hora_entrada}-{$calendar->hora_salida} ({$calendar->shift_type}) y no registro marcaciones ",

                  ];
                }  

            }
         }
        return $alertas;
    }

    private function alertasFueraDeHorario(Carbon $desde, Carbon $hasta, ?int $areaId):array
    {
        $alertas = [];
        $toleranciaMin = 15;

        $programaciones = $this->getProgramaciones($desde, $hasta , $areaId);

        foreach ($programaciones as $prog){
            foreach (CarbonPeriod::create($desde->toDateString(), $hasta->toDateString()) as $dia){

          if($dia->lt($prog->start_date) || $dia->gt($prog->end_date)) continue;

         $diaSemana = (int) $dia->isoFormat('E');
         if($prog->work_days !== null && !in_array ($diaSemana, $prog->work_days)) continue;

         $override = $prog->overrides->firstWhere('date', $dia->toDateString());
         $calendar = $override ? $override->calendar : $prog->calendar;
         if(!$calendar ) continue;

         $entradaEsperada = Carbon::parse($dia->toDateString() . ' ' . $calendar->hora_entrada , config('app.timezone'));
         $salidaEsperada = Carbon::parse($dia->toDateString() . ' ' . $calendar->hora_salida , config('app.timezone'));

         if ($calendar->shift_type === 'N' && $salidaEsperada->lte($entradaEsperada)){
            $salidaEsperada->addDay();
            }

          // Usar la misma ventana que MarkingResolver para turnos diurnos:
         // entrada - 2h (mín. 00:00 del día) hasta 06:00 del día siguiente.
         // Así no se detecta como "fuera de horario" una marcación que
         // getDailyWork ni siquiera consideraría válida para ese turno.
         $ventanaInicio = $entradaEsperada->copy()->subHours(2);
         if ($ventanaInicio->lt($dia->copy()->startOfDay())) {
             $ventanaInicio = $dia->copy()->startOfDay();
         }
         $ventanaFin = $dia->copy()->addDay()->setTime(6, 0, 0);
         if ($calendar->shift_type === 'N') {
             $ventanaInicio = $dia->copy()->setTime(12, 0, 0);
             $ventanaFin    = $dia->copy()->addDay()->setTime(12, 0, 0);
         }

         $marcaciones = MarkingLog::where('empleado_uid', $prog->employee_uid)
             ->whereBetween('timestamp', [$ventanaInicio, $ventanaFin])
             ->orderBy('timestamp')
             ->get();

          if ($marcaciones->isEmpty()) continue;

          $primera = Carbon::parse($marcaciones->first()->timestamp);
          $diffEntrada = $primera->diffInMinutes($entradaEsperada, false);

         if($diffEntrada > $toleranciaMin){
              $alertas[] = [
                'tipo' => 'fuera_de_horario',
                'severidad' => 'media',
                'fecha' => $dia->toDateString(),
                'empleado' => [
                    'userid' => $prog->employee->uid,
                    'name' => $prog->employee->name,
                ],
                'area' => $prog->area->nombre ?? null,
                'detalle' => "Entrada esperada {$calendar->hora_entrada}, marco a las {$primera->format('H:i')} ({$diffEntrada} min tarde).",
             ];
           }
        }

    }
    return $alertas;
}
  private function alertasDiasSeguidos(Carbon $desde , Carbon $hasta, ?int $areaId) : array 
{
    $alertas = [];
    $limiteDias = 3;

    $programaciones = $this->getProgramaciones($desde, $hasta, $areaId);

    $porEmpleado = $programaciones->groupBy('employee_uid');
    foreach ($porEmpleado as $userid => $progs){
        $diasSinMarcar = 0;
        $inicioRacha = null;

        foreach (CarbonPeriod::create($desde->toDateString(), $hasta->toDateString()) as $dia){

        $tieneTurno = false;
        foreach ($progs as $prog) { 
            if($dia->lt($prog->start_date) || $dia->gt($prog->end_date)) continue;
            $diaSemana = (int) $dia->isoFormat('E');
            if($prog->work_days !== null && !in_array($diaSemana , $prog->work_days)) continue;
            $tieneTurno = true;
            break;
        }
        if(!$tieneTurno){
            $diasSinMarcar = 0;
            $inicioRacha = null;
            continue;
        }
        $marcaciones = MarkingLog::where('empleado_uid', $userid)
         ->whereDate('fecha' , $dia->toDateString())
         ->exists();

         if(!$marcaciones){
            if($diasSinMarcar === 0 ) $inicioRacha = $dia->toDateString();
            $diasSinMarcar++;

            if($diasSinMarcar >= $limiteDias){
                $empleado = $progs->first()->employee;
                $alertas[] = [
                    'tipo' => 'dias_seguidos',
                    'severidad' => 'alta',
                    'fecha' => $dia->toDateString(),
                    'empleado' => [
                        'userid' => $empleado->uid,
                        'name' => $empleado->name,
                    ],
                    'area' => $progs->first()->area->nombre?? null,
                    'detalle' => "{$diasSinMarcar} dias consecutivos sin marcar desde {$inicioRacha}.",
                    ];
                    break;
            }
         }else{
            $diasSinMarcar = 0;
            $inicioRacha = null;
         }
        }
    }
    return $alertas;
}
    private function alertasSobreCupo(Carbon $desde, Carbon $hasta, ?int $areaId) : array
    {
        $alertas = [];
        $tiposPorFecha = OperatingCalendar::daysInRange($desde->toDateString(), $hasta->toDateString());

        if (empty($tiposPorFecha)) return [];

        $areasQuery = \App\Models\Area::query();
        if ($areaId) $areasQuery->where('id' , $areaId);
        $areas = $areasQuery->get();

        foreach($areas as $area){ 
            $minimosPorTipo = OperatingCalendar::minStaffForArea($area->id);
            if(empty($minimosPorTipo)) continue;

            foreach ($tiposPorFecha as $fecha => $tipo){
                if(!isset($minimosPorTipo[$tipo['id']])) continue;

                $minimo = $minimosPorTipo[$tipo['id']];

                $programados = Programations::where('area_id' , $area->id)
                ->whereIn('status' , ['Programado', 'Completado'])
                ->where('start_date', '<=' , $fecha)
                ->where('end_date', '>=', $fecha)
                ->get()
                ->filter(function ($prog) use ($fecha){
                    $diaSemana = (int) Carbon::parse($fecha)->isoFormat('E');
                    return $prog->work_days === null ||  in_array($diaSemana, $prog->work_days);

                })
                ->count();
              If ($programados > $minimo){ 
                $alertas[] = [
                    'tipo' => 'sobrecupo',
                    'severidad' => 'media',
                    'fecha' => $fecha,
                    'empleado' => null,
                    'area' => $area->nombre,
                    'detalle' => "{$programados} personas programadas en Area \"{$area->nombre}\" (maximo permitido para dia tipo {$tipo['name']}: {$minimo}).",

                ];
              }
            }
        }
        return $alertas;
    }
    private function alertasCambioUltimaHora(Carbon $desde , Carbon $hasta, ?int $areaId) : array
    {
        $alertas = [];
        $query = Programations::with(['employee' , 'area'])
          ->whereIn('status', ['Programado' , 'Completado'])
          ->where('start_date', '<=', $hasta->toDateString())
          ->where('end_date', '>=' , $desde->toDateString());

          if ($areaId) $query->where('area_id', $areaId);
          $programaciones = $query->get();
          foreach ($programaciones as $prog){
            $fechaReferencia = Carbon::parse($prog->start_date, config('app.timezone'))->startOfDay();
            $updatedAt       = Carbon::parse($prog->updated_at, config('app.timezone'));
            $createdAt       = Carbon::parse($prog->created_at, config('app.timezone'));

            $esUltimaHora = $updatedAt->diffInHours($fechaReferencia, false) >= 0
             && $updatedAt->diffInHours($fechaReferencia)<= 24;

            $esCreadoUltimaHora = $createdAt->diffInHours($fechaReferencia, false) >= 0
            && $createdAt->diffInHours($fechaReferencia)<= 24;


            if($esUltimaHora || $esCreadoUltimaHora){
                $accion = ($esCreadoUltimaHora && $createdAt->eq($updatedAt)) ? 'creada' : 'modificada';
                $cuando = $esUltimaHora ? $updatedAt->format('d/m H:i') : $createdAt->format('d/m H:i');

                $alertas[] = [
                    'tipo'  =>'cambio_ultima_hora',
                    'severidad' => 'info',
                    'fecha' => Carbon::parse($prog->start_date)->toDateString(),
                    'empleado' => [
                        'userid' => $prog->employee->uid,
                        'name' => $prog->employee->name,
                    ],
                    'area' => $prog->area->nombre ?? null,
                    'detalle' => "Programacion {$accion} el {$cuando}, menos de 24 horas anes del inicio del turno.",
                ];
            }
          }
          return $alertas;
    }

    private function alertasMarcacionSinProgramacion(Carbon $desde, Carbon $hasta, ?int $areaId): array
    {
        $alertas = [];

        // Construir mapa [employee_uid][fecha] de días con turno asignado en el rango
        $progQuery = Programations::whereIn('status', ['Programado', 'Completado'])
            ->where('start_date', '<=', $hasta->toDateString())
            ->where('end_date',   '>=', $desde->toDateString());

        if ($areaId) $progQuery->where('area_id', $areaId);
        $programaciones = $progQuery->get();

        $diasConTurno = []; // [employee_uid][fecha] = true
        foreach ($programaciones as $prog) {
            $inicio = Carbon::parse($prog->start_date)->max($desde);
            $fin    = Carbon::parse($prog->end_date)->min($hasta);
            foreach (CarbonPeriod::create($inicio, $fin) as $dia) {
                $diaSemana = (int) $dia->isoFormat('E');
                if ($prog->work_days !== null && !in_array($diaSemana, $prog->work_days)) continue;
                $diasConTurno[$prog->employee_uid][$dia->toDateString()] = true;
            }
        }

        // Obtener todas las marcaciones del rango (con relación employee para nombre y área)
        $marcaciones = MarkingLog::with('employee.area')
            ->whereBetween('fecha', [$desde->toDateString(), $hasta->toDateString()])
            ->get()
            ->groupBy(fn($m) => $m->empleado_uid . '|' . \Carbon\Carbon::parse($m->fecha)->toDateString());

        foreach ($marcaciones as $key => $grupo) {
            [$userid, $fecha] = explode('|', $key, 2);

            // Tiene turno asignado ese día → no es alerta
            if (!empty($diasConTurno[$userid][$fecha])) continue;

            $empleado = $grupo->first()->employee;
            if (!$empleado) continue;

            // Si hay filtro de área, solo alertar empleados que pertenecen a esa área
            if ($areaId && $empleado->area_id !== $areaId) continue;

            $horas   = $grupo->pluck('hora')->filter()->sort()->values();
            $detalle = "Marcó sin tener turno programado ese día";
            if ($horas->isNotEmpty()) {
                $detalle .= " (marcaciones: " . $horas->implode(', ') . ")";
            }

            $alertas[] = [
                'tipo'      => 'marcacion_sin_programacion',
                'severidad' => 'media',
                'fecha'     => $fecha,
                'empleado'  => ['userid' => $empleado->uid, 'name' => $empleado->name],
                'area'      => $empleado->area?->nombre ?? null,
                'detalle'   => $detalle,
            ];
        }

        return $alertas;
    }

    private function alertasSinMarcacionSalida(Carbon $desde, Carbon $hasta, ?int $areaId): array
    {
        $alertas = [];
        $ahora   = Carbon::now(config('app.timezone'));

        $programaciones = $this->getProgramaciones($desde, $hasta, $areaId);

        foreach ($programaciones as $prog) {
            foreach (CarbonPeriod::create($desde->toDateString(), $hasta->toDateString()) as $dia) {
                if ($dia->lt($prog->start_date) || $dia->gt($prog->end_date)) continue;

                $diaSemana = (int) $dia->isoFormat('E');
                if ($prog->work_days !== null && !in_array($diaSemana, $prog->work_days)) continue;

                $override = $prog->overrides->firstWhere('date', $dia->toDateString());
                $calendar = $override ? $override->calendar : $prog->calendar;
                if (!$calendar || !$calendar->hora_salida) continue;

                $salidaEsperada = Carbon::parse($dia->toDateString() . ' ' . $calendar->hora_salida, config('app.timezone'));
                if ($calendar->shift_type === 'N' && $salidaEsperada->lte(
                    Carbon::parse($dia->toDateString() . ' ' . $calendar->hora_entrada, config('app.timezone'))
                )) {
                    $salidaEsperada->addDay();
                }

                // Solo alertar si ya pasó la hora de salida esperada
                if ($ahora->lt($salidaEsperada)) continue;

                $marcaciones = MarkingLog::where('empleado_uid', $prog->employee_uid)
                    ->whereDate('fecha', $dia->toDateString())
                    ->orderBy('timestamp')
                    ->get();

                // Sin ninguna marcación → lo cubre alertasAusentes, no duplicar
                if ($marcaciones->isEmpty()) continue;

                // Si tiene solo una marcación (entrada sin salida)
                if ($marcaciones->count() < 2) {
                    $ultima = Carbon::parse($marcaciones->last()->timestamp);

                    $alertas[] = [
                        'tipo'      => 'sin_marcacion_salida',
                        'severidad' => 'media',
                        'fecha'     => $dia->toDateString(),
                        'empleado'  => [
                            'userid'  => $prog->employee->uid,
                            'name' => $prog->employee->name,
                        ],
                        'area'    => $prog->area->nombre ?? null,
                        'detalle' => "No registró salida. Última marcación: {$ultima->format('H:i')} (salida esperada {$calendar->hora_salida}).",
                    ];
                }
            }
        }

        return $alertas;
    }

    private function getProgramaciones(Carbon $desde, Carbon $hasta,?int $areaId)
    {
        $query = Programations::with(['employee', 'area', 'calendar', 'overrides.calendar'])
           ->whereIn('status', ['Programado' , 'Completado'])
           ->where('start_date', '<=', $hasta->toDateString())
           ->where('end_date', '>=', $desde->toDateString());

           if ($areaId) $query->where('area_id', $areaId);

           return $query->get();
    }
}
