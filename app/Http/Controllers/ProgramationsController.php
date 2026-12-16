<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use App\Models\area;
use App\Models\calendars;
use App\Models\WorkPosition;
use App\Models\Employee;
use App\Models\ProgramationOverride;
use App\Models\Programations;
use App\Http\Controllers\Concerns\EnsuresAreaAccess;
use Inertia\Inertia;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;

class ProgramationsController extends Controller
{
    use EnsuresAreaAccess;

    /**
     * ============================
     * 
     *  Listado de las programaciones
     * 
     * ==============================
     * */

    public function getCard(Request $request)
    {
        $year = $request->query('year', now()->year);
        $month = $request->query('month', now()->month);

        $startOfMonth = sprintf('%04d-%02d-01', $year, $month);
        $endOfMonth = date('Y-m-t', strtotime($startOfMonth));

        $areas = DB::table('Programations')
            ->join('areas', 'Programations.area_id', '=', 'areas.id')
            ->select(
                'areas.id as area_id',
                'areas.nombre as area_name',
                DB::raw('COUNT(DISTINCT Programations.employee_uid) as employees_count'), // ← ¡Importante!
                DB::raw('GROUP_CONCAT(DISTINCT Programations.status SEPARATOR ",") as statuses')
            )
            ->where(function ($query) use ($startOfMonth, $endOfMonth) {
                $query->whereBetween('Programations.start_date', [$startOfMonth, $endOfMonth])
                    ->orWhereBetween('Programations.end_date', [$startOfMonth, $endOfMonth])
                    ->orWhere(function ($q) use ($startOfMonth, $endOfMonth) {
                        $q->where('Programations.start_date', '<=', $endOfMonth)
                            ->where('Programations.end_date', '>=', $startOfMonth);
                    });
            })
            ->groupBy('areas.id', 'areas.nombre')
            ->havingRaw('employees_count > 0')
            ->get();

        return response()->json($areas);
    }

    /**
     * ===========================================
     *
     *  Aplicar un turno como excepcion a uno o varios
     *  dias puntuales, para todos los empleados del
     *  area que esten programados esos dias
     *
     * ===========================================
     */

    public function bulkOverride(Request $request)
    {
        $validated = $request->validate([
            'area_id' => 'required|integer|exists:areas,id',
            'calendar_id' => 'required|exists:calendars,id',
            'dates' => 'required|array|min:1',
            'dates.*' => 'date',
        ]);

        $this->ensureAreaAcces($validated['area_id']);

        // Solo turnos del catálogo general del área, no personalizados de un empleado
        $calendar = calendars::where('id', $validated['calendar_id'])
            ->where('area_id', $validated['area_id'])
            ->where('is_custom', false)
            ->first();

        if (!$calendar) {
            throw \Illuminate\Validation\ValidationException::withMessages([
                'calendar_id' => 'El turno seleccionado no pertenece a esta área.',
            ]);
        }

        // Todas las excepciones del lote se aplican como una sola unidad: si una fecha a mitad
        // falla, se revierten también las anteriores en vez de dejar el override aplicado solo
        // a una parte de las fechas pedidas.
        $employeesAfectados = DB::transaction(function () use ($validated, $calendar) {
            $employeesAfectados = 0;

            foreach ($validated['dates'] as $date) {
                $isoWeekday = Carbon::parse($date)->isoWeekday();

                // Mismo criterio que coveredDates(): una fila con work_days
                // solo aplica a los días de la semana que realmente incluye.
                $programations = Programations::where('area_id', $validated['area_id'])
                    ->where('status', '!=', 'Cancelado')
                    ->where('start_date', '<=', $date)
                    ->where('end_date', '>=', $date)
                    ->get()
                    ->filter(fn ($p) => empty($p->work_days) || in_array($isoWeekday, $p->work_days, true));

                foreach ($programations as $programation) {
                    $this->upsertOverride($programation->id, $date, $validated['area_id'], $calendar->id, null, touchWorkPosition: false);

                    $employeesAfectados++;
                }
            }

            return $employeesAfectados;
        });

        return response()->json([
            'success' => true,
            'empleados_afectados' => $employeesAfectados,
        ]);
    }

    /**
     * Cambia el turno de un empleado en un día puntual (override individual).
     * Usado por admin_nomina y aux_th para editar programaciones ya creadas.
     */
    public function singleOverride(Request $request)
    {
        $validated = $request->validate([
            'programation_id' => 'required|integer|exists:programations,id',
            'date'            => 'required|date',
            'calendar_id'     => 'required|integer|exists:calendars,id',
        ]);

        $programation = Programations::with('overrides')->findOrFail($validated['programation_id']);
        $this->ensureAreaAcces($programation->area_id);

        ProgramationOverride::updateOrCreate(
            ['programation_id' => $validated['programation_id'], 'date' => $validated['date']],
            ['calendar_id' => $validated['calendar_id'], 'work_position_id' => $programation->work_position_id],
        );

        return response()->json(['ok' => true]);
    }

    /**
     * ===========================================
     *
     *  Retorno de los valores dinamicos para el detalle
     *
     * ===========================================
     */

    public function DinamicDetails(Request $request, int $area)
    {
        $this->ensureAreaViewAccess($area);

        $validated = $request->validate([
            'year' => 'required|integer',
            'month' => 'required|integer|min:1|max:12',
        ]);
        $coordinatorAreaIds = [];
        $currentUser = auth()->user();
        if ($currentUser->hasRole('coordinator')) {
            $coordinatorAreaIds = $currentUser->coordinatorAreaIds();
        }
        $areaModel = \App\Models\area::find($area);

        // include_pool=1 (pestaña Programar): en cada área se ofrece el personal de TODAS las
        // áreas del usuario — coordinador: sus áreas asignadas; resto de roles: las áreas del
        // mismo grupo. También trae a los empleados activos que aún no tienen ningún turno.
        if ($request->boolean('include_pool')) {
            $poolAreaIds = $coordinatorAreaIds;
            if (empty($poolAreaIds) && !$currentUser->hasRole('coordinator') && $areaModel?->grupo) {
                $poolAreaIds = \App\Models\area::where('grupo', $areaModel->grupo)->pluck('id')->map(fn ($id) => (int) $id)->all();
            }

            $scheduled = \App\Services\AreaScheduleQuery::forMonth($area, $validated['year'], $validated['month'], $poolAreaIds);
            $scheduledUids = $scheduled->pluck('uid')->all();

            $unscheduled = \App\Services\AreaScheduleQuery::activeEmployees($area, $poolAreaIds)
                ->reject(fn ($e) => in_array($e->uid, $scheduledUids, true))
                ->each(fn ($e) => $e->setRelation('programations', new \Illuminate\Database\Eloquent\Collection()));
            $unscheduled->load('contrato:id,name');

            // Primero el personal propio del área, luego el de las demás; cada bloque por nombre.
            $employees = $scheduled->concat($unscheduled)
                ->sortBy(fn ($e) => [(int) $e->area_id === $area ? 0 : 1, mb_strtolower($e->name ?? '')])
                ->values();
        } else {
            $employees = \App\Services\AreaScheduleQuery::forMonth($area, $validated['year'], $validated['month'], $coordinatorAreaIds);
        }

        return response()->json([
            'employees' => $employees,
            'scheduling_mode' => $areaModel?->scheduling_mode ?? 'fijo',
            'high_season_ranges' => \App\Services\OperatingCalendar::highSeasonRanges(),
        ]);
    }

