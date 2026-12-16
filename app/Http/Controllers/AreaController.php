<?php

namespace App\Http\Controllers;

use App\Http\Controllers\Concerns\EnsuresAreaAccess;
use App\Models\area;
use App\Models\calendars;
use App\Models\CompanySetting;
use App\Models\Employee;
use App\Models\User;
use App\Models\UserRole;
use App\Services\ScheduleResolver;
use Carbon\Carbon;
use Hash;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Password;
use Inertia\Inertia;

class AreaController extends Controller
{
    use EnsuresAreaAccess;

    /**
     * ===============================
     * 
     *  Render
     * 
     * ===============================
     */

    public function index()
    {
        $user = auth()->user()->loadMissing('employee');

        // =========================
        // COORDINATOR → una sola área: redirect directo; varias: listado filtrado
        // =========================
        if ($user->hasRole('coordinator')) {
            $user->loadMissing('coordinatorAreas.area');
            $assignedAreaIds = $user->coordinatorAreaIds();

            // Multi-área: muestra solo sus áreas
            if (count($assignedAreaIds) > 1) {
                $areas = Area::whereIn('id', $assignedAreaIds)
                    ->withCount([
                        'employees as total',
                        'employees as activos' => fn($q) => $q->where('estado', 'Activo'),
                        'employees as inactivos' => fn($q) => $q->where('estado', 'Inactivo'),
                    ])
                    ->orderBy('nombre')
                    ->get();

                return Inertia::render('Areas', [
                    'areas' => $areas,
                    'eligibleEmployees' => [],
                    'highSeasonRanges' => [],
                    'vacationReminderMonths' => 3,
                    'currentRouteName' => 'areas',
                ]);
            }

            // Una sola área (en coordinator_areas o en el employee): redirect directo
            $areaId = !empty($assignedAreaIds) ? $assignedAreaIds[0] : $user->employee?->area_id;

            if (!$areaId) {
                abort(403, 'No tienes un área asignada');
            }

            return redirect()->route('areas.show', $areaId);
        }

        // =========================
        // ADMIN → LISTADO NORMAL
        // =========================
        $areas = Area::query()
            ->withCount([
                'employees as total',
                'employees as activos' => fn($q) => $q->where('estado', 'Activo'),
                'employees as inactivos' => fn($q) => $q->where('estado', 'Inactivo'),
            ])
            ->orderBy('nombre')
            ->get();

        return Inertia::render('Areas', [
            'areas' => $areas,
            // Candidatos a coordinador: cualquier empleado activo. Si ya tiene usuario, al crear el
            // área se reutiliza esa cuenta (no se piden correo ni contraseña).
            'eligibleEmployees' => Employee::where('estado', 'Activo')
                ->with(['user:id,employee_uid,email', 'area:id,nombre'])
                ->orderByName()
                ->get(['uid', 'nombres', 'apellidos', 'area_id', 'centrocosto'])
                ->map(fn ($e) => [
                    'uid' => $e->uid,
                    'name' => $e->name,
                    'user_email' => $e->user?->email,
                    'area_name' => $e->area?->nombre,
                    'centrocosto' => $e->centrocosto,
                ]),
            'currentRouteName' => 'areas',
            // Solo lectura: la temporada alta se define en el calendario operativo.
            'highSeasonRanges' => \App\Services\OperatingCalendar::highSeasonRanges(),
            'vacationReminderMonths' => CompanySetting::get('vacation_reminder_months', 3),
        ]);
    }

    /**
     * ===============================
     *
     *  Meses de anticipación con que se avisa a un coordinador que una "reserva de mes" de
     *  vacaciones (ver EmployeeAbsenceController::storeReservation()) ya necesita fechas
     *  exactas definidas — configuración global guardada en CompanySetting.
     *
     * ===============================
     */

    public function updateVacationReminderMonths(Request $request)
    {
        $validated = $request->validate([
            'vacation_reminder_months' => 'required|integer|min:1|max:12',
        ]);

        CompanySetting::set('vacation_reminder_months', $validated['vacation_reminder_months']);

        return response()->json(['vacation_reminder_months' => $validated['vacation_reminder_months']]);
    }

    /**
     * ===============================
     *
     *  Creacion de una nueva area
     *
     * ===============================
     */

