<?php

namespace App\Http\Controllers;

use App\Exports\WorkConsolidationExport;
use App\Http\Controllers\Concerns\EnsuresAreaAccess;
use App\Models\area;
use App\Models\Employee;
use App\Models\WorkConsolidation;
use App\Services\ConsolidationEngine;
use Carbon\Carbon;
use Illuminate\Http\Request;

class WorkConsolidationController extends Controller
{
    use EnsuresAreaAccess;

    protected ConsolidationEngine $engine;

    // ================================
    // Constructor se encarga para la iyeccion de dependencias de servicios
    // ================================

    public function __construct(ConsolidationEngine $engine)
    {
        $this->engine = $engine;
    }

    // Manejo de props para index

    public function indexPage()
    {
        // Todo el que no sea admin queda limitado a su propia área (mismo
        // criterio que Programaciones/Calendarios/Puestos): antes esta
        // pantalla mostraba empleados y consolidados de TODA la empresa.
        $user = auth()->user();
        $canSeeAll = $user->hasRole('admin') || $user->hasRole('admin_nomina') || $user->hasRole('aux_th') || $user->hasRole('aux_admin_th');
        $areaId = $canSeeAll ? null : $user->employee?->area_id;

        if (!$canSeeAll && !$areaId) {
            abort(403, 'Usuario sin empleado asociado');
        }

        $employees = Employee::with('area:id,nombre')
            ->when($areaId, fn($q) => $q->where('area_id', $areaId))
            ->select('uid', 'nombres', 'apellidos', 'area_id')
            ->orderByName()
            ->get();

        $areas = area::select('id', 'nombre')
            ->when($areaId, fn($q) => $q->where('id', $areaId))
            ->orderBy('nombre')
            ->get();

        // Paginación de consolidaciones
        $recordsPaginator = WorkConsolidation::orderBy('id', 'desc')
            ->when($areaId, fn($q) => $q->whereHas('employee', fn($eq) => $eq->where('area_id', $areaId)))
            ->Paginate(10);

        // ================================
        // Inicializar acumuladores globales
        // ================================
        $globalTotals = [
            'ordinary_day'           => 0,
            'ordinary_night'         => 0,
            'ordinary_festive_day'   => 0,
            'ordinary_festive_night' => 0,
            'extra_day'              => 0,
            'extra_night'            => 0,
            'extra_festive_day'      => 0,
            'extra_festive_night'    => 0,
            'unplanned'              => 0,
            'total_general'          => 0,
            'scheduled_hours'        => 0,
        ];

        // ================================
        // Transformar registros y sumar totales
        // ================================
        $consolidatedRecords = $recordsPaginator->through(function ($record) use (&$globalTotals) {

            $hours = [
                'ordinary_day'           => $record->ordinary_day,
                'ordinary_night'         => $record->ordinary_night,
                'ordinary_festive_day'   => $record->ordinary_festive_day,
                'ordinary_festive_night' => $record->ordinary_festive_night,
                'extra_day'              => $record->extra_day,
                'extra_night'            => $record->extra_night,
                'extra_festive_day'      => $record->extra_festive_day,
                'extra_festive_night'    => $record->extra_festive_night,
                'unplanned'              => $record->unplanned,
            ];

            // Total por registro (incluye unplanned)
            $total_hours = array_sum($hours);

            // ==== SUMAS GLOBALES ====
            foreach ($hours as $key => $value) {
                $globalTotals[$key] += $value;
            }

            $globalTotals['total_general'] += $total_hours;
            $globalTotals['scheduled_hours'] += $record->scheduled_hours;

            // ==== DEVOLVER REGISTRO TRANSFORMADO ====
            return [
                'id'              => $record->id,
                'employee_uid'    => $record->employee_uid,
                'week_start'      => $record->week_start,
                'week_end'        => $record->week_end,
                'scheduled_hours' => $record->scheduled_hours,
                'hours'           => $hours,
                'total_hours'     => $total_hours,
                // Marcado - programado: positivo = trabajó más de lo programado (extras/no
                // programado), negativo = trabajó menos de lo que debía.
                'hours_difference' => round($total_hours - $record->scheduled_hours, 2),
                'payload'         => $record->daily_breakdown,
            ];
        });

        // Enviar todo a React
        return inertia('WorkConsolidation/Index', [
            'employees'        => $employees,
            'areas'            => $areas,
            'consolidado'      => $consolidatedRecords,
            'totales_globales' => $globalTotals, // 👈 sumatorias listas para renderizar
            'currentRouteName' => 'consolidations',
        ]);
    }