    /**
     * ===========================================
     *
     *  Exportar a Excel la programación de un área/mes
     *  (mismos datos que DinamicDetails, en formato descargable)
     *
     * ===========================================
     */

    public function exportMonth(Request $request, int $area)
    {
        // ensureAreaViewAccess limita al coordinador a exportar solo su propia área.
        $this->ensureAreaViewAccess($area);

        $validated = $request->validate([
            'year' => 'required|integer',
            'month' => 'required|integer|min:1|max:12',
            // Opcional: cualquier fecha de la semana a exportar (se toma de lunes a domingo).
            'week_start' => 'nullable|date',
        ]);

        $areaModel = area::findOrFail($area);
        $weekStart = $this->normalizeWeekStart($validated['week_start'] ?? null);
        $employees = $weekStart !== null
            ? \App\Services\AreaScheduleQuery::forRange($area, $weekStart, Carbon::parse($weekStart)->addDays(6)->toDateString())
            : \App\Services\AreaScheduleQuery::forMonth($area, $validated['year'], $validated['month']);

        $fileName = sprintf(
            'programacion-%s-%s.xlsx',
            \Illuminate\Support\Str::slug($areaModel->nombre),
            $this->exportPeriodSlug($validated, $weekStart)
        );

        return \Maatwebsite\Excel\Facades\Excel::download(
            new \App\Exports\AreaScheduleExport(
                $employees,
                (int) $validated['year'],
                (int) $validated['month'],
                $areaModel->nombre,
                highSeasonRanges: \App\Services\OperatingCalendar::highSeasonRanges(),
                areaId: (int) $area,
                weekStart: $weekStart,
            ),
            $fileName
        );
    }

    /**
     * ===========================================
     *
     *  Exportar a Excel la programación de TODAS las áreas
     *  (una hoja por área en el mismo libro). Solo para roles
     *  que pueden ver más de un área a la vez.
     *
     * ===========================================
     */

    public function exportAllAreas(Request $request)
    {
        $user = auth()->user();

        // Admin / TH / nómina exportan todas las áreas; el coordinador, solo las suyas.
        $areaIds = null;
        if ($user->hasRole('coordinator') && !$user->hasRole('admin') && !$user->hasRole('aux_admin_th') && !$user->hasRole('aux_th') && !$user->hasRole('admin_nomina')) {
            $areaIds = $user->coordinatorAreaIds();
            if (empty($areaIds) && $user->employee?->area_id) {
                $areaIds = [(int) $user->employee->area_id];
            }
            if (empty($areaIds)) {
                abort(403, 'No tienes áreas asignadas.');
            }
        } elseif (!$user->hasRole('admin') && !$user->hasRole('aux_admin_th') && !$user->hasRole('aux_th') && !$user->hasRole('admin_nomina')) {
            abort(403, 'No tienes acceso a la programación de todas las áreas.');
        }

        $validated = $request->validate([
            'year' => 'required|integer',
            'month' => 'required|integer|min:1|max:12',
            // Opcional: cualquier fecha de la semana a exportar (se toma de lunes a domingo).
            'week_start' => 'nullable|date',
        ]);

        $weekStart = $this->normalizeWeekStart($validated['week_start'] ?? null);
        $fileName = sprintf('programacion-todas-las-areas-%s.xlsx', $this->exportPeriodSlug($validated, $weekStart));

        return \Maatwebsite\Excel\Facades\Excel::download(
            new \App\Exports\AllAreasScheduleExport((int) $validated['year'], (int) $validated['month'], $weekStart, $areaIds),
            $fileName
        );
    }

    /** Lunes (Y-m-d) de la semana que contiene $date, o null para exportar el mes completo. */
    private function normalizeWeekStart(?string $date): ?string
    {
        return $date ? Carbon::parse($date)->startOfWeek(Carbon::MONDAY)->toDateString() : null;
    }

    /** "2026-10" para un mes, "semana-2026-09-28" para una semana — parte del nombre del archivo. */
    private function exportPeriodSlug(array $validated, ?string $weekStart): string
    {
        return $weekStart !== null
            ? "semana-{$weekStart}"
            : sprintf('%d-%02d', $validated['year'], $validated['month']);
    }
    public function downloadTemplate(Request $request, int $area)
    {
        $this->ensureAreaViewAccess($area);
        $validated = $request->validate([
            'year' => 'required_without:start_date|integer',
            'month' => 'required_without:start_date|integer|min:1|max:12',
            // Período elegido en la pantalla (Desde + Duración): la plantilla empieza ese día.
            'start_date' => 'nullable|date_format:Y-m-d',
            'days' => 'nullable|required_with:start_date|integer|min:1|max:62',
        ]);
        $areaModel = area::findOrFail($area);
        $coordinatorAreaIds = [];
        $currentUser = auth()->user();
        if($currentUser->hasRole('coordinator')){
            $coordinatorAreaIds = $currentUser->coordinatorAreaIds();
        }
        $employees = \App\Services\AreaScheduleQuery::activeEmployees($area, $coordinatorAreaIds);
        // El período va siempre de lunes a domingo, igual que en la pantalla.
        $startDate = isset($validated['start_date'])
            ? \Carbon\Carbon::parse($validated['start_date'])->startOfWeek(\Carbon\Carbon::MONDAY)->toDateString()
            : null;

        // Si el día siguiente al último día del período es un lunes festivo, extender 1 día
        // (mismo criterio que la vista en pantalla para alargar la semana).
        if ($startDate !== null && isset($validated['days'])) {
            $lastDay = \Carbon\Carbon::parse($startDate)->addDays((int) $validated['days'] - 1);
            $dayAfterLast = $lastDay->copy()->addDay();
            if ($dayAfterLast->isoWeekday() === 1 && \App\Support\ColombianHolidays::isHoliday($dayAfterLast->toDateString())) {
                $validated['days'] = (int) $validated['days'] + 1;
            }
        }

        $year = $startDate ? (int) substr($startDate, 0, 4) : (int) $validated['year'];
        $month = $startDate ? (int) substr($startDate, 5, 2) : (int) $validated['month'];
        $fileName = sprintf(
            'plantilla-programacion-%s-%s.xlsx',
            \Illuminate\Support\Str::slug($areaModel->nombre),
            $startDate ?? sprintf('%d-%02d', $year, $month),
        );
        return \Maatwebsite\Excel\Facades\Excel::download(
             (new \App\Exports\AreaScheduleTemplateExport(
                $employees,
                $year,
                $month,
                $areaModel->nombre,
                $areaModel->scheduling_mode,
                (int) $area,
                $startDate,
                isset($validated['days']) ? (int) $validated['days'] : null,
             ))->withExtraAreas($coordinatorAreaIds),
             $fileName
        );
    }
    /**
     * Descarga la plantilla de programación para un grupo completo (una hoja por área).
     */
    public function downloadGroupTemplate(Request $request, string $grupo)
    {
        $user = auth()->user();
        $canSeeAll = $user->hasRole('admin') || $user->hasRole('admin_nomina')
            || $user->hasRole('aux_th') || $user->hasRole('aux_admin_th');
        // Coordinadores solo pueden descargar grupos a los que pertenece al menos una de sus áreas.
        if (!$canSeeAll && $user->hasRole('coordinator')) {
            $coordinatorAreaIds = $user->coordinatorAreaIds();
            $hasAreaInGroup = \App\Models\area::where('grupo', $grupo)
                ->whereIn('id', $coordinatorAreaIds)->exists();
            if (!$hasAreaInGroup) abort(403);
        } elseif (!$canSeeAll) {
            abort(403);
        }

        $validated = $request->validate([
            'year'       => 'required_without:start_date|integer',
            'month'      => 'required_without:start_date|integer|min:1|max:12',
            'start_date' => 'nullable|date_format:Y-m-d',
            'days'       => 'nullable|required_with:start_date|integer|min:1|max:62',
        ]);

        $startDate = isset($validated['start_date'])
            ? \Carbon\Carbon::parse($validated['start_date'])->startOfWeek(\Carbon\Carbon::MONDAY)->toDateString()
            : null;
        $year  = $startDate ? (int) substr($startDate, 0, 4) : (int) $validated['year'];
        $month = $startDate ? (int) substr($startDate, 5, 2) : (int) $validated['month'];

        $fileName = sprintf('plantilla-grupo-%s-%s.xlsx',
            \Illuminate\Support\Str::slug($grupo),
            $startDate ?? sprintf('%d-%02d', $year, $month),
        );

        return \Maatwebsite\Excel\Facades\Excel::download(
            new \App\Exports\GroupScheduleTemplateExport(
                $grupo, $year, $month, $startDate,
                isset($validated['days']) ? (int) $validated['days'] : null,
                // Coordinador: solo sus áreas, y en cada una el personal de todas ellas.
                (!$canSeeAll && $user->hasRole('coordinator')) ? $user->coordinatorAreaIds() : [],
            ),
            $fileName,
        );
    }