    public function store(Request $request)
    {
        $validated = $request->validate([
            'nombre' => 'required|string|max:255|unique:areas,nombre',
            'centro_costo' => 'required|string|max:255|unique:areas,centro_costo',
            'descripcion' => 'nullable|string|max:1000',
            'scheduling_mode' => 'required|in:fijo,variable',
            'grupo' => 'nullable|in:Atracciones,Alimentos,Mantenimiento,Administración,Seguridad',
            'coordinator_employee_uid' => 'nullable|exists:employees,uid',
        ]);

        $hasCoordinator = !empty($validated['coordinator_employee_uid']);
        $existingUser = null;

        if ($hasCoordinator) {
            $existingUser = User::where('employee_uid', $validated['coordinator_employee_uid'])->first();
            if (!$existingUser) {
                $validated += $request->validate([
                    'coordinator_email' => 'required|email|unique:users,email',
                    'coordinator_password' => ['required', Password::min(8)->mixedCase()->numbers()],
                ]);
            }
        }

        DB::transaction(function () use ($validated, $existingUser, $hasCoordinator) {
            $area = Area::create([
                'nombre' => $validated['nombre'],
                'grupo' => $validated['grupo'] ?? null,
                'centro_costo' => $validated['centro_costo'],
                'descripcion' => $validated['descripcion'] ?? null,
                'scheduling_mode' => $validated['scheduling_mode'],
            ]);

            // Vincular todos los empleados que tengan ese centro de costo y aún sin área asignada
            Employee::where('centrocosto', $validated['centro_costo'])
                ->whereNull('area_id')
                ->update(['area_id' => $area->id]);

            if (!$hasCoordinator) return;

            $user = $existingUser ?? User::create([
                'email' => $validated['coordinator_email'],
                'password' => Hash::make($validated['coordinator_password']),
                'employee_uid' => $validated['coordinator_employee_uid'],
            ]);

            UserRole::firstOrCreate([
                'user_id' => $user->id,
                'role' => 'coordinator',
            ]);

            Employee::where('uid', $validated['coordinator_employee_uid'])->update(['area_id' => $area->id]);
            \App\Models\CoordinatorArea::firstOrCreate(['user_id' => $user->id, 'area_id' => $area->id]);
        });

        $successMsg = !$hasCoordinator
            ? '✅ Área creada correctamente. Puedes asignar un coordinador más adelante.'
            : ($existingUser
                ? "✅ Área creada correctamente. El coordinador usa su cuenta existente ({$existingUser->email})."
                : '✅ Área creada correctamente, con su coordinador asignado');

        return redirect()
            ->route('areas')
            ->with('success', $successMsg);
    }

    /**
     * ===============================
     *
     *  Edicion de un area existente
     *
     * ===============================
     */

    public function update(Request $request, area $area)
    {
        // Defensivo: hoy solo "admin" tiene areas.gestionar (que siempre pasa
        // este chequeo), pero si ese permiso se le llega a dar a otro rol,
        // esto evita que edite áreas ajenas a la suya.
        $this->ensureAreaAcces($area->id);

        $validated = $request->validate([
            'nombre' => ['required', 'string', 'max:255', Rule::unique('areas', 'nombre')->ignore($area->id)],
            'centro_costo' => ['required', 'string', 'max:255', Rule::unique('areas', 'centro_costo')->ignore($area->id)],
            'descripcion' => 'nullable|string|max:1000',
            'scheduling_mode' => 'required|in:fijo,variable',
            'grupo' => 'nullable|in:Atracciones,Alimentos,Mantenimiento,Administración,Seguridad',
        ]);

        $area->update($validated);

        return redirect()
            ->route('areas.show', $area->id)
            ->with('success', '✅ Área actualizada correctamente');
    }

    /**
     * ===============================
     *
     *  Detalle del render
     *
     * ===============================
     */