    // Página de Control — vista de detalle por persona con clasificación de días

    public function controlPage()
    {
        $user   = auth()->user();
        $canSeeAll = $user->hasRole('admin') || $user->hasRole('admin_nomina') || $user->hasRole('aux_th') || $user->hasRole('aux_admin_th');
        $areaId = $canSeeAll ? null : $user->employee?->area_id;

        if (!$canSeeAll && !$areaId) {
            abort(403, 'Usuario sin empleado asociado');
        }

        $employees = Employee::with('area:id,nombre')
            ->when($areaId, fn($q) => $q->where('area_id', $areaId))
            ->select('uid', 'nombres', 'apellidos', 'area_id')
            ->orderByName()
            ->get()
            ->map(fn ($e) => [
                'uid'  => $e->uid,
                'name' => trim($e->nombres . ' ' . $e->apellidos),
                'area' => $e->area?->nombre,
            ]);

        $areas = area::select('id', 'nombre', 'grupo')
            ->when($areaId, fn($q) => $q->where('id', $areaId))
            ->orderBy('grupo')->orderBy('nombre')
            ->get();

        // Consolidados existentes — sin paginar para que el frontend pueda filtrar/navegar
        // Subareas (work_positions con attraction)
        $workPositions = \DB::table('work_positions')
            ->select('id', 'area_id', 'attraction')
            ->when($areaId, fn($q) => $q->where('area_id', $areaId))
            ->get()
            ->groupBy('area_id');

        $consolidados = WorkConsolidation::orderBy('week_start')
            ->when($areaId, fn($q) => $q->whereHas('employee', fn($eq) => $eq->where('area_id', $areaId)))
            ->with('employee:uid,nombres,apellidos,area_id,empresa')
            ->get()
            ->map(function ($r) use ($workPositions) {
                $emp       = $r->employee;
                $aId       = $emp?->area_id;
                $wpGroup   = $aId ? ($workPositions->get($aId) ?? collect()) : collect();
                $subareas  = $wpGroup->pluck('attraction')->unique()->filter()->values();
                $extraH    = (float) $r->extra_day + $r->extra_night + $r->extra_festive_day + $r->extra_festive_night;
                $totalH    = (float) $r->ordinary_day + $r->ordinary_night
                    + $r->ordinary_festive_day + $r->ordinary_festive_night
                    + $extraH + $r->unplanned;
                return [
                    'id'              => $r->id,
                    'employee_uid'    => $r->employee_uid,
                    'employee_name'   => $emp ? trim($emp->nombres . ' ' . $emp->apellidos) : $r->employee_uid,
                    'employee_area_id'=> $aId,
                    'subareas'        => $subareas->toArray(),
                    'es_temporal'     => $emp?->empresa === '2',
                    'week_start'      => $r->week_start,
                    'week_end'        => $r->week_end,
                    'scheduled_hours' => $r->scheduled_hours,
                    'hours'           => [
                        'ordinary_day'           => $r->ordinary_day,
                        'ordinary_night'         => $r->ordinary_night,
                        'ordinary_festive_day'   => $r->ordinary_festive_day,
                        'ordinary_festive_night' => $r->ordinary_festive_night,
                        'extra_day'              => $r->extra_day,
                        'extra_night'            => $r->extra_night,
                        'extra_festive_day'      => $r->extra_festive_day,
                        'extra_festive_night'    => $r->extra_festive_night,
                        'unplanned'              => $r->unplanned,
                    ],
                    'extra_hours'     => $extraH,
                    'total_hours'     => $totalH,
                    'payload'         => $r->daily_breakdown,
                ];
            });

        return inertia('WorkConsolidation/Control', [
            'employees'        => $employees,
            'areas'            => $areas,
            'consolidados'     => $consolidados,
            'currentRouteName' => 'consolidations.control',
        ]);
    }