    /**
     * Importa la plantilla de grupo: procesa cada hoja como si fuera el área cuyo nombre coincide.
     */
    public function uploadGroupTemplate(Request $request, string $grupo)
    {
        $user = auth()->user();
        $canSeeAll = $user->hasRole('admin') || $user->hasRole('admin_nomina')
            || $user->hasRole('aux_th') || $user->hasRole('aux_admin_th');
        $coordinatorAreaIds = (!$canSeeAll && $user->hasRole('coordinator'))
            ? $user->coordinatorAreaIds() : [];

        // Áreas del grupo que el usuario puede programar
        $groupAreas = \App\Models\area::where('grupo', $grupo)->orderBy('nombre')->get();
        if (!$canSeeAll) {
            $groupAreas = $groupAreas->filter(fn ($a) => in_array($a->id, $coordinatorAreaIds, true));
            if ($groupAreas->isEmpty()) abort(403);
        }

        $request->validate([
            'file'  => 'required|file|mimes:xlsx',
            'year'  => 'required|integer',
            'month' => 'required|integer|min:1|max:12',
        ]);

        // Mapa nombre-de-hoja → área (coincidencia por nombre, insensible a mayúsculas/tildes)
        $areasByName = $groupAreas->keyBy(fn ($a) => mb_strtolower(trim($a->nombre)));

        $file = $request->file('file');

        $import = new \App\Imports\GroupScheduleTemplateImport(
            $grupo,
            (int) $request->year,
            (int) $request->month,
            $coordinatorAreaIds,
        );

        try {
            \Maatwebsite\Excel\Facades\Excel::import($import, $file->getRealPath(), null, \Maatwebsite\Excel\Excel::XLSX);
        } catch (\Illuminate\Validation\ValidationException $e) {
            return response()->json([
                'message' => 'El archivo tiene errores.',
                'errors'  => \Illuminate\Support\Arr::flatten($e->errors()),
            ], 422);
        } catch (\Throwable $e) {
            report($e);
            return response()->json(['message' => 'Error inesperado al procesar el archivo: ' . $e->getMessage()], 500);
        }

        if ($import->hasErrors()) {
            return response()->json([
                'message' => 'El archivo tiene errores y no se creó nada. Corrígelos y vuelve a subirlo.',
                'errors'  => $import->getErrors(),
                'issues'  => $import->getStaffingIssues(),
            ], 422);
        }

        $totalCreated  = $import->getTotalCreated();
        $totalAbsences = $import->getTotalAbsences();

        return response()->json([
            'message' => "Plantilla de grupo importada: {$totalCreated} programación(es) y {$totalAbsences} ausencia(s) creadas como borrador.",
        ]);
    }

    /**
     * ============================
     *
     *  Almacenamiento de la programacion
     *
     * ============================
     */

    /**
     * ===========================================
     *
     *  Validar el borrador completo de la pantalla de Programaciones antes de subirlo
     *  (fijos con su mínimo semanal, temporales solo cubriendo faltantes — ver
     *  WeeklyStaffingValidator). El borrador se sube después bloque por bloque con store(),
     *  así que la regla semanal solo se puede revisar aquí, con todos los bloques juntos.
     *
     * ===========================================
     */
    public function validateDraft(Request $request)
    {
        $user = auth()->user();

        $validated = $request->validate([
            'area_id' => 'required|exists:areas,id',
            'batches' => 'required|array|min:1',
            'batches.*.calendar_id' => 'required|exists:calendars,id',
            'batches.*.start_date' => 'required|date',
            'batches.*.end_date' => 'required|date',
            'batches.*.employees' => 'required|array|min:1',
            'batches.*.employees.*' => 'string',
            'batches.*.work_days' => 'nullable|array',
            'batches.*.work_days.*' => 'integer|between:1,7',
        ]);

        // Mismo criterio de área que store().
        $areaId = (int) $validated['area_id'];
        if ($user->hasRole('coordinator')) {
            $assignedAreaIds = $user->coordinatorAreaIds();
            if (!empty($assignedAreaIds)) {
                if (!in_array($areaId, $assignedAreaIds, true)) {
                    abort(403, 'No tienes acceso a esa área.');
                }
                // areaId ya es el del frontend — no se sobreescribe.
            } elseif ($user->employee?->area_id) {
                $areaId = (int) $user->employee->area_id;
            }
        } elseif ($user->hasRole('aux_admin_th') && $user->employee?->area_id) {
            $areaId = (int) $user->employee->area_id;
        }
        $this->ensureAreaAcces($areaId);

        $calendarsById = calendars::whereIn('id', array_column($validated['batches'], 'calendar_id'))->get()->keyBy('id');
        $overlay = [];
        $from = null;
        $to = null;
        foreach ($validated['batches'] as $batch) {
            $calendar = $calendarsById->get($batch['calendar_id']);
            $workDays = $batch['work_days'] ?? [];
            foreach (\Carbon\CarbonPeriod::create($batch['start_date'], $batch['end_date']) as $date) {
                if (!empty($workDays) && !in_array($date->isoWeekday(), $workDays, true)) {
                    continue;
                }
                foreach ($batch['employees'] as $uid) {
                    $overlay[$uid][$date->toDateString()] = [
                        'type' => 'shift',
                        'hora_entrada' => $calendar?->hora_entrada,
                        'hora_salida' => $calendar?->hora_salida,
                    ];
                }
            }
            $from = min($from ?? $batch['start_date'], $batch['start_date']);
            $to = max($to ?? $batch['end_date'], $batch['end_date']);
        }

        // Semanas completas (lunes a domingo) que toca el borrador: los días de esas semanas que
        // el borrador no trae se toman de lo ya guardado.
        $issues = \App\Services\WeeklyStaffingValidator::validate(
            $areaId,
            Carbon::parse($from)->startOfWeek(Carbon::MONDAY)->toDateString(),
            Carbon::parse($to)->endOfWeek(Carbon::SUNDAY)->toDateString(),
            $overlay,
        );

        return response()->json([
            'errors' => array_column($issues, 'message'),
            'issues' => $issues,
        ]);
    }