    public function show(Area $area)
    {
        $user = auth()->user()->loadMissing('employee');

        // =========================
        // COORDINADOR → SUS ÁREAS (puede tener varias en coordinator_areas)
        // =========================
        if ($user->hasRole('coordinator')) {
            $assignedIds = $user->coordinatorAreaIds();
            if (!empty($assignedIds)) {
                if (!in_array($area->id, $assignedIds, true)) {
                    return redirect()
                        ->route('areas.show', $assignedIds[0])
                        ->with('warning', 'No tienes acceso a esa área.');
                }
            } else {
                // Fallback: área única del employee
                if ($area->id !== (int) $user->employee?->area_id) {
                    $fallbackId = $user->employee?->area_id;
                    if ($fallbackId) {
                        return redirect()
                            ->route('areas.show', $fallbackId)
                            ->with('warning', 'No tienes acceso a esa área.');
                    }
                    abort(403, 'No tienes un área asignada.');
                }
            }
        }

        $employees = $area->employees()
            ->with(['cargo', 'contrato'])
            ->orderByName()
            ->get();

        // Turno de HOY por empleado, para mostrarlo junto al cargo en la tarjeta.
        // Misma resolución (programación + override del día) que ya usa el resto
        // del sistema — no se reinventa la lógica de "qué turno le toca hoy".
        $areaCalendars = calendars::where('area_id', $area->id)
            ->where('is_custom', false)
            ->orderBy('hora_entrada')
            ->get(['id', 'hora_entrada', 'hora_salida']);

        $resolver = new ScheduleResolver();
        $today = Carbon::today();

        $employees->each(function (Employee $employee) use ($resolver, $today, $areaCalendars, $area) {
            $schedule = $resolver->getDailySchedule($employee->uid, $today);

            if (!$schedule) {
                $employee->today_calendar = null;
                return;
            }

            $calendar = $schedule['calendar'];
            $index = $areaCalendars->search(fn($c) => $c->id === $calendar->id);
            // "Apertura"/"Cierre" con exactamente 2 turnos; con 3, el de en medio se etiqueta
            // "Normal" (Apertura = más temprano, Normal = intermedio, Cierre = más tardío). Con
            // 4+ turnos ya no hay un único "del medio" — se usan letras igual que modo variable.
            $fixedModeLabel = function (int $index, int $total): ?string {
                if ($total === 2) return $index === 0 ? 'Apertura' : 'Cierre';
                if ($total === 3) return $index === 0 ? 'Apertura' : ($index === 1 ? 'Normal' : 'Cierre');
                return null;
            };

            $label = $index === false
                ? ($schedule['shift_type'] === 'D' ? 'Turno diurno' : 'Turno nocturno')
                : ($area->scheduling_mode === 'fijo' && $fixedModeLabel($index, $areaCalendars->count()) !== null
                    ? $fixedModeLabel($index, $areaCalendars->count())
                    : 'Calendario ' . chr(65 + $index));

            $employee->today_calendar = [
                'label' => $label,
                'hora_entrada' => $calendar->hora_entrada,
                'hora_salida' => $calendar->hora_salida,
                'shift_type' => $schedule['shift_type'],
            ];
        });

        // Prioridad: coordinator_areas (sistema nuevo) → employee.area_id (fallback antiguo)
        $coordinator = User::whereHas('roles', fn($q) => $q->where('role', 'coordinator'))
            ->whereHas('coordinatorAreas', fn($q) => $q->where('area_id', $area->id))
            ->with('employee')
            ->first()
            ?? User::whereHas('roles', fn($q) => $q->where('role', 'coordinator'))
                ->whereHas('employee', fn($q) => $q->where('area_id', $area->id))
                ->with('employee')
                ->first();

        return Inertia::render('Areas/Show', [
            'currentRouteName' => 'areas',
            'area' => $area,
            'coordinator_name' => $coordinator?->employee?->name,
            'stats' => [
                'total' => $employees->count(),
                'activos' => $employees->where('estado', 'Activo')->count(),
                'inactivos' => $employees->where('estado', 'Inactivo')->count(),
            ],
            'activos' => $employees->where('estado', 'Activo')->values(),
            'inactivos' => $employees->where('estado', 'Inactivo')->values(),
            'areas' => $user->hasRole('coordinator')
                ? Area::whereIn('id', $user->coordinatorAreaIds() ?: [$user->employee?->area_id])->select('nombre', 'id', 'centro_costo')->orderBy('nombre')->get()
                : Area::select('nombre', 'id', 'centro_costo')->orderBy('nombre')->get(),
            'cargo' => \App\Models\cargo::pluck('name', 'id'),
            'contrato' => \App\Models\contrato::pluck('name', 'id'),
        ]);
    }
}