    // Generator de las facturas

    public function generator()
    {
        $user = auth()->user();
        $canSeeAll = $user->hasRole('admin') || $user->hasRole('admin_nomina') || $user->hasRole('aux_th') || $user->hasRole('aux_admin_th');
        $areaId = $canSeeAll ? null : $user->employee?->area_id;

        if (!$canSeeAll && !$areaId) {
            abort(403, 'Usuario sin empleado asociado');
        }

        $employees = Employee::with('area:id,nombre')
            ->when($areaId, fn($q) => $q->where('area_id', $areaId))
            ->select('uid', 'nombres', 'apellidos', 'area_id')
            ->orderByName()
            ->get();

        $areas = area::select('id', 'nombre')
            ->when($areaId, fn($q) => $q->where('id', $areaId))
            ->orderBy('nombre')
            ->get();

        return inertia('WorkConsolidation/Generator', [
            'employees' => $employees,
            'areas'     => $areas,
            'currentRouteName' => 'consolidations',
        ]);
    }

    /* =======================================================
     *  CONSOLIDADO DE SOLO LECTURA POR EMPLEADO
     *  (no persiste nada en work_consolidations; eso lo hace
     *  generateBulk/generateAndStore bajo el permiso "generar")
     * ======================================================= */

    // Semana que contiene la fecha indicada (o la semana actual)

    public function weekly(Request $request, string $uid)
    {
        $employee = Employee::where('uid', $uid)->firstOrFail();
        $this->ensureAreaAcces((int) $employee->area_id);

        $validated = $request->validate([
            'date' => 'nullable|date',
        ]);

        $anchor = isset($validated['date']) ? Carbon::parse($validated['date']) : Carbon::now();
        $from = $anchor->copy()->startOfWeek();
        $to = $anchor->copy()->endOfWeek();

        return response()->json($this->engine->consolidate($uid, $from, $to));
    }

    // Mes indicado (o el mes actual)

    public function monthly(Request $request, string $uid)
    {
        $employee = Employee::where('uid', $uid)->firstOrFail();
        $this->ensureAreaAcces((int) $employee->area_id);

        $validated = $request->validate([
            'year' => 'nullable|integer|min:2000|max:2100',
            'month' => 'nullable|integer|min:1|max:12',
        ]);

        $anchor = Carbon::create($validated['year'] ?? now()->year, $validated['month'] ?? now()->month, 1);
        $from = $anchor->copy()->startOfMonth();
        $to = $anchor->copy()->endOfMonth();

        return response()->json($this->engine->consolidate($uid, $from, $to));
    }

    // Rango de fechas libre

    public function range(Request $request, string $uid)
    {
        $employee = Employee::where('uid', $uid)->firstOrFail();
        $this->ensureAreaAcces((int) $employee->area_id);

        $validated = $request->validate([
            'from' => 'required|date',
            'to' => 'required|date|after_or_equal:from',
        ]);

        $from = Carbon::parse($validated['from'])->startOfDay();
        $to = Carbon::parse($validated['to'])->endOfDay();

        return response()->json($this->engine->consolidate($uid, $from, $to));
    }

    // Funcion Bulk