    public function store(Request $request)
    {
        $user = auth()->user();

        $validated = $request->validate([
            'area_id' => 'required|exists:areas,id',
            'calendar_id' => 'required|exists:calendars,id',
            'work_position_id' => 'nullable|exists:work_positions,id',
            'start_date' => 'required|date',
            'end_date' => 'required|date|after_or_equal:start_date',
            'duration' => 'nullable|integer|in:7,15,30,60',
            'employees' => 'required|array|min:1',
            'employees.*' => 'string|exists:employees,uid',
            'group_code' => 'nullable|string',
            'day_overrides' => 'nullable|string',
            'work_days' => 'nullable|array',
            'work_days.*' => 'integer|between:1,7',
        ]);

        // Validacion del area
        if ($user->hasRole('coordinator') || $user->hasRole('aux_admin_th')) {

            if ($user->hasRole('coordinator')) {
                // Coordinador multi-área: valida que el area_id enviado sea una de las suyas.
                $assignedAreaIds = $user->coordinatorAreaIds();
                if (!empty($assignedAreaIds)) {
                    if (!in_array((int) $validated['area_id'], $assignedAreaIds, true)) {
                        return response()->json(['message' => 'No tienes acceso a esa área.'], 403);
                    }
                    // area_id viene del frontend y ya está validado — no se sobreescribe.
                } else {
                    // Fallback: usa el área del employee si no tiene coordinator_areas.
                    if (!$user->employee) {
                        return response()->json(['message' => 'Usuario sin empleado asociado.'], 403);
                    }
                    if (!$user->employee->area_id) {
                        return response()->json(['message' => 'Tu usuario no tiene un área asignada. Pide a un administrador que te la asigne.'], 403);
                    }
                    $validated['area_id'] = $user->employee->area_id;
                }
            } else {
                // aux_admin_th: usa el área del employee.
                if (!$user->employee) {
                    return response()->json(['message' => 'Usuario sin empleado asociado.'], 403);
                }
                if (!$user->employee->area_id) {
                    return response()->json(['message' => 'Tu usuario no tiene un área asignada. Pide a un administrador que te la asigne.'], 403);
                }
                $validated['area_id'] = $user->employee->area_id;
            }
        }

        // Cierra el hueco para cualquier otro rol que llegue a tener
        // "programaciones.crear" en el futuro: sin esto, bastaba con mandar
        // cualquier area_id (solo se validaba que existiera) para crear
        // programaciones en un área ajena.
        $this->ensureAreaAcces((int) $validated['area_id']);

        if (!empty($validated['duration'])) {
            $expectedEndDate = Carbon::parse($validated['start_date'])
                ->addDays((int) $validated['duration'] - 1)
                ->toDateString();

            if ($validated['end_date'] !== $expectedEndDate) {
                return response()->json(['message' => 'El rango de fechas no coincide con la duración seleccionada.'], 422);
            }
        }

        // Determinar las áreas permitidas: la del área actual + todas las del coordinador
        $allowedAreaIds = [$validated['area_id']];
        $authUser = auth()->user();
        if ($authUser->hasRole('coordinator')) {
            $allowedAreaIds = array_unique(array_merge($allowedAreaIds, $authUser->coordinatorAreaIds()));
        }

        $employeesOutsideArea = Employee::whereIn('uid', $validated['employees'])
            ->where(function ($q) use ($allowedAreaIds) {
                $q->whereNull('area_id')->orWhereNotIn('area_id', $allowedAreaIds);
            })
            ->exists();

        if ($employeesOutsideArea) {
            return response()->json(['message' => 'No puedes programar empleados de otra área.'], 403);
        }

        // Turnos específicos por día definidos al crear (aplican a todos los empleados del lote)
        $dayOverrides = json_decode(
            $validated['day_overrides'] ?? '{}',
            true
        );

        // Creacion del codigo de grupo

        $groupCode = $validated['group_code'] ?? null;

        if (empty($groupCode)) {
            $lastGroup = Programations::where('group_code', 'like', 'ParCafe%')
                ->orderByDesc('id')
                ->value('group_code');

            $next = 1;
            if ($lastGroup && preg_match('/ParCafe(\d+)/', $lastGroup, $m)) {
                $next = ((int) $m[1]) + 1;
            }

            $groupCode = sprintf('ParCafe%02d', $next);
        }


        //Crear Programaciones

        // Todo el lote se guarda como una sola unidad: si un empleado a mitad del lote falla
        // (calendario/puesto ya no pertenece al área, etc.), se revierte TODO en vez de dejar
        // programaciones a medio crear para unos empleados sí y otros no. Además se serializa
        // por área (withAreaLock): sin esto, dos requests concurrentes para la MISMA área (dos
        // coordinadores, o un doble-submit) podrían leer "puesto libre" ambos antes de que
        // cualquiera escriba, y terminar los dos asignando el mismo puesto el mismo día — el
        // lock hace que el segundo espere a que el primero termine antes de leer nada.
        [$skippedEmployees, $skippedForPositionConflict, $replacedDaysTotal, $positionConflictDaysTotal] = $this->withAreaLock((int) $validated['area_id'], function () use ($validated, $dayOverrides, $groupCode) {
            return DB::transaction(function () use ($validated, $dayOverrides, $groupCode) {
            $skippedEmployees = [];
            $skippedForPositionConflict = [];
            $replacedDaysTotal = 0;
            $positionConflictDaysTotal = 0;

            // Mapa día -> puesto -> empleado que lo ocupa, precalculado con UNA sola query
            // para todo el área/rango en vez de una query por día por empleado (antes
            // positionTakenByOther() consultaba la BD por cada día de cada empleado del
            // lote — con 50 empleados x varios días eso eran cientos de queries). Se
            // actualiza en memoria conforme el propio lote va asignando puestos, para
            // que dos empleados de ESTE MISMO lote tampoco choquen entre sí.
            $occupiedByDayAndPosition = $this->loadOccupiedPositions(
                (int) $validated['area_id'],
                $validated['start_date'],
                $validated['end_date']
            );

            // Datos base compartidos por TODO el lote (mismo calendario/puesto para todos los
            // empleados de este envío) — antes se re-consultaban idénticos por cada empleado
            // dentro del loop; con lotes de decenas de empleados eran igual número de queries
            // redundantes devolviendo siempre la misma fila.
            $calendarId = $validated['calendar_id'];
            $workPositionId = $validated['work_position_id'] ?? null;
            $startDate = $validated['start_date'];
            $endDate = $validated['end_date'];
            $workDays = $validated['work_days'] ?? null;

            $calendar = calendars::where('id', $calendarId)
                ->where('area_id', $validated['area_id'])
                ->first();

            if (!$calendar) {
                throw \Illuminate\Validation\ValidationException::withMessages([
                    'calendar_id' => 'El turno seleccionado no pertenece a esta área.',
                ]);
            }

            if ($workPositionId) {
                $workPosition = WorkPosition::where('id', $workPositionId)
                    ->where('area_id', $validated['area_id'])
                    ->first();

                if (!$workPosition) {
                    throw \Illuminate\Validation\ValidationException::withMessages([
                        'work_position_id' => 'El puesto seleccionado no pertenece a esta área.',
                    ]);
                }
            }

            // Programaciones existentes de TODOS los empleados del lote que se solapan con el
            // rango, en una sola query (antes era una query idéntica salvo por employee_uid,
            // repetida dentro del loop por cada empleado del lote), agrupadas por empleado en
            // memoria para el chequeo de solapamiento de más abajo.
            $existingProgramationsByEmployee = Programations::whereIn('employee_uid', $validated['employees'])
                ->where('area_id', $validated['area_id'])
                ->where('status', '!=', 'Cancelado')
                ->where(function ($q) use ($startDate, $endDate) {
                    $q->whereBetween('start_date', [$startDate, $endDate])
                        ->orWhereBetween('end_date', [$startDate, $endDate])
                        ->orWhere(function ($q2) use ($startDate, $endDate) {
                            $q2->where('start_date', '<=', $startDate)
                                ->where('end_date', '>=', $endDate);
                        });
                })
                ->get()
                ->groupBy('employee_uid');

            foreach ($validated['employees'] as $employeeUid) {

                // 5 Días reales que cubre este lote para este empleado
                $newDays = $this->coveredDates($startDate, $endDate, $workDays);

                // 5b Un puesto solo puede tener UN empleado activo por día: si otro empleado ya
                // lo ocupa ese día, ese día puntual se descarta para este lote (no se crea
                // duplicado ni se le quita el puesto al que ya lo tenía).
                $hadDaysBeforePositionCheck = !empty($newDays);
                if ($workPositionId) {
                    $conflictDays = array_filter(
                        $newDays,
                        fn ($day) => isset($occupiedByDayAndPosition[$day][$workPositionId])
                            && $occupiedByDayAndPosition[$day][$workPositionId] !== $employeeUid
                    );
                    if (!empty($conflictDays)) {
                        $positionConflictDaysTotal += count($conflictDays);
                        $newDays = array_values(array_diff($newDays, $conflictDays));
                    }
                }

                if (empty($newDays)) {
                    if ($hadDaysBeforePositionCheck) {
                        $skippedForPositionConflict[] = $employeeUid;
                    } else {
                        $skippedEmployees[] = $employeeUid;
                    }
                    continue;
                }

                // 6 ¿Alguno de esos días ya estaba cubierto por otra programación
                // activa del mismo empleado EN ESTA MISMA ÁREA? En vez de rechazar
                // todo el lote por el choque (como antes), se reemplaza el turno de
                // ESE día puntual mediante una excepción — el resto del rango de la
                // fila vieja queda intacto. Se restringe a la misma área a propósito:
                // si el empleado cambió de área, sus filas viejas de la otra área no
                // deben pisarse con el calendar_id/work_position_id de esta área —
                // esos días quedan como "frescos" y crean una fila nueva aquí abajo.
                $existingProgramations = $existingProgramationsByEmployee->get($employeeUid) ?? collect();

                $dayToExistingProgramation = [];
                foreach ($existingProgramations as $existingProgramation) {
                    $existingDays = $this->coveredDates(
                        $existingProgramation->start_date->toDateString(),
                        $existingProgramation->end_date->toDateString(),
                        $existingProgramation->work_days
                    );
                    foreach ($existingDays as $day) {
                        if (in_array($day, $newDays, true)) {
                            $dayToExistingProgramation[$day] = $existingProgramation;
                        }
                    }
                }

                // 7 Días que ya estaban cubiertos: reemplazar vía excepción puntual
                foreach ($dayToExistingProgramation as $day => $existingProgramation) {
                    $this->upsertOverride($existingProgramation->id, $day, $validated['area_id'], $calendarId, $workPositionId);
                    $replacedDaysTotal++;
                }

                // 8 Días frescos (sin choque): crear programación(es) nueva(s),
                // agrupadas en rangos continuos porque una fila solo admite un
                // rango simple de start_date/end_date.
                $freshDays = array_values(array_diff($newDays, array_keys($dayToExistingProgramation)));
                sort($freshDays);

                foreach ($this->toContiguousDateRanges($freshDays) as $range) {
                    $newProgramation = Programations::create([
                        'employee_uid' => $employeeUid,
                        'type' => $calendar->shift_type,
                        'area_id' => $validated['area_id'],
                        'calendar_id' => $calendarId,
                        'work_position_id' => $workPositionId,
                        'start_date' => $range['start'],
                        'end_date' => $range['end'],
                        'status' => 'Programado',
                        'group_code' => $groupCode,
                        'work_days' => $workDays,
                    ]);

                    // 9 Turnos específicos por día (excepciones puntuales definidas al crear)
                    if (!empty($dayOverrides) && is_array($dayOverrides)) {
                        $this->applyDayOverrides($newProgramation, $dayOverrides, $validated['area_id'], $range['start'], $range['end']);
                    }
                }

                // Reflejar en el mapa en memoria que este empleado ya ocupa el puesto en TODOS
                // los días que terminó cubriendo este lote (reemplazados y frescos por igual),
                // para que el siguiente empleado del mismo lote también choque contra esto —
                // mismo efecto que antes tenía consultar la BD en vivo por cada empleado.
                if ($workPositionId) {
                    foreach ($newDays as $day) {
                        $occupiedByDayAndPosition[$day][$workPositionId] = $employeeUid;
                    }
                }
            }

            return [$skippedEmployees, $skippedForPositionConflict, $replacedDaysTotal, $positionConflictDaysTotal];
            });
        });


        if (!empty($skippedEmployees)) {
            $skippedNames = Employee::whereIn('uid', $skippedEmployees)->get(['nombres', 'apellidos'])->pluck('name')->implode(', ');
            return response()->json([
                'warning' => "⚠️ Se omitieron " . count($skippedEmployees) . " empleado(s): el rango de fechas no cubre ningún día real: {$skippedNames}",
            ]);
        }

        if (!empty($skippedForPositionConflict)) {
            $skippedNames = Employee::whereIn('uid', $skippedForPositionConflict)->get(['nombres', 'apellidos'])->pluck('name')->implode(', ');
            return response()->json([
                'warning' => "⚠️ Se omitieron " . count($skippedForPositionConflict) . " empleado(s) porque el puesto ya estaba ocupado por otro empleado en todos esos días: {$skippedNames}",
            ]);
        }

        if ($positionConflictDaysTotal > 0) {
            return response()->json([
                'warning' => "⚠️ Programación creada, pero {$positionConflictDaysTotal} día(s) no se asignaron porque el puesto ya estaba ocupado por otro empleado ese día.",
            ]);
        }

        if ($replacedDaysTotal > 0) {
            return response()->json([
                'success' => "✅ Programación creada correctamente ({$replacedDaysTotal} día(s) reemplazaron una programación existente).",
            ]);
        }

        return response()->json(['success' => '✅ Programación creada correctamente']);
    }

    /**
     * Serializa cualquier escritura de programación para UNA MISMA área usando un lock de
     * aplicación de MySQL (GET_LOCK): mientras un request tiene el lock de un área, cualquier
     * otro request para esa misma área espera. Cierra la ventana de carrera "leer puesto
     * libre -> escribir" entre dos requests concurrentes (dos coordinadores de la misma área,
     * o un doble-submit del mismo) — sin esto, ambos podían leer "libre" antes de que
     * cualquiera insertara, y los dos terminaban asignando el mismo puesto el mismo día.
     * Áreas distintas no se bloquean entre sí (el nombre del lock incluye el area_id).
     */
    public function withAreaLock(int $areaId, \Closure $callback)
    {
        $lockName = "programations_area_{$areaId}";

        // Hasta 10s esperando el lock antes de desistir (evita que un request cuelgue
        // indefinidamente si algo más se queda pegado sosteniendo el lock).
        $acquired = DB::selectOne('SELECT GET_LOCK(?, 10) AS acquired', [$lockName]);

        if (!$acquired || (int) $acquired->acquired !== 1) {
            abort(423, 'Esta área está siendo modificada por otro usuario en este momento. Intenta de nuevo en unos segundos.');
        }

        try {
            return $callback();
        } finally {
            DB::selectOne('SELECT RELEASE_LOCK(?) AS released', [$lockName]);
        }
    }