    /**
     * Calcula consolidados en tiempo real (sin guardar) para todos los empleados
     * del área/empresa en un mes dado. Devuelve el mismo formato que controlPage.
     */
    public function liveByMonth(Request $request)
    {
        $validated = $request->validate([
            'year'  => 'required|integer|min:2020|max:2100',
            'month' => 'required|integer|min:1|max:12',
        ]);

        $user      = auth()->user();
        $canSeeAll = $user->hasRole('admin') || $user->hasRole('admin_nomina') || $user->hasRole('aux_th') || $user->hasRole('aux_admin_th');
        $areaId    = $canSeeAll ? null : $user->employee?->area_id;

        if (!$canSeeAll && !$areaId) abort(403);

        $from = Carbon::create($validated['year'], $validated['month'], 1)->startOfDay();
        $to   = $from->copy()->endOfMonth()->endOfDay();

        // Empleados que tienen marcaciones en ese mes
        $uidsConMarcaciones = \DB::table('marking_logs')
            ->whereBetween('fecha', [$from->toDateString(), $to->toDateString()])
            ->when($areaId, fn($q) => $q->whereIn('empleado_uid',
                \App\Models\Employee::where('area_id', $areaId)->pluck('uid')
            ))
            ->distinct()->pluck('empleado_uid');

        // Empleados que ya tienen consolidado guardado en este mes
        $uidsConsolidados = WorkConsolidation::whereBetween('week_start', [$from->toDateString(), $to->toDateString()])
            ->when($areaId, fn($q) => $q->whereHas('employee', fn($eq) => $eq->where('area_id', $areaId)))
            ->distinct()->pluck('employee_uid');

        // Solo los que tienen marcaciones pero NO consolidado guardado
        $uidsLive = $uidsConMarcaciones->diff($uidsConsolidados)->values();

        $employees = Employee::with('area:id,nombre')
            ->whereIn('uid', $uidsLive)
            ->select('uid', 'nombres', 'apellidos', 'area_id', 'empresa')
            ->get();

        $workPositions = \DB::table('work_positions')
            ->select('id', 'area_id', 'attraction')
            ->when($areaId, fn($q) => $q->where('area_id', $areaId))
            ->get()->groupBy('area_id');

        // Dividir el mes en semanas lun-dom y consolidar cada una
        $consolidados = [];
        $weekId = -1; // IDs negativos para distinguirlos de los guardados

        foreach ($employees as $emp) {
            // Semanas del mes: lunes al domingo
            $cursor = $from->copy()->startOfWeek(Carbon::MONDAY);
            while ($cursor->lte($to)) {
                $wFrom = $cursor->copy()->max($from);
                $wTo   = $cursor->copy()->endOfWeek(Carbon::SUNDAY)->min($to);

                // Solo si hay marcaciones del empleado en esta semana
                $hasMarcaciones = \DB::table('marking_logs')
                    ->where('empleado_uid', $emp->uid)
                    ->whereBetween('fecha', [$wFrom->toDateString(), $wTo->toDateString()])
                    ->exists();

                if ($hasMarcaciones) {
                    $result  = $this->engine->consolidate($emp->uid, $wFrom, $wTo);
                    // Filtrar payload solo a días dentro del rango wFrom–wTo
                    $days = collect($result['days'] ?? [])->filter(function ($_, $fecha) use ($wFrom, $wTo) {
                        return $fecha >= $wFrom->toDateString() && $fecha <= $wTo->toDateString();
                    })->all();
                    // Recalcular totales solo con los días filtrados
                    $keys = ['ordinary_day','ordinary_night','ordinary_festive_day','ordinary_festive_night',
                             'extra_day','extra_night','extra_festive_day','extra_festive_night','unplanned'];
                    $t = array_fill_keys($keys, 0.0);
                    foreach ($days as $day) {
                        foreach ($keys as $k) {
                            $t[$k] += $day['hours'][$k] ?? 0;
                        }
                    }
                    $extraH  = $t['extra_day'] + $t['extra_night'] + $t['extra_festive_day'] + $t['extra_festive_night'];
                    $totalH  = array_sum($t);
                    $aId     = $emp->area_id;
                    $wpGroup = $aId ? ($workPositions->get($aId) ?? collect()) : collect();
                    $subareas = $wpGroup->pluck('attraction')->unique()->filter()->values();

                    $consolidados[] = [
                        'id'               => $weekId--,
                        'employee_uid'     => $emp->uid,
                        'employee_name'    => trim($emp->nombres . ' ' . $emp->apellidos),
                        'employee_area_id' => $aId,
                        'subareas'         => $subareas->toArray(),
                        'es_temporal'      => $emp->empresa === '2',
                        'week_start'       => $wFrom->toDateString(),
                        'week_end'         => $wTo->toDateString(),
                        'scheduled_hours'  => $result['scheduled_hours'],
                        'hours'            => $t,
                        'extra_hours'      => $extraH,
                        'total_hours'      => $totalH,
                        'payload'          => $days,
                        'is_live'          => true,
                    ];
                }

                $cursor->addWeek();
            }
        }

        return response()->json(['consolidados' => $consolidados]);
    }