    /**
     * Mapa día ISO -> work_position_id -> employee_uid que lo ocupa, para TODAS las
     * programaciones activas del área que tocan el rango [startDate, endDate]. Reemplaza a
     * consultar la BD día por día por empleado (antes positionTakenByOther() hacía eso, una
     * query por cada combinación día/empleado del lote — cientos de queries para un lote
     * grande): con esto basta UNA query para todo el lote, sin importar cuántos empleados o
     * días cubra. Considera tanto el puesto de la fila como la excepción puntual de ese día
     * (una excepción que solo cambió el turno no trae puesto propio y ahí se sigue mirando el
     * de la fila) — mismo criterio que getWorkPositionIdForDay() en el frontend.
     */
    private function loadOccupiedPositions(int $areaId, string $startDate, string $endDate): array
    {
        $candidates = Programations::where('area_id', $areaId)
            ->where('status', '!=', 'Cancelado')
            ->whereNotNull('work_position_id')
            ->where('start_date', '<=', $endDate)
            ->where('end_date', '>=', $startDate)
            ->with(['overrides' => fn ($q) => $q->whereBetween('date', [$startDate, $endDate])])
            ->get();

        $occupiedByDayAndPosition = [];

        foreach ($candidates as $candidate) {
            $overridesByDate = $candidate->overrides->keyBy('date');

            foreach ($this->coveredDates($candidate->start_date->toDateString(), $candidate->end_date->toDateString(), $candidate->work_days) as $day) {
                if ($day < $startDate || $day > $endDate) {
                    continue;
                }

                $override = $overridesByDate->get($day);
                $effectiveWorkPositionId = ($override && $override->work_position_id !== null)
                    ? $override->work_position_id
                    : $candidate->work_position_id;

                if ($effectiveWorkPositionId !== null) {
                    $occupiedByDayAndPosition[$day][(int) $effectiveWorkPositionId] = $candidate->employee_uid;
                }
            }
        }

        return $occupiedByDayAndPosition;
    }

    /**
     * Agrupa fechas ISO ordenadas en rangos de días calendario consecutivos
     * (una fila de Programations solo admite un rango simple start/end).
     */
    public function toContiguousDateRanges(array $sortedDates): array
    {
        if (empty($sortedDates)) {
            return [];
        }

        $ranges = [];
        $start = $sortedDates[0];
        $prev = $sortedDates[0];

        for ($i = 1; $i < count($sortedDates); $i++) {
            $current = $sortedDates[$i];
            $expectedNext = Carbon::parse($prev)->addDay()->toDateString();

            if ($current === $expectedNext) {
                $prev = $current;
                continue;
            }

            $ranges[] = ['start' => $start, 'end' => $prev];
            $start = $current;
            $prev = $current;
        }

        $ranges[] = ['start' => $start, 'end' => $prev];

        return $ranges;
    }

    /**
     * ===========================================
     *
     *  Editar una programación existente
     *
     * ===========================================
     */

    public function update(Request $request, Programations $programation)
    {
        $this->ensureAreaAcces((int) $programation->area_id);

        $validated = $request->validate([
            'calendar_id' => 'required|exists:calendars,id',
            'work_position_id' => 'nullable|exists:work_positions,id',
            'start_date' => 'required|date',
            'end_date' => 'required|date|after_or_equal:start_date',
            'work_days' => 'nullable|array',
            'work_days.*' => 'integer|between:1,7',
        ]);

        // El calendario debe pertenecer al área de la programación
        $calendar = calendars::where('id', $validated['calendar_id'])
            ->where('area_id', $programation->area_id)
            ->first();

        if (!$calendar) {
            throw \Illuminate\Validation\ValidationException::withMessages([
                'calendar_id' => 'El turno seleccionado no pertenece a esta área.',
            ]);
        }

        // El puesto (si viene) debe pertenecer al área
        if (!empty($validated['work_position_id'])) {
            $workPosition = WorkPosition::where('id', $validated['work_position_id'])
                ->where('area_id', $programation->area_id)
                ->first();

            if (!$workPosition) {
                throw \Illuminate\Validation\ValidationException::withMessages([
                    'work_position_id' => 'El puesto seleccionado no pertenece a esta área.',
                ]);
            }
        }

        // Días solapados con OTRAS programaciones activas del mismo empleado en esta área:
        // en vez de rechazar la edición completa (como antes), se reemplaza el turno de
        // ESOS días puntuales mediante una excepción — mismo criterio que store(), para que
        // ambos flujos se comporten igual ante un choque de horarios. Ambos pasos (reemplazar
        // overrides + actualizar la fila) van en una transacción, y todo el bloque se
        // serializa por área (withAreaLock) para no correr al mismo tiempo que un store()/
        // update() concurrente sobre la misma área — mismo motivo que en store().
        $replacedDaysTotal = $this->withAreaLock((int) $programation->area_id, function () use ($programation, $validated, $calendar) {
            return DB::transaction(function () use ($programation, $validated, $calendar) {
            // Un puesto de trabajo solo puede tener UN empleado activo por día — mismo
            // chequeo que store() (loadOccupiedPositions), ausente aquí hasta ahora: sin
            // esto, editar una programación podía asignarle a un empleado un puesto que otro
            // empleado YA tiene ocupado ese mismo día, sin ningún aviso. Se hace DENTRO del
            // lock de área (igual que la revalidación de saldo en EmployeeAbsenceController)
            // para que no quede stale frente a un store()/update() concurrente sobre la
            // misma área.
            if (!empty($validated['work_position_id'])) {
                $occupiedByDayAndPosition = $this->loadOccupiedPositions(
                    (int) $programation->area_id,
                    $validated['start_date'],
                    $validated['end_date']
                );
                $newDays = $this->coveredDates($validated['start_date'], $validated['end_date'], $validated['work_days'] ?? null);
                $conflictDays = array_filter(
                    $newDays,
                    fn ($day) => isset($occupiedByDayAndPosition[$day][$validated['work_position_id']])
                        && $occupiedByDayAndPosition[$day][$validated['work_position_id']] !== $programation->employee_uid
                );
                if (!empty($conflictDays)) {
                    $conflictDay = reset($conflictDays);
                    $conflictName = Employee::where('uid', $occupiedByDayAndPosition[$conflictDay][$validated['work_position_id']])->value('name');
                    abort(422, "Ese puesto ya está ocupado por {$conflictName} el {$conflictDay}.");
                }
            }

            $replacedDaysTotal = $this->replaceOverlappingDays(
                $programation->employee_uid,
                (int) $programation->area_id,
                $validated['start_date'],
                $validated['end_date'],
                $validated['work_days'] ?? null,
                (int) $validated['calendar_id'],
                $validated['work_position_id'] ?? null,
                $programation->id
            );

            $programation->update([
                'calendar_id' => $validated['calendar_id'],
                'type' => $calendar->shift_type,
                'work_position_id' => $validated['work_position_id'] ?? null,
                'start_date' => $validated['start_date'],
                'end_date' => $validated['end_date'],
                'work_days' => $validated['work_days'] ?? null,
            ]);

            return $replacedDaysTotal;
            });
        });

        // NOTA: ningún caller en el frontend consume "programations.update" todavía (no hay
        // modal de edición cableado a este endpoint) — replaced_days_total queda listo para
        // cuando exista, con el mismo criterio de aviso que store() ya expone vía flash
        // 'warning'. Se envía como campo propio de la respuesta (no vía setAttribute() sobre
        // el modelo, que lo mezclaba de forma confusa con los atributos reales de Programation).
        return response()->json([
            'programation' => $programation->fresh()->load(['calendar', 'area', 'employee']),
            'replaced_days_total' => $replacedDaysTotal,
        ]);
    }

    /**
     * ===========================================
     *
     *  Días en los que un empleado ya tiene otra programación activa que se
     *  solapa con el rango dado: en vez de rechazar, se reemplaza el turno de
     *  ESOS días puntuales mediante una excepción (ProgramationOverride) sobre
     *  la programación vieja — mismo criterio que el bloque 6-7 de store().
     *  Devuelve el total de días reemplazados.
     *
     * ===========================================
     */

    private function replaceOverlappingDays(
        string $employeeUid,
        int $areaId,
        string $startDate,
        string $endDate,
        ?array $workDays,
        int $calendarId,
        ?int $workPositionId,
        ?int $excludeProgramationId = null
    ): int {
        // 1) Candidatas: mismo empleado, MISMA ÁREA (una fila vieja de una área
        // anterior del empleado no debe pisarse con esta edición), mismo rango
        // de fechas tocado (chequeo barato en SQL).
        $candidates = Programations::where('employee_uid', $employeeUid)
            ->where('area_id', $areaId)
            ->where('status', '!=', 'Cancelado')
            ->when($excludeProgramationId, fn ($q) => $q->where('id', '!=', $excludeProgramationId))
            ->where(function ($q) use ($startDate, $endDate) {
                $q->whereBetween('start_date', [$startDate, $endDate])
                    ->orWhereBetween('end_date', [$startDate, $endDate])
                    ->orWhere(function ($q2) use ($startDate, $endDate) {
                        $q2->where('start_date', '<=', $startDate)
                            ->where('end_date', '>=', $endDate);
                    });
            })
            ->get();

        if ($candidates->isEmpty()) {
            return 0;
        }

        // 2) Solapamiento real: dos rangos solo chocan si comparten al menos un dia
        // concreto una vez aplicado el patron de dias laborales de cada uno
        // (work_days = null equivale a "todos los dias del rango").
        $newDays = $this->coveredDates($startDate, $endDate, $workDays);

        $replacedDaysTotal = 0;

        foreach ($candidates as $candidate) {
            $existingDays = $this->coveredDates(
                $candidate->start_date->toDateString(),
                $candidate->end_date->toDateString(),
                $candidate->work_days
            );

            $overlapDays = array_intersect($newDays, $existingDays);

            foreach ($overlapDays as $day) {
                $this->upsertOverride($candidate->id, $day, $areaId, $calendarId, $workPositionId);
                $replacedDaysTotal++;
            }
        }

        return $replacedDaysTotal;
    }

    /**
     * Fechas ISO ('YYYY-MM-DD') cubiertas por un rango, respetando work_days
     * (null o vacio = todos los dias del rango).
     */
    private function coveredDates(string $startDate, string $endDate, ?array $workDays): array
    {
        $dates = [];
        $cursor = Carbon::parse($startDate)->startOfDay();
        $end = Carbon::parse($endDate)->startOfDay();

        while ($cursor->lte($end)) {
            if (empty($workDays) || in_array($cursor->dayOfWeekIso, $workDays, true)) {
                $dates[] = $cursor->toDateString();
            }
            $cursor->addDay();
        }

        return $dates;
    }

    /**
     * ===========================================
     *
     *  Crea los overrides de turno por día definidos
     *  al momento de crear una programación. Ignora
     *  silenciosamente fechas fuera de rango o turnos
     *  que no pertenezcan al área.
     *
     * ===========================================
     */

    /**
     * ===========================================
     *
     *  Único punto de entrada para crear/actualizar un ProgramationOverride:
     *  centraliza la garantía de que calendar_id y work_position_id (si viene)
     *  pertenezcan al área dada, para que un futuro call site no pueda olvidar
     *  ese chequeo como pasaba antes, repetido a mano en cada sitio.
     *
     * ===========================================
     */

    public  function upsertOverride(int $programationId, string $date, int $areaId, int $calendarId, ?int $workPositionId, bool $touchWorkPosition = true): ProgramationOverride
    {
        $calendar = calendars::where('id', $calendarId)
            ->where('area_id', $areaId)
            ->firstOrFail();

        if ($workPositionId) {
            WorkPosition::where('id', $workPositionId)
                ->where('area_id', $areaId)
                ->firstOrFail();
        }

        $values = ['calendar_id' => $calendar->id];
        if ($touchWorkPosition) {
            $values['work_position_id'] = $workPositionId;
        }

        return ProgramationOverride::updateOrCreate(
            ['programation_id' => $programationId, 'date' => $date],
            $values
        );
    }

    private function applyDayOverrides(Programations $programation, array $dayOverrides, int $areaId, string $startDate, string $endDate): void
    {
        $start = Carbon::parse($startDate)->startOfDay();
        $end = Carbon::parse($endDate)->endOfDay();

        foreach ($dayOverrides as $date => $calendarId) {
            if (!$calendarId) {
                continue;
            }

            $parsedDate = Carbon::parse($date)->startOfDay();

            if (!$parsedDate->betweenIncluded($start, $end)) {
                continue;
            }

            $calendar = calendars::where('id', $calendarId)
                ->where('area_id', $areaId)
                ->first();

            if (!$calendar) {
                continue;
            }

            ProgramationOverride::create([
                'programation_id' => $programation->id,
                'date' => $parsedDate->toDateString(),
                'calendar_id' => $calendar->id,
            ]);
        }
    }

    /**
     * ============================
     *
     * Filtro de empleados + contrato
     *
     * ============================
     */

    public function getEmployeesFiltered(Request $request)
    {
        $request->validate([
            'area_id' => 'required|integer',
            'contrato_id' => 'nullable|integer',
            'work_position_id' => 'nullable|exists:work_positions,id',
        ]);

        $this->ensureAreaAcces((int) $request->area_id);

        $areaIds = [(int) $request->area_id];
        $authUser = auth()->user();
        if ($authUser->hasRole('coordinator')) {
            $areaIds = array_unique(array_merge($areaIds, $authUser->coordinatorAreaIds()));
        }

        $query = Employee::query()->whereIn('area_id', $areaIds);

        // Filtro por contrato (SOLO si viene seleccionado)
        if (!empty($request->contrato_id)) {
            $query->where('contrato_id', $request->contrato_id);
        }

        return response()->json(
            $query
                ->with(['cargo', 'contrato'])
                ->orderByName()
                ->get()
        );
    }

    /**
     * ===========================
     * 
     *  Busqueda por area
     * 
     * ===========================
     */