    public function generateBulk(Request $request)
    {
        $validated = $request->validate([
            'mode'          => 'required|in:persona,area,universal',
            'employee_uid'  => 'nullable|string',
            'area_id'       => 'nullable|integer|exists:areas,id',
            'from'          => 'required|date',
            'to'            => 'required|date|after_or_equal:from',
        ]);

        $from = Carbon::parse($validated['from'])->startOfDay();
        $to   = Carbon::parse($validated['to'])->endOfDay();

        $mode = $validated['mode'];

        // ==========================================================
        // 1. Validar que el usuario tenga acceso al alcance pedido
        //    (mismas reglas que Programaciones/Calendarios/Puestos:
        //    todo el que no sea admin queda limitado a su propia área)
        // ==========================================================

        if ($mode === 'universal' && !auth()->user()->hasRole('admin') && !auth()->user()->hasRole('admin_nomina')) {
            abort(403, 'Solo un administrador puede generar el consolidado universal.');
        }

        if ($mode === 'area') {
            if (!$validated['area_id']) {
                return response()->json([
                    'success' => false,
                    'message' => 'Debe seleccionar un área'
                ], 422);
            }
            $this->ensureAreaAcces((int) $validated['area_id']);
        }

        if ($mode === 'persona') {
            if (!$validated['employee_uid']) {
                return response()->json([
                    'success' => false,
                    'message' => 'Debe seleccionar un empleado'
                ], 422);
            }

            $targetEmployee = Employee::where('uid', $validated['employee_uid'])->first();

            if (!$targetEmployee) {
                return response()->json([
                    'success' => false,
                    'message' => 'El empleado seleccionado no existe.'
                ], 404);
            }

            $this->ensureAreaAcces((int) $targetEmployee->area_id);
        }

        // ==========================================================
        // 2. Determinar empleados a procesar según el modo
        // ==========================================================

        if ($mode === 'persona') {
            $uids = [$validated['employee_uid']];
        } elseif ($mode === 'area') {
            $uids = Employee::where('area_id', $validated['area_id'])
                ->pluck('uid')
                ->toArray();
        } else { // universal
            $uids = Employee::pluck('uid')->toArray();
        }

        if (empty($uids)) {
            return response()->json([
                'success' => false,
                'message' => 'No hay empleados para procesar.'
            ], 404);
        }

        // ==========================================================
        // 3. Ejecutar tu motor para cada empleado usando generateAndStore()
        // ==========================================================

        $processed = [];

        foreach ($uids as $uid) {
            $response = $this->generateAndStore($uid, $from, $to);

            // generateAndStore() retorna un JSON Response → extraemos el contenido
            $processed[] = json_decode($response->getContent(), true);
        }

        // ==========================================================
        // 4. Respuesta ligera para el frontend
        // ==========================================================

        return response()->json([
            'success' => true,
            'processed_count' => count($processed),
            'range' => [
                'from' => $from->toDateString(),
                'to'   => $to->toDateString()
            ],
            'results' => $processed
        ]);
    }

    // Exportación a Excel del consolidado ya guardado en work_consolidations, respetando el
    // mismo alcance por área que indexPage() (no-admin queda limitado a su propia área) y los
    // mismos filtros opcionales de empleado/área que la pantalla usa para paginar.

    public function export(Request $request)
    {
        $user = auth()->user();
        $canSeeAll = $user->hasRole('admin') || $user->hasRole('admin_nomina') || $user->hasRole('aux_th') || $user->hasRole('aux_admin_th');
        $areaId = $canSeeAll ? null : $user->employee?->area_id;

        if (!$canSeeAll && !$areaId) {
            abort(403, 'Usuario sin empleado asociado');
        }

        $validated = $request->validate([
            'employee_uid' => 'nullable|string|exists:employees,uid',
            'area_id'      => 'nullable|integer|exists:areas,id',
        ]);

        if ($validated['area_id'] ?? null) {
            $this->ensureAreaAcces((int) $validated['area_id']);
        }

        $records = WorkConsolidation::with('employee:uid,nombres,apellidos,area_id')
            ->when($areaId, fn($q) => $q->whereHas('employee', fn($eq) => $eq->where('area_id', $areaId)))
            ->when($validated['area_id'] ?? null, fn($q) => $q->whereHas('employee', fn($eq) => $eq->where('area_id', $validated['area_id'])))
            ->when($validated['employee_uid'] ?? null, fn($q) => $q->where('employee_uid', $validated['employee_uid']))
            ->orderBy('week_start')
            ->orderBy('employee_uid')
            ->get();

        $rangeLabel = $records->isNotEmpty()
            ? $records->min('week_start') . ' a ' . $records->max('week_end')
            : now()->toDateString();

        return \Maatwebsite\Excel\Facades\Excel::download(
            new WorkConsolidationExport($records, $rangeLabel),
            'consolidado-horas-' . now()->format('Y-m-d_His') . '.xlsx'
        );
    }

    /* =======================================================
     *  FUNCIÓN ÚNICA PARA GENERAR Y GUARDAR CONSOLIDADO
     * ======================================================= */
    private function generateAndStore(string $employeeUid, Carbon $from, Carbon $to)
    {
        $result = $this->engine->consolidate($employeeUid, $from, $to);
        $t = $result['totals'];

        // Eliminar registros anteriores que se solapan con este rango para evitar duplicados
        WorkConsolidation::where('employee_uid', $employeeUid)
            ->where('week_start', '<=', $to->toDateString())
            ->where('week_end',   '>=', $from->toDateString())
            ->delete();

        $record = WorkConsolidation::updateOrCreate(
            [
                'employee_uid' => $employeeUid,
                'week_start'   => $from->toDateString(),
                'week_end'     => $to->toDateString(),
            ],
            [
                'scheduled_hours'       => $result['scheduled_hours'],

                'ordinary_day'          => $t['ordinary_day'],
                'ordinary_night'        => $t['ordinary_night'],
                'ordinary_festive_day'  => $t['ordinary_festive_day'],
                'ordinary_festive_night' => $t['ordinary_festive_night'],

                'extra_day'             => $t['extra_day'],
                'extra_night'           => $t['extra_night'],
                'extra_festive_day'     => $t['extra_festive_day'],
                'extra_festive_night'   => $t['extra_festive_night'],

                'unplanned'             => $t['unplanned'],

                'daily_breakdown'       => $result['days'],
            ]
        );

        return response()->json([
            'success'   => true,
            'stored_id' => $record->id,
            'range'     => [
                'from' => $from->toDateString(),
                'to'   => $to->toDateString()
            ],
            'data'      => $result
        ]);
    }
}