    public function getEmployeesAreaFiltered(Request $request)
    {
        $validated = $request->validate([
            'area_id' => 'required|exists:areas,id',
            'contrato_id' => 'nullable|exists:contrato,id',
            'search' => 'nullable|string|max:255',
            'limit' => 'nullable|integer|min:1|max:200'
        ]);

        $this->ensureAreaAcces((int) $validated['area_id']);

        $query = Employee::query()
            ->where('area_id', $validated['area_id']); // -> Restringe el area seleccionada

        // filtro por contrato (Opcional)
        if (!empty($validated['contrato_id'])) {
            $query->where('contrato_id', $validated['contrato_id']);
        }

        // Busqueda solo dentro del area
        if (!empty($validated['search'])) {
            $search = $validated['search'];

            $query->where(function ($q) use ($search) {
                $q->whereNameLike($search)
                    ->orWhere('uid', 'LIKE', "{$search}%");
            });
        }

        // Retorno del filtro en json 
        return response()->json([
            $query
                ->select('uid', 'nombres', 'apellidos', 'area_id', 'contrato_id')
                ->with(['contrato:id,name'])
                ->orderByName()
                ->limit($validated['limit'] ?? 50)
                ->get()
        ]);
    }

    /**
     * ==========================================================
     * 
     *  Metodo ShowByArea
     * 
     * ==========================================================
     */

    public function showByArea(int $area)
    {
        $this->ensureAreaViewAccess($area);

        $areaModel = area::findOrFail($area);

        return Inertia::render('Programations/DetailsProgramations', [
            'areaId' => $areaModel->id,
            'areaName' => $areaModel->nombre,
            'currentRouteName' => 'areas',
        ]);
    }
    public function uploadTemplate(Request $request, int $area)
    {
        $this->ensureAreaAcces($area);
        $validated = $request->validate([
            'file' => 'required|file|mimes:xlsx',
            'year' => 'required|integer',
            'month' => 'required|integer|min:1|max:12',
            // calendar_id opcional: plantillas nuevas traen el horario por puesto en columna C.
            'calendar_id' => [
                'nullable',
                'integer',
                \Illuminate\Validation\Rule::exists('calendars', 'id')->where('area_id', $area),
            ],
            // Áreas fijas legacy (plantillas viejas con Apertura/Normal/Cierre): el horario de cada turno se sigue aceptando por retrocompatibilidad.
            'shift_calendars' => ['nullable', 'array'],
            'shift_calendars.*' => ['nullable', 'integer', \Illuminate\Validation\Rule::exists('calendars', 'id')->where('area_id', $area)],
        ]);
        $areaModel = area::findOrFail($area);
        $currentUser = auth()->user();
        $coordinatorAreaIds = $currentUser->hasRole('coordinator') ? $currentUser->coordinatorAreaIds() : [];
        $import = new \App\Imports\AreaScheduleTemplateImport(
            $area,
            (int) $validated['year'],
            (int) $validated['month'],
            $areaModel->scheduling_mode,
            isset($validated['calendar_id']) ? (int) $validated['calendar_id'] : null,
            array_map(fn ($id) => $id !== null ? (int) $id : null, $validated['shift_calendars'] ?? []),
            $coordinatorAreaIds,
        );
        try{
            \Maatwebsite\Excel\Facades\Excel::import($import, $validated['file']);
        }catch (\Illuminate\Validation\ValidationException $e) {
            throw $e;
        } catch (\Symfony\Component\HttpKernel\Exception\HttpException $e) {
            // Reglas de negocio que abortan durante el guardado (p. ej. saldo de vacaciones insuficiente):
            // la transacción ya se revirtió, se muestra el motivo en vez del error genérico.
            return response()->json([
                'message' => 'El archivo tiene errores y no se creo nada.Corrigelos y vuelve a subirlos',
                'errors' => [$e->getMessage()],
            ], 422);
        } catch (\Throwable $e){
            report($e);
            return response()->json(['message' => 'Ocurrio un error inesperado al procesar el archivo. Verifica el formato e intenta de nuevo . '], 500);
        }
        if($import -> hasErrors()){
            return response()->json([
                'message'=> 'El archivo tiene errores y no se creo nada.Corrigelos y vuelve a subirlos',
                'errors' => $import->getErrors(),
                // Problemas de contrato con sus datos (horas, semana...) para pintarlos agrupados.
                'issues' => $import->getStaffingIssues(),
            ], 422);
        }
        $summary = $import->getSummary();
        $warnings = $import->getWarnings();
        return response()->json([
            'message' => sprintf(
                'plantilla creada correctamente : %d programacion(es), %d ausencia(s) y %d calendario(s) nuevo(s) creados.',
                $summary['programations_created'],
                $summary['absences_created'],
                $summary['calendars_created'],
            ),
            'summary' => $summary,
            'warnings' => $warnings,
        ]);
    }

    public function confirmGroupDraft(Request $request, string $grupo)
    {
        $user = auth()->user();
        $canSeeAll = $user->hasRole('admin') || $user->hasRole('admin_nomina')
            || $user->hasRole('aux_th') || $user->hasRole('aux_admin_th');
        $coordinatorAreaIds = (!$canSeeAll && $user->hasRole('coordinator')) ? $user->coordinatorAreaIds() : [];

        $areaIds = area::where('grupo', $grupo)->pluck('id');
        if (!$canSeeAll) {
            $areaIds = $areaIds->intersect($coordinatorAreaIds);
            if ($areaIds->isEmpty()) abort(403);
        }

        $updated = \App\Models\Programations::whereIn('area_id', $areaIds)
            ->where('status', 'Borrador')
            ->where('group_code', 'plantilla-excel')
            ->update(['status' => 'Programado']);

        return response()->json(['message' => "Se confirmaron {$updated} turno(s) del grupo {$grupo}.", 'updated' => $updated]);
    }

    public function discardGroupDraft(Request $request, string $grupo)
    {
        $user = auth()->user();
        $canSeeAll = $user->hasRole('admin') || $user->hasRole('admin_nomina')
            || $user->hasRole('aux_th') || $user->hasRole('aux_admin_th');
        $coordinatorAreaIds = (!$canSeeAll && $user->hasRole('coordinator')) ? $user->coordinatorAreaIds() : [];

        $areaIds = area::where('grupo', $grupo)->pluck('id');
        if (!$canSeeAll) {
            $areaIds = $areaIds->intersect($coordinatorAreaIds);
            if ($areaIds->isEmpty()) abort(403);
        }

        $deleted = \App\Models\Programations::whereIn('area_id', $areaIds)
            ->where('status', 'Borrador')
            ->where('group_code', 'plantilla-excel')
            ->delete();

        return response()->json(['message' => "Se descartaron {$deleted} turno(s) del grupo {$grupo}.", 'deleted' => $deleted]);
    }

    public function confirmTemplateDraft(Request  $request , int $area)
    {
        $this->ensureAreaAcces($area);

        $uploaded = \App\Models\Programations::where('area_id', $area)
        ->where('status', 'Borrador')
        ->where('group_code', 'plantilla-excel')
        ->update(['status' => 'Programado'] );

        return response()->json([
            'message' => "Se confirmaron {$uploaded} turno(s) de la plantilla.",
            'updated' => $uploaded,
        ]);
    }
    public function discardTemplateDraft(Request $request , int $area)
    {
        $this->ensureAreaAcces($area);

        $deleted = \App\Models\Programations::where('area_id' , $area)
        ->where('status', 'Borrador')
        ->where('group_code', 'plantilla-excel')
        ->delete();

        return response()->json([
            'message' => "Se descartaron {$deleted} turno(s) de la plantilla.",
            'deleted' => $deleted,
        ]);
    }
}