<?php

use App\Http\Controllers\AreaController;
use App\Http\Controllers\AuthController;
use App\Http\Controllers\CalendarsController;
use App\Models\area;
use App\Models\User;
use Illuminate\Support\Facades\Route;
use Inertia\Inertia;
use App\Http\Controllers\DeviceController;
use App\Http\Controllers\DownloadScheduleController;
use App\Http\Controllers\MarcacionesEmpleadoController;
use App\Http\Controllers\EmployeeAbsenceController;
use App\Http\Controllers\EmployeeCatalogsController;
use App\Http\Controllers\EmployeeController;
use App\Http\Controllers\HolidayController;
use App\Http\Controllers\CalendarioMarcacionesController;
use App\Http\Controllers\MarkingLogController;
use App\Http\Controllers\OperatingCalendarController;
use App\Http\Controllers\ProgramationsController;
use App\Http\Controllers\WorkConsolidationController;
use App\Http\Controllers\WorkPositionController;
use App\Models\Device;
use Illuminate\Support\Facades\Auth;
use App\Http\Controllers\AlertasController;
use App\Http\Controllers\ZktecoSyncController;
use App\Http\Controllers\ShiftSwapController;

/**
 * =====================================
 * 
 *  Rutas Publicas de Logueo
 * 
 * =====================================
 */

Route::get('/login', [AuthController::class, 'loginForm'])
    ->name('login')
    ->middleware('guest');

Route::post('/login', [AuthController::class, 'login'])
    ->middleware(['guest', 'throttle:6,1']);

// Cierra sesion y deshabilita credenciales
Route::post('logout', function () {
    Auth::logout();
    request()->session()->invalidate();
    request()->session()->regenerateToken();

    return redirect()->route('login');
})->name('logout');

/* Mostrar register SOLO si no hay usuarios */
Route::get('/register', [AuthController::class, 'showRegister'])
    ->name('register')
    ->middleware('guest');

/* Crear primer usuario */
Route::post('/register', [AuthController::class, 'register'])
    ->name('register.store')
    ->middleware('guest');

/**
 * =========================================
 * 
 *  Rutas para el Dashboard logico 
 * 
 * ==========================================
 */

Route::middleware('auth')->get('/dashboard', function () {
    $user = auth()->user();

    if ($user->hasRole('admin')) {
        return redirect()->route('inicio');
    }

    if ($user->hasRole('coordinator')) {
        return redirect()->route('programaciones');
    }

    if ($user->hasRole('aux_admin_th')) {
        return redirect()->route('programaciones');
    }

    if ($user->hasRole('admin_nomina')) {
        return redirect()->route('inicio');
    }

    if ($user->hasRole('aux_th')) {
        return redirect()->route('programaciones');
    }

    abort(403);
})->name('dashboard');

/**
 * ===================================================
 * 
 *  RUTAS PARA EL ADMIN:
 * 
 *  Estas rutas dan redirecccion a todas las vistas
 *  del proyecto al respecto dando dicha accesibilidad
 * 
 * ====================================================
 */

// Inicio: solo el admin ve el dashboard general; el resto de roles autenticados
// se redirige a su página correspondiente (misma lógica que /dashboard) en vez
// de recibir un 403 al entrar a la URL base del sitio.
Route::middleware('auth')->get('/', function () {
    $user = auth()->user();
    $isAdmin       = $user->hasRole('admin');
    $isAdminNomina = $user->hasRole('admin_nomina');
    $isAuxTh       = $user->hasRole('aux_th') || $user->hasRole('aux_admin_th');

    if (!$isAdmin && !$isAdminNomina && !$isAuxTh) {
        return redirect()->route('dashboard');
    }

    $today   = \Carbon\Carbon::today();
    $from    = $today->copy()->subDays(29)->toDateString();
    $to      = $today->toDateString();
    $mesActual = $today->format('Y-m');

    // --- Datos para admin (marcaciones) ---
    $trendData = [];
    $areaData  = [];
    if ($isAdmin) {
        $attendanceByDay = \DB::table('marking_logs')
            ->selectRaw('fecha, COUNT(DISTINCT empleado_uid) as presentes')
            ->whereBetween('fecha', [$from, $to])
            ->groupBy('fecha')->orderBy('fecha')->get()->keyBy('fecha');

        for ($i = 29; $i >= 0; $i--) {
            $day = $today->copy()->subDays($i)->toDateString();
            $trendData[] = [
                'fecha'     => \Carbon\Carbon::parse($day)->locale('es')->isoFormat('D MMM'),
                'presentes' => (int) ($attendanceByDay->get($day)?->presentes ?? 0),
            ];
        }

        $byArea = \DB::table('marking_logs as ml')
            ->join('employees as e', 'e.uid', '=', 'ml.empleado_uid')
            ->join('areas as a', 'a.id', '=', 'e.area_id')
            ->selectRaw('a.nombre as area, COUNT(DISTINCT ml.empleado_uid) as presentes')
            ->whereBetween('ml.fecha', [$from, $to])
            ->whereNotNull('e.area_id')
            ->groupBy('a.id', 'a.nombre')->orderByDesc('presentes')->limit(12)->get();

        $totalByArea = \DB::table('employees')
            ->selectRaw('area_id, COUNT(*) as total')->where('estado', 'Activo')
            ->whereNotNull('area_id')->groupBy('area_id')->get()->keyBy('area_id');

        $areaData = $byArea->map(function ($row) use ($totalByArea) {
            $areaId = \DB::table('areas')->where('nombre', $row->area)->value('id');
            return [
                'area'      => $row->area,
                'presentes' => (int) $row->presentes,
                'faltas'    => max(0, ($totalByArea->get($areaId)?->total ?? 0) - (int) $row->presentes),
            ];
        });
    }

    // --- Datos para admin_nomina (horas de consolidados) ---
    $horasTrendData = [];
    $horasAreaData  = [];
    $statsNomina    = [];
    if ($isAdminNomina) {
        $horasSum = 'ordinary_day + ordinary_night + ordinary_festive_day + ordinary_festive_night + extra_day + extra_night + extra_festive_day + extra_festive_night';

        // Tendencia: horas totales consolidadas por semana (week_start) últimos 30 días
        $horasByWeek = \DB::table('work_consolidations')
            ->selectRaw("week_start as fecha, SUM($horasSum) as total_horas")
            ->whereBetween('week_start', [$from, $to])
            ->groupBy('week_start')->orderBy('week_start')->get()->keyBy('fecha');

        for ($i = 29; $i >= 0; $i--) {
            $day = $today->copy()->subDays($i)->toDateString();
            // Mostrar solo los lunes (inicio de semana) para no saturar
            if ($today->copy()->subDays($i)->dayOfWeek !== 1) continue;
            $horasTrendData[] = [
                'fecha' => \Carbon\Carbon::parse($day)->locale('es')->isoFormat('D MMM'),
                'horas' => round((float) ($horasByWeek->get($day)?->total_horas ?? 0), 1),
            ];
        }

        // Horas por área este mes
        $horasAreaData = \DB::table('work_consolidations as wc')
            ->join('employees as e', 'e.uid', '=', 'wc.employee_uid')
            ->join('areas as a', 'a.id', '=', 'e.area_id')
            ->selectRaw("a.nombre as area, SUM($horasSum) as total_horas")
            ->whereYear('wc.week_start', $today->year)
            ->whereMonth('wc.week_start', $today->month)
            ->whereNotNull('e.area_id')
            ->groupBy('a.id', 'a.nombre')->orderByDesc('total_horas')->limit(15)->get()
            ->map(fn($r) => ['area' => $r->area, 'horas' => round((float) $r->total_horas, 1)])->values();

        // Tarjetas resumen
        $statsNomina = [
            'totalEmpleados'  => \App\Models\Employee::where('estado', 'Activo')->count(),
            'totalAreas'      => \App\Models\area::count(),
            'horasMes'        => round((float) \DB::table('work_consolidations')
                ->whereYear('week_start', $today->year)
                ->whereMonth('week_start', $today->month)
                ->sum(\DB::raw($horasSum)), 1),
            'empleadosConConsolidado' => \DB::table('work_consolidations')
                ->whereYear('week_start', $today->year)
                ->whereMonth('week_start', $today->month)
                ->distinct('employee_uid')->count('employee_uid'),
        ];
    }

    return Inertia::render('Inicio', [
        'currentRouteName' => 'inicio',
        'isAdminNomina'    => $isAdminNomina,
        'isAuxTh'          => $isAuxTh,
        // Admin: gráficas de asistencia
        'trendData'        => $trendData,
        'areaData'         => $areaData,
        // Admin nómina: gráficas de horas
        'horasTrendData'   => $horasTrendData,
        'horasAreaData'    => $horasAreaData,
        'statsNomina'      => $statsNomina,
    ]);
})->name('inicio');

Route::middleware(['auth', 'role:admin'])->group(function () {
    // Servicios: menú de accesos rápidos para el admin (Dispositivos,
    // Consolidados, Crear Usuario). Varias páginas ya enlazaban aquí con una
    // URL fija ("/Servicios") pero nunca existió la ruta.
    Route::get('/Servicios', function () {
        return Inertia::render('Servicios', ['currentRouteName' => 'servicios']);
    })->name('servicios');
});

// Calendario operativo: consulta para admin, aux_th y coordinadores (estos solo lectura).
Route::middleware(['auth', 'role:admin,aux_th,coordinator'])
    ->get('/calendario-operativo', [OperatingCalendarController::class, 'index'])
    ->name('operatingCalendar.index');

// Calendario operativo: edición solo para admin y aux_th.
Route::middleware(['auth', 'role:admin,aux_th'])->group(function () {
    Route::post('/calendario-operativo/tipos', [OperatingCalendarController::class, 'storeType'])->name('operatingCalendar.storeType');
    Route::put('/calendario-operativo/tipos/{dayType}', [OperatingCalendarController::class, 'updateType'])->name('operatingCalendar.updateType');
    Route::delete('/calendario-operativo/tipos/{dayType}', [OperatingCalendarController::class, 'destroyType'])->name('operatingCalendar.destroyType');
    Route::put('/calendario-operativo/mes', [OperatingCalendarController::class, 'saveMonth'])->name('operatingCalendar.saveMonth');
    Route::put('/calendario-operativo/personal', [OperatingCalendarController::class, 'saveStaffing'])->name('operatingCalendar.saveStaffing');
    // Hora de salida de las áreas fijas los días de parque cerrado (lunes/martes fuera de temporada alta).
    Route::put('/calendario-operativo/parque-cerrado', [OperatingCalendarController::class, 'saveClosedDayExitTimes'])->name('operatingCalendar.saveClosedDayExitTimes');
    // Variables de jornada laboral: horas semanales, horas de ausencia, horas nocturnas.
    Route::put('/calendario-operativo/jornada', [OperatingCalendarController::class, 'saveWorkHourSettings'])->name('operatingCalendar.saveWorkHourSettings');
});

// Lectura del calendario operativo para las pantallas de programación (tipo de cada día).
Route::middleware(['auth', 'permission:programaciones.ver'])->get(
    '/calendario-operativo/dias',
    [OperatingCalendarController::class, 'days']
)->name('operatingCalendar.days');

Route::middleware(['auth', 'permission:usuarios.gestionar'])->group(function () {
    // Registro de usuarios (Solo un admin puede hacerlo)

    Route::get('/users/create', [AuthController::class, 'createUser'])->name('users.create');

    Route::post('/users', [AuthController::class, 'storeUser'])->name('users.store');

    // Editar áreas asignadas a un coordinador
    Route::put('/users/{user}/coordinator-areas', [AuthController::class, 'updateCoordinatorAreas'])->name('users.updateCoordinatorAreas');
});

Route::middleware(['auth', 'permission:areas.gestionar'])->group(function () {
    // Áreas (crear / editar)

    Route::post('/areas', [AreaController::class, 'store'])->name('areas.store');
    Route::put('/areas-config/vacation-reminder-months', [AreaController::class, 'updateVacationReminderMonths'])->name('areas.updateVacationReminderMonths');
});

// areas.update accesible también para admin_nomina (el controlador valida internamente)
Route::middleware(['auth'])->put('/areas/{area}', [AreaController::class, 'update'])->name('areas.update');

// Antes no llevaban 'auth' en absoluto: cualquiera, sin sesión, podía golpear
// estas URLs y disparar la creación/actualización de empleados y marcaciones
// (y la conexión en vivo al dispositivo). Se reutiliza el permiso
// "marcaciones.sincronizar" que ya existía para esta misma acción.
Route::middleware(['auth', 'permission:marcaciones.sincronizar'])->group(function () {
    Route::get('/marking', [MarkingLogController::class, 'streamGlobal'])
        ->withoutMiddleware([
            \Illuminate\Http\Middleware\AddLinkHeadersForPreloadedAssets::class,
            \Inertia\Middleware::class,
        ]);

    Route::get('/marking/only/{device}', [MarkingLogController::class, 'streamOnly'])
        ->withoutMiddleware([
            \Illuminate\Http\Middleware\AddLinkHeadersForPreloadedAssets::class,
            \Inertia\Middleware::class,
        ]);
});

/**
 * ================================================
 * 
 *  RUTAS PARA EL COORDINADOR:
 *  Aqui se almacenaran las rutas, en las cuales solo
 *  el coordinador puede ingresar a ellas.
 * 
 * ==================================================
 */

Route::middleware(['auth', 'permission:programaciones.ver'])->group(function () {

    // Programaciones vista principal (Diseño A · Matriz masiva)
    Route::get('/programaciones', function () {
        $user = auth()->user()->loadMissing('employee');
        $props = ['currentRouteName' => 'programaciones'];
        if ($user->hasRole('aux_admin_th') || $user->hasRole('aux_th') || $user->hasRole('admin') || $user->hasRole('admin_nomina') || $user->hasRole('coordinator')) {
            $props['allAreas'] = area::orderBy('grupo')->orderBy('nombre')->get(['id', 'nombre', 'grupo']);
        }
        return Inertia::render('Programations/TurnosMasivos', $props);
    })->name('programaciones');

    // Vista Turnos Masivos (Diseño A · Matriz masiva)
    // Misma lógica de props que /programaciones para que todos los roles funcionen.
    Route::get('/turnos-masivos', function () {
        $user = auth()->user()->loadMissing('employee');
        $props = ['currentRouteName' => 'programaciones'];
        if ($user->hasRole('aux_admin_th') || $user->hasRole('aux_th') || $user->hasRole('admin') || $user->hasRole('admin_nomina') || $user->hasRole('coordinator')) {
            $props['allAreas'] = \App\Models\area::orderBy('grupo')->orderBy('nombre')->get(['id', 'nombre', 'grupo']);
        }
        return \Inertia\Inertia::render('Programations/TurnosMasivos', $props);
    })->name('turnos.masivos');

    //Programaciones por area (Solo la asignada)
    Route::get(
        '/programations/areas/{area}',
        [ProgramationsController::class, 'showByArea']
    )->name('programations.details');

    Route::get('programations/employeesArea', [ProgramationsController::class, 'getEmployeesAreaFiltered']);
    Route::get('/programations/employees', [ProgramationsController::class, 'getEmployeesFiltered'])
        ->name('programations.employees');

    // Cards de Programations
    Route::get('/programations/getCard', [ProgramationsController::class, 'getCard']);

    // Vista detalle programacion dinamico — movida a grupo auth-only (ver abajo)

    // Exportar a Excel la programación de un área/mes
    Route::get(
        '/Programations/area/{area}/month/export',
        [ProgramationsController::class, 'exportMonth']
    )->name('programations.exportMonth');

    // Exportar a Excel la programación de TODAS las áreas (una hoja por área)
    Route::get(
        '/Programations/export-all',
        [ProgramationsController::class, 'exportAllAreas']
    )->name('programations.exportAllAreas');
    //Descargar la plantilla Excel en blanco de un area/mes
    Route::get(
        '/Programations/area/{area}/month/template',
        [ProgramationsController::class, 'downloadTemplate']
        )->name('programations.downloadTemplate');

    // Plantilla de grupo (multi-hoja, una por área del grupo)
    Route::get(
        '/Programations/grupo/{grupo}/template',
        [ProgramationsController::class, 'downloadGroupTemplate']
    )->name('programations.downloadGroupTemplate');
});

Route::middleware(['auth', 'permission:ausencias.ver'])->group(function () {
    Route::get('/ausencias', [EmployeeAbsenceController::class, 'index'])->name('ausencias');
    Route::get('/reporte-ausencia', function () {
        return Inertia::render('ReporteAusencia', ['currentRouteName' => 'reporte-ausencia']);
    })->name('reporte-ausencia');
    Route::get('/ausencias/schedule', [EmployeeAbsenceController::class, 'schedule'])->name('ausencias.schedule');

    // Planificación anual de vacaciones (prioritaria en enero): "empleado fijo" = por su
    // CONTRATO (cualquiera que no sea "temporal"), no por el modo de programación de su área
    // (que puede ser fija o variable indistintamente) — los de contrato "temporal" no tienen
    // derecho a vacaciones (mismo criterio que storePlan() valida al guardar), así que no se
    // listan en absoluto. Los que no tienen contrato asignado sí se incluyen, porque no hay
    // forma de confirmar que sean temporales.
    Route::get('/ausencias/plan-anual', function () {
        $user = auth()->user()->loadMissing('employee');
        $isAdmin = $user->hasRole('admin');

        // aux_admin_th y aux_th no tienen área propia: selector de cualquier área.
        $isAuxMulti = $user->hasRole('aux_admin_th') || $user->hasRole('aux_th');

        // Coordinador con varias áreas en coordinator_areas: selector restringido a sus áreas.
        $coordinatorAreaIds = [];
        $isCoordinatorMulti = false;
        if (!$isAdmin && !$isAuxMulti && $user->hasRole('coordinator')) {
            $coordinatorAreaIds = $user->coordinatorAreaIds();
            $isCoordinatorMulti = count($coordinatorAreaIds) > 1;
        }

        // Cualquier rol con selector de área recarga la página con ?area=
        $isMultiAreaReadOnly = $isAuxMulti || $isCoordinatorMulti;

        if ($isAdmin) {
            $areaId = null;
        } elseif ($isCoordinatorMulti) {
            $areaId = request()->integer('area') ?: null;
            // Validar que el área pedida pertenezca al coordinador
            if ($areaId && !in_array($areaId, $coordinatorAreaIds, true)) {
                abort(403);
            }
        } elseif ($isAuxMulti) {
            $areaId = request()->integer('area') ?: null;
        } elseif ($user->hasRole('coordinator') && !empty($coordinatorAreaIds)) {
            // Coordinador con una sola área en coordinator_areas
            $areaId = $coordinatorAreaIds[0];
        } else {
            // Fallback: área del empleado
            $areaId = $user->employee?->area_id;
        }

        if (!$isAdmin && !$isMultiAreaReadOnly && !$areaId) {
            abort(403, 'Usuario sin área asignada');
        }

        $employeesQuery = \App\Models\Employee::where('estado', 'Activo')
            ->where(function ($q) {
                $q->whereDoesntHave('contrato')
                    ->orWhereHas('contrato', fn ($c) => $c->whereRaw('LOWER(name) NOT LIKE ?', ['%temporal%']));
            });

        if ($areaId) {
            $employeesQuery->where('area_id', $areaId);
        } elseif ($isMultiAreaReadOnly) {
            // Sin área elegida todavía: no hay nada que listar (evita mezclar áreas).
            $employeesQuery->whereRaw('1 = 0');
        }

        // Las áreas disponibles en el selector dependen del rol
        $allAreas = null;
        if ($isAdmin) {
            $allAreas = area::orderBy('nombre')->get(['id', 'nombre']);
        } elseif ($isCoordinatorMulti) {
            $allAreas = area::whereIn('id', $coordinatorAreaIds)->orderBy('nombre')->get(['id', 'nombre']);
        } elseif ($isAuxMulti) {
            $allAreas = area::orderBy('nombre')->get(['id', 'nombre']);
        }

        // Nombre del área para coordinadores con una sola área: se muestra como etiqueta
        // de solo lectura en el frontend (no selector) para confirmar qué área gestionan.
        $currentAreaName = null;
        if (!$isAdmin && !$isMultiAreaReadOnly && $areaId) {
            $currentAreaName = area::where('id', $areaId)->value('nombre');
        }

        return Inertia::render('PlanVacaciones', [
            'currentRouteName' => 'plan-vacaciones',
            'employees' => $employeesQuery->with([
                'contrato:id,name',
                'absences' => fn ($q) => $q->where('type', 'vacaciones')->where('status', 'Activa')->orderBy('start_date'),
            ])
                ->orderByName()
                ->get(['uid', 'nombres', 'apellidos', 'contrato_id', 'dias_vacaciones_disponibles', 'area_id']),
            'highSeasonRanges' => \App\Services\OperatingCalendar::highSeasonRanges(),
            'vacationReminderMonths' => \App\Models\CompanySetting::get('vacation_reminder_months', 3),
            'allAreas' => $allAreas,
            'selectedArea' => $isMultiAreaReadOnly ? $areaId : null,
            'currentAreaName' => $currentAreaName,
        ]);
    })->name('plan-vacaciones');
});

Route::middleware(['auth', 'permission:ausencias.crear', 'throttle:300,1'])->group(function () {
    Route::post('/ausencias', [EmployeeAbsenceController::class, 'store'])->name('ausencias.store');
    Route::post('/ausencias/plan', [EmployeeAbsenceController::class, 'storePlan'])->name('ausencias.storePlan');
    Route::post('/ausencias/reservation', [EmployeeAbsenceController::class, 'storeReservation'])->name('ausencias.storeReservation');
    Route::put('/ausencias/{absence}/plan', [EmployeeAbsenceController::class, 'updatePlanRange'])->name('ausencias.updatePlanRange');
    // Edición completa de una ausencia (fechas, reemplazo, notas): solo administrador.
    Route::put('/ausencias/{absence}', [EmployeeAbsenceController::class, 'update'])
        ->middleware('role:admin')
        ->name('ausencias.update');
    Route::delete('/ausencias/{absence}', [EmployeeAbsenceController::class, 'destroy'])->name('ausencias.destroy');
});

// Datos de solo lectura accesibles para cualquier usuario autenticado (admin_nomina, aux_th, etc.)
Route::middleware(['auth'])->group(function () {
    Route::get('/calendars/area/{areaId}/readonly', [CalendarsController::class, 'byArea'])->name('calendars.byAreaReadonly');
    // Festivos por rango: necesario para pintar días no hábiles en la vista de programación
    Route::get('/holidays/range', [HolidayController::class, 'byRange'])->name('holidays.range');
    // Ausencias activas por área: para mostrar ausentismos en la grilla de programación
    Route::get('/ausencias/active-by-area', [EmployeeAbsenceController::class, 'activeByArea'])->name('ausencias.activeByArea');
    // Detalle dinámico de programación por área/mes (accesible para admin_nomina)
    Route::get('/Programations/area/{area}/month', [ProgramationsController::class, 'DinamicDetails'])->name('programations.dinamicDetails');
});

Route::middleware(['auth', 'permission:calendarios.gestionar'])->group(function () {
    // Todos los turnos de todas las áreas (panel global).
    Route::get('/calendars', [CalendarsController::class, 'all'])->name('calendars.all');
    // Endpoint para obtener calendarios por area
    Route::get('/calendars/area/{areaId}', [CalendarsController::class, 'byArea'])->name('calendars.byArea');

    Route::post('/calendars', [CalendarsController::class, 'store'])->name('calendars.store');
    Route::put('/calendars/{calendar}', [CalendarsController::class, 'update'])->name('calendars.update');
    Route::delete('/calendars/{calendar}', [CalendarsController::class, 'destroy'])->name('calendars.destroy');
});

Route::middleware(['auth', 'permission:areas.ver'])->group(function () {
    // Endpoint para el componente de Areas
    Route::get('/areas', [AreaController::class, 'index'])->name('areas');
    Route::get('/areas/{area}', [AreaController::class, 'show'])->name('areas.show');
});

Route::middleware(['auth', 'permission:work_positions.ver'])->group(function () {
    // WorkPosition

    Route::get('/workPositions/area/{areaId}/puestos', [WorkPositionController::class, 'getPositionByArea'])
        ->name('workPositions.byArea');
});

Route::middleware(['auth', 'permission:work_positions.gestionar'])->group(function () {
    Route::post('/workPositions', [WorkPositionController::class, 'store'])->name('workPositions.store');
    Route::put('/workPositions/{workPosition}', [WorkPositionController::class, 'update'])->name('workPositions.update');
    Route::delete('/workPositions/{workPosition}', [WorkPositionController::class, 'destroy'])->name('workPositions.destroy');
});

// throttle:300,1 -> 300 envíos por minuto por usuario autenticado. Programaciones.tsx sube
// el borrador en un POST por cada "batch" (bloque contiguo por empleado/puesto/turno) en vez
// de un solo request para todo el lote — un mes completo con varios empleados y cambios de
// turno puntuales fácilmente genera decenas o cientos de batches seguidos, así que el límite
// tiene que quedar muy por encima de ese patrón normal; solo existe para frenar un bucle
// descontrolado o un abuso real, no el guardado legítimo de una programación grande.
Route::middleware(['auth', 'permission:programaciones.crear', 'throttle:300,1'])->group(function () {
    Route::post('/programations', [ProgramationsController::class, 'store'])->name('programationsStore');
    // Revisa el borrador completo (horas mínimas de fijos / temporales) antes de subirlo.
    Route::post('/programations/validate-draft', [ProgramationsController::class, 'validateDraft'])->name('programations.validateDraft');
});

Route::middleware(['auth','permission:programaciones.crear','throttle:20,1'])->group(function (){
    Route::post(
        '/Programations/area/{area}/month/template',
        [ProgramationsController::class,'uploadTemplate']
    )->name('programations.uploadTemplate');

    Route::post(
        '/Programations/area/{area}/template/confirm',
        [ProgramationsController::class, 'confirmTemplateDraft']
    )->name('programations.confirmTemplateDraft');

    Route::post(
        '/Programations/area/{area}/template/discard',
        [ProgramationsController::class, 'discardTemplateDraft']
    )->name('programations.discardTemplateDraft');

    // Plantilla de grupo
    Route::post(
        '/Programations/grupo/{grupo}/template',
        [ProgramationsController::class, 'uploadGroupTemplate']
    )->name('programations.uploadGroupTemplate');

    Route::post(
        '/Programations/grupo/{grupo}/template/confirm',
        [ProgramationsController::class, 'confirmGroupDraft']
    )->name('programations.confirmGroupDraft');

    Route::post(
        '/Programations/grupo/{grupo}/template/discard',
        [ProgramationsController::class, 'discardGroupDraft']
    )->name('programations.discardGroupDraft');
});
Route::middleware(['auth', 'permission:programaciones.editar', 'throttle:300,1'])->group(function () {
    Route::put('/programations/{programation}', [ProgramationsController::class, 'update'])->name('programations.update');
    Route::post('/programations/bulk-override', [ProgramationsController::class, 'bulkOverride'])->name('programations.bulkOverride');
});

// Edición puntual de un turno: accesible a admin_nomina y aux_th además del rol con permiso de editar.
// El controlador valida el acceso al área con ensureAreaAcces().
Route::middleware(['auth', 'throttle:300,1'])->post('/programations/single-override', [ProgramationsController::class, 'singleOverride'])->name('programations.singleOverride');

Route::middleware(['auth', 'permission:programaciones.ver'])->group(function () {
    Route::get('/cambios-turno', [ShiftSwapController::class, 'index'])->name('shiftSwaps.index');
    Route::get('/cambios-turno/swaps', [ShiftSwapController::class, 'byEmployee'])->name('shiftSwaps.byEmployee');
});

Route::middleware(['auth', 'permission:programaciones.crear'])->group(function () {
    Route::post('/cambios-turno', [ShiftSwapController::class, 'store'])->name('shiftSwaps.store');
    Route::delete('/cambios-turno/{shiftSwap}', [ShiftSwapController::class, 'destroy'])->name('shiftSwaps.destroy');
});

Route::middleware(['auth', 'permission:empleados.ver'])->group(function () {
    Route::get('/empleados', [EmployeeController::class, 'index'])->name('empleados');
    Route::get('/empleados/{uid}/perfil', [EmployeeController::class, 'profile'])->name('empleados.perfil');
});

Route::middleware(['auth', 'permission:empleados.crear'])->group(function () {
    Route::post('/empleados', [EmployeeController::class, 'store'])->name('empleados.store');

    // Catálogos de Cargo/Contrato: se crean "al vuelo" desde el formulario de
    // empleado, porque antes no había ninguna forma de agregarlos.
    Route::post('/cargos', [EmployeeCatalogsController::class, 'storeCargo'])->name('cargos.store');
    Route::delete('/cargos/{cargo}', [EmployeeCatalogsController::class, 'destroyCargo'])->name('cargos.destroy');
    Route::post('/contratos', [EmployeeCatalogsController::class, 'storeContrato'])->name('contratos.store');
    Route::delete('/contratos/{contrato}', [EmployeeCatalogsController::class, 'destroyContrato'])->name('contratos.destroy');
});

Route::middleware(['auth', 'permission:empleados.editar'])->group(function () {
    Route::put('/empleados/{employee}', [EmployeeController::class, 'update'])->name('empleados.update');
    Route::post('/empleados/{employee}/sync-huellero', [ZktecoSyncController::class, 'pushEmployee'])->name('empleados.syncHuellero');
    Route::post('/empleados/{employee}/propagar-huellas', [ZktecoSyncController::class, 'propagateFingerprints'])->name('empleados.propagarHuellas');
    Route::post('/empleados/sync-huellero-todos', [ZktecoSyncController::class, 'pushAllEmployees'])->name('empleados.syncHuelleroTodos');
    Route::post('/empleados/propagar-huellas-todos', [ZktecoSyncController::class, 'propagateAllFingerprints'])->name('empleados.propagarHuellasTodos');
});

Route::middleware(['auth', 'permission:empleados.eliminar'])->group(function () {
    Route::delete('/empleado/{id}', [EmployeeController::class, 'destroy'])->name('empleados.destroy');
});

Route::middleware(['auth', 'permission:consolidados.ver'])->group(function () {
    Route::get('/temporales/consolidado', function () {
        $year  = request('year',  now()->year);
        $month = request('month', now()->month);

        $inicio = \Carbon\Carbon::create($year, $month, 1)->startOfDay();
        $fin    = $inicio->copy()->endOfMonth()->endOfDay();

        $temporales = \App\Models\Employee::where('empresa', '2')
            ->with('area:id,nombre')
            ->orderByRaw("CONCAT(nombres, ' ', apellidos)")
            ->get(['uid', 'nombres', 'apellidos', 'area_id', 'estado'])
            ->map(fn ($e) => [
                'uid'    => $e->uid,
                'nombre' => trim($e->nombres . ' ' . $e->apellidos),
                'area'   => $e->area?->nombre,
            ]);

        $uids = $temporales->pluck('uid');

        $marcaciones = \DB::table('marking_logs')
            ->whereIn('empleado_uid', $uids)
            ->whereBetween('fecha', [$inicio->format('Y-m-d'), $fin->format('Y-m-d')])
            ->select('empleado_uid', 'fecha')
            ->get()
            ->unique(fn ($m) => $m->empleado_uid . '|' . $m->fecha)
            ->values();

        return \Inertia\Inertia::render('Temporales/Consolidado', [
            'currentRouteName' => 'temporales.consolidado',
            'temporales'       => $temporales,
            'marcaciones'      => $marcaciones,
        ]);
    })->name('temporales.consolidado');

    // Endpoint JSON para peticiones AJAX del componente
    Route::get('/temporales/consolidado/export', function () {
        $year  = request('year',  now()->year);
        $month = request('month', now()->month);

        $inicio = \Carbon\Carbon::create($year, $month, 1)->startOfDay();
        $fin    = $inicio->copy()->endOfMonth()->endOfDay();

        $temporales = \App\Models\Employee::where('empresa', '2')
            ->with('area:id,nombre')
            ->orderByRaw("CONCAT(nombres, ' ', apellidos)")
            ->get(['uid', 'nombres', 'apellidos', 'area_id'])
            ->map(fn ($e) => [
                'uid'    => $e->uid,
                'nombre' => trim($e->nombres . ' ' . $e->apellidos),
                'area'   => $e->area?->nombre,
            ])->toArray();

        $marcaciones = \DB::table('marking_logs')
            ->whereIn('empleado_uid', collect($temporales)->pluck('uid'))
            ->whereBetween('fecha', [$inicio->format('Y-m-d'), $fin->format('Y-m-d')])
            ->select('empleado_uid', 'fecha')
            ->get()->toArray();

        $nombreMes = ['', 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
                      'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'][$month];
        $filename  = "Temporales_{$nombreMes}{$year}.xlsx";

        return \Maatwebsite\Excel\Facades\Excel::download(
            new \App\Exports\TemporalesConsolidadoExport($year, $month, $temporales, $marcaciones),
            $filename
        );
    })->name('temporales.consolidado.export');

    Route::get('/temporales/consolidado/data', function () {
        $year  = (int) request('year',  now()->year);
        $month = (int) request('month', now()->month);

        $inicioStr = sprintf('%04d-%02d-01', $year, $month);
        $finStr    = \Carbon\Carbon::create($year, $month, 1)->endOfMonth()->format('Y-m-d');

        // ── 1. Temporales ──────────────────────────────────────────────
        $temporales = \App\Models\Employee::where('empresa', '2')
            ->with('area:id,nombre')
            ->orderByRaw("CONCAT(nombres, ' ', apellidos)")
            ->get(['uid', 'nombres', 'apellidos', 'area_id'])
            ->map(fn ($e) => [
                'uid'    => $e->uid,
                'nombre' => trim($e->nombres . ' ' . $e->apellidos),
                'area'   => $e->area?->nombre,
            ]);

        $uids = $temporales->pluck('uid')->all();

        // ── 2. Marcaciones (todas las horas del mes por uid+fecha) ─────
        $rawMarks = \DB::table('marking_logs')
            ->whereIn('empleado_uid', $uids)
            ->whereBetween('fecha', [$inicioStr, $finStr])
            ->select('empleado_uid', 'fecha', 'hora')
            ->orderBy('fecha')->orderBy('hora')
            ->get();

        // Agrupar por uid|fecha → primera hora = entrada, última = salida
        $marcsPorDia = [];
        foreach ($rawMarks as $m) {
            $key = $m->empleado_uid . '|' . $m->fecha;
            if (!isset($marcsPorDia[$key])) {
                $marcsPorDia[$key] = ['entrada' => $m->hora, 'salida' => $m->hora];
            } else {
                $marcsPorDia[$key]['salida'] = $m->hora;
            }
        }

        // ── 3. Programaciones del mes ──────────────────────────────────
        $programaciones = \DB::table('programations')
            ->whereIn('employee_uid', $uids)
            ->where('start_date', '<=', $finStr)
            ->where('end_date',   '>=', $inicioStr)
            ->select('id', 'employee_uid', 'start_date', 'end_date', 'calendar_id')
            ->get();

        // Calendarios usados
        $calIds = $programaciones->pluck('calendar_id')->filter()->unique()->all();
        $calendarios = \DB::table('calendars')
            ->whereIn('id', $calIds)
            ->get(['id', 'hora_entrada', 'hora_salida'])
            ->keyBy('id');

        // Overrides por programation_id → date
        $progIds = $programaciones->pluck('id')->all();
        $overrides = \DB::table('programation_overrides')
            ->whereIn('programation_id', $progIds)
            ->whereBetween('date', [$inicioStr, $finStr])
            ->select('programation_id', 'date', 'calendar_id')
            ->get()
            ->groupBy('programation_id');

        // Construir mapa uid → [fecha => {cal_entrada, cal_salida}] para días programados
        $progPorUid = [];   // uid => [fecha => [entrada, salida]]
        foreach ($programaciones as $p) {
            $uid = $p->employee_uid;
            $cur = \Carbon\Carbon::parse($p->start_date);
            $end = \Carbon\Carbon::parse($p->end_date);
            while ($cur->lte($end)) {
                $f = $cur->format('Y-m-d');
                if ($f >= $inicioStr && $f <= $finStr) {
                    // Buscar override para este día
                    $override = ($overrides[$p->id] ?? collect())
                        ->firstWhere('date', $f);
                    $calId = $override ? $override->calendar_id : $p->calendar_id;
                    $cal   = $calId ? ($calendarios[$calId] ?? null) : null;
                    $progPorUid[$uid][$f] = [
                        'entrada' => $cal ? substr($cal->hora_entrada, 0, 5) : null,
                        'salida'  => $cal ? substr($cal->hora_salida,  0, 5) : null,
                    ];
                }
                $cur->addDay();
            }
        }

        // ── 4. Novedades (incapacidades y vacaciones) ──────────────────
        $ausencias = \DB::table('employee_absences')
            ->whereIn('employee_uid', $uids)
            ->where('start_date', '<=', $finStr)
            ->where('end_date',   '>=', $inicioStr)
            ->whereIn('type', ['incapacidad', 'vacaciones', 'permiso'])
            ->where('status', 'Activa')
            ->get(['employee_uid', 'type', 'start_date', 'end_date']);

        // Mapa uid => [fecha => tipo_novedad]
        $novedades = [];
        foreach ($ausencias as $a) {
            $cur = \Carbon\Carbon::parse($a->start_date);
            $end = \Carbon\Carbon::parse($a->end_date);
            while ($cur->lte($end)) {
                $f = $cur->format('Y-m-d');
                if ($f >= $inicioStr && $f <= $finStr) {
                    // Incapacidad > Vacaciones > Permiso
                    $existente = $novedades[$a->employee_uid][$f] ?? null;
                    $prioridad = ['incapacidad' => 3, 'vacaciones' => 2, 'permiso' => 1];
                    if (!$existente || ($prioridad[$a->type] ?? 0) > ($prioridad[$existente] ?? 0)) {
                        $novedades[$a->employee_uid][$f] = $a->type;
                    }
                }
                $cur->addDay();
            }
        }

        // ── 5. Calcular estado de cada día por temporal ────────────────
        $minutosAHoras = fn ($min) => round($min / 60, 2);

        $tiempoEntre = function ($h1, $h2) {
            // Devuelve horas (float) entre dos strings HH:MM, cruzando medianoche si h2 < h1
            [$hh1, $mm1] = explode(':', substr($h1, 0, 5));
            [$hh2, $mm2] = explode(':', substr($h2, 0, 5));
            $mins = ($hh2 * 60 + $mm2) - ($hh1 * 60 + $mm1);
            if ($mins < 0) $mins += 1440; // cruce de medianoche
            return round($mins / 60, 2);
        };

        $diasDelMes = [];
        $cur = \Carbon\Carbon::parse($inicioStr);
        $end = \Carbon\Carbon::parse($finStr);
        while ($cur->lte($end)) { $diasDelMes[] = $cur->format('Y-m-d'); $cur->addDay(); }

        $consolidadoPorUid = [];
        $alertas = [];
        $conflictos = [];

        foreach ($temporales as $t) {
            $uid = $t['uid'];
            $diasT = [];

            foreach ($diasDelMes as $f) {
                $marcKey   = "$uid|$f";
                $tieneMarca = isset($marcsPorDia[$marcKey]);
                $estaProg   = isset($progPorUid[$uid][$f]);
                $novedad    = $novedades[$uid][$f] ?? null;

                // Horas trabajadas reales
                $horasTrabajadas = null;
                $horasProg = null;
                $entrada = null;
                $salida  = null;
                $incompleto = false;

                if ($tieneMarca) {
                    $entrada = $marcsPorDia[$marcKey]['entrada'];
                    $salida  = $marcsPorDia[$marcKey]['salida'];
                    if ($entrada === $salida) {
                        // Solo una marcación
                        $incompleto = true;
                        $horasTrabajadas = null;
                    } else {
                        $horasTrabajadas = $tiempoEntre($entrada, $salida);
                    }
                }

                if ($estaProg) {
                    $pe = $progPorUid[$uid][$f]['entrada'];
                    $ps = $progPorUid[$uid][$f]['salida'];
                    if ($pe && $ps) $horasProg = $tiempoEntre($pe, $ps);
                }

                // Clasificar estado — prioridad: Incapacidad > Vacaciones > Permiso > Descanso > Trabajó
                if ($novedad === 'incapacidad') {
                    $estado = 'incapacidad';
                    if ($tieneMarca) {
                        $conflictos[] = ['uid' => $uid, 'nombre' => $t['nombre'], 'fecha' => $f, 'detalle' => 'Tiene marcación y está en incapacidad'];
                    }
                } elseif ($novedad === 'vacaciones') {
                    $estado = 'vacaciones';
                    if ($tieneMarca) {
                        $conflictos[] = ['uid' => $uid, 'nombre' => $t['nombre'], 'fecha' => $f, 'detalle' => 'Tiene marcación y está en vacaciones'];
                    }
                } elseif ($novedad === 'permiso') {
                    $estado = 'permiso';
                } elseif (!$estaProg && $tieneMarca) {
                    $estado = 'sin_programar'; // alerta
                    $alertas[] = ['uid' => $uid, 'nombre' => $t['nombre'], 'fecha' => $f, 'tipo' => 'Trabajó sin estar programado',
                                  'entrada' => $entrada, 'salida' => $salida, 'horas' => $horasTrabajadas];
                } elseif (!$estaProg) {
                    $estado = 'no_programado';
                } elseif ($tieneMarca) {
                    $estado = $incompleto ? 'incompleto' : 'trabajo';
                } else {
                    $estado = 'ausente';
                    $alertas[] = ['uid' => $uid, 'nombre' => $t['nombre'], 'fecha' => $f, 'tipo' => 'Ausente sin justificar',
                                  'horas_prog' => $horasProg];
                }

                $diasT[$f] = [
                    'estado'          => $estado,
                    'entrada'         => $entrada,
                    'salida'          => $salida,
                    'horas_trabajadas'=> $horasTrabajadas,
                    'horas_prog'      => $horasProg,
                    'incompleto'      => $incompleto,
                ];
            }

            // Totales por temporal
            $counts = array_count_values(array_column($diasT, 'estado'));
            $totalHorasTrabajadas = array_sum(array_column(
                array_filter($diasT, fn ($d) => $d['horas_trabajadas'] !== null),
                'horas_trabajadas'
            ));
            $totalHorasProg = array_sum(array_column(
                array_filter($diasT, fn ($d) => $d['horas_prog'] !== null && in_array($d['estado'], ['trabajo', 'ausente', 'incompleto'])),
                'horas_prog'
            ));
            $diasLaboralesProg = ($counts['trabajo'] ?? 0) + ($counts['ausente'] ?? 0) + ($counts['incompleto'] ?? 0);

            $consolidadoPorUid[$uid] = [
                'uid'                  => $uid,
                'nombre'               => $t['nombre'],
                'area'                 => $t['area'],
                'dias'                 => $diasT,
                'conteos'              => $counts,
                'total_horas_trabajadas' => round($totalHorasTrabajadas, 2),
                'total_horas_prog'     => round($totalHorasProg, 2),
                'dias_laborales_prog'  => $diasLaboralesProg,
                'cumplimiento_dias'    => $diasLaboralesProg > 0
                    ? round(($counts['trabajo'] ?? 0) / $diasLaboralesProg * 100, 1) : null,
                'cumplimiento_horas'   => $totalHorasProg > 0
                    ? round($totalHorasTrabajadas / $totalHorasProg * 100, 1) : null,
            ];
        }

        // ── 6. Resumen diario ──────────────────────────────────────────
        $ESTADOS = ['trabajo','ausente','incapacidad','vacaciones','permiso','no_programado','sin_programar','incompleto'];
        $resumenDiario = [];
        foreach ($diasDelMes as $f) {
            $fila = ['fecha' => $f];
            foreach ($ESTADOS as $est) { $fila[$est] = 0; }
            foreach ($consolidadoPorUid as $item) {
                $est = $item['dias'][$f]['estado'] ?? null;
                if ($est) $fila[$est]++;
            }
            $resumenDiario[] = $fila;
        }

        // ── 7. Resumen semanal ─────────────────────────────────────────
        $semanas = [];
        foreach ($diasDelMes as $f) {
            $lunes = \Carbon\Carbon::parse($f)->startOfWeek(\Carbon\Carbon::MONDAY)->format('Y-m-d');
            if (!isset($semanas[$lunes])) {
                $dom = \Carbon\Carbon::parse($lunes)->addDays(6)->format('Y-m-d');
                $semanas[$lunes] = ['lunes' => $lunes, 'domingo' => $dom, 'dias' => []];
                foreach ($ESTADOS as $est) $semanas[$lunes][$est] = 0;
                $semanas[$lunes]['horas_trabajadas'] = 0.0;
                $semanas[$lunes]['horas_prog'] = 0.0;
            }
            $semanas[$lunes]['dias'][] = $f;
            foreach ($consolidadoPorUid as $item) {
                $dInfo = $item['dias'][$f] ?? null;
                if (!$dInfo) continue;
                $semanas[$lunes][$dInfo['estado']]++;
                if ($dInfo['horas_trabajadas'] !== null) $semanas[$lunes]['horas_trabajadas'] += $dInfo['horas_trabajadas'];
                if ($dInfo['horas_prog'] !== null && in_array($dInfo['estado'], ['trabajo','ausente','incompleto']))
                    $semanas[$lunes]['horas_prog'] += $dInfo['horas_prog'];
            }
        }
        foreach ($semanas as &$s) {
            $s['horas_trabajadas'] = round($s['horas_trabajadas'], 2);
            $s['horas_prog']       = round($s['horas_prog'], 2);
            unset($s['dias']);
        }

        return response()->json([
            'temporales'      => array_values($consolidadoPorUid),
            'resumen_diario'  => $resumenDiario,
            'resumen_semanal' => array_values($semanas),
            'alertas'         => $alertas,
            'conflictos'      => $conflictos,
            'estados'         => $ESTADOS,
        ]);
    })->name('temporales.consolidado.data');

    Route::prefix('WorkConsolidation')->group(function () {
        Route::get('/consolidations', [WorkConsolidationController::class, 'indexPage'])->name('consolidations.index');
        Route::get('/control', [WorkConsolidationController::class, 'controlPage'])->name('consolidations.control');
        Route::get('/live-by-month', [WorkConsolidationController::class, 'liveByMonth'])->name('consolidations.liveByMonth');
        Route::get('/{uid}/semanal', [WorkConsolidationController::class, 'weekly'])->name('consolidations.weekly');
        Route::get('/{uid}/mensual', [WorkConsolidationController::class, 'monthly'])->name('consolidations.monthly');
        Route::get('/{uid}/rango', [WorkConsolidationController::class, 'range'])->name('consolidations.range');
        Route::get('/generator', [WorkConsolidationController::class, 'generator'])->name('consolidations.generator');
        Route::get('/export', [WorkConsolidationController::class, 'export'])->name('consolidations.export');
    });
});

Route::middleware(['auth', 'permission:consolidados.generar'])->group(function () {
    Route::post('/WorkConsolidation/generate-bulk', [WorkConsolidationController::class, 'generateBulk'])->name('consolidations.generate');
    
});

Route::middleware(['auth', 'permission:marcaciones.ver'])->group(function () {
    Route::get('/alertas/debug', [AlertasController::class, 'debug'])->name('alertas.debug');
    Route::get('/alertas/data', [AlertasController::class, 'data'])->name('alertas.data');

    Route::get('/asistencia-dashboard', function () {
        $today = \Carbon\Carbon::today();
        $from  = $today->copy()->subDays(29)->toDateString();
        $to    = $today->toDateString();

        // Tarjetas resumen
        $presentesHoy   = \DB::table('marking_logs')->whereDate('fecha', $today)->distinct('empleado_uid')->count('empleado_uid');
        $presentesAyer  = \DB::table('marking_logs')->whereDate('fecha', $today->copy()->subDay())->distinct('empleado_uid')->count('empleado_uid');
        $marcacionesHoy = \DB::table('marking_logs')->whereDate('fecha', $today)->count();

        // Programados para hoy: programaciones activas cuyo rango cubre hoy
        // y cuyo work_days incluye el isoWeekday de hoy (1=Lun…7=Dom), o work_days es NULL.
        $isoWeekday = (int) $today->isoWeekday();
        $programadosHoy = \DB::table('programations')
            ->where('status', 'Programado')
            ->where('start_date', '<=', $today->toDateString())
            ->where('end_date',   '>=', $today->toDateString())
            ->where(function ($q) use ($isoWeekday) {
                $q->whereNull('work_days')
                  ->orWhereRaw('JSON_CONTAINS(work_days, ?)', [(string) $isoWeekday]);
            })
            ->distinct('employee_uid')
            ->count('employee_uid');

        $porcentajeHoy  = $programadosHoy > 0 ? round($presentesHoy / $programadosHoy * 100, 1) : 0;

        // Sin marcar: programados hoy que no tienen ninguna marcación hoy
        $sinMarcarHoy = max(0, $programadosHoy - $presentesHoy);

        // Marcaron sin turno: tienen marcación hoy pero NO tienen programación activa hoy
        $uidsConProgramacionHoy = \DB::table('programations')
            ->where('status', 'Programado')
            ->where('start_date', '<=', $today->toDateString())
            ->where('end_date',   '>=', $today->toDateString())
            ->where(function ($q) use ($isoWeekday) {
                $q->whereNull('work_days')
                  ->orWhereRaw('JSON_CONTAINS(work_days, CAST(? AS JSON))', [$isoWeekday]);
            })
            ->pluck('employee_uid')->unique()->toArray();

        $sinTurnoHoy = \DB::table('marking_logs')
            ->whereDate('fecha', $today->toDateString())
            ->whereNotIn('empleado_uid', $uidsConProgramacionHoy)
            ->distinct('empleado_uid')
            ->count('empleado_uid');

        // Tardanzas hoy: primera marcación del empleado > hora_entrada + 15 min
        $tardanzasHoy = \DB::table('programations as p')
            ->join('calendars as c', 'c.id', '=', 'p.calendar_id')
            ->join(\DB::raw('(SELECT empleado_uid, MIN(hora) as primera_marca FROM marking_logs WHERE fecha = "' . $today->toDateString() . '" GROUP BY empleado_uid) as ml'), 'ml.empleado_uid', '=', 'p.employee_uid')
            ->where('p.status', 'Programado')
            ->where('p.start_date', '<=', $today->toDateString())
            ->where('p.end_date',   '>=', $today->toDateString())
            ->where(function ($q) use ($isoWeekday) {
                $q->whereNull('p.work_days')
                  ->orWhereRaw('JSON_CONTAINS(p.work_days, ?)', [(string) $isoWeekday]);
            })
            ->whereRaw('ml.primera_marca > ADDTIME(c.hora_entrada, "00:15:00")')
            ->whereNotNull('c.hora_entrada')
            ->distinct('p.employee_uid')
            ->count('p.employee_uid');

        // Ausencias activas hoy
        $ausenciasHoy = \DB::table('employee_absences')
            ->where('status', 'Activa')
            ->where('start_date', '<=', $today->toDateString())
            ->where('end_date',   '>=', $today->toDateString())
            ->count();

        // Ausencias por tipo últimos 30 días (para gráfica de dona)
        $ausenciasPorTipo = \DB::table('employee_absences')
            ->selectRaw('type, COUNT(*) as total')
            ->where('start_date', '>=', $from)
            ->where('start_date', '<=', $to)
            ->groupBy('type')
            ->orderByDesc('total')
            ->get();

        // Marcaciones por hora del día hoy (histograma)
        $marcacionesPorHora = \DB::table('marking_logs')
            ->selectRaw('HOUR(hora) as hora, COUNT(*) as total')
            ->whereDate('fecha', $today)
            ->groupBy(\DB::raw('HOUR(hora)'))
            ->orderBy('hora')
            ->get()
            ->keyBy('hora');

        $horaData = [];
        for ($h = 5; $h <= 22; $h++) {
            $horaData[] = [
                'hora'  => str_pad($h, 2, '0', STR_PAD_LEFT) . ':00',
                'total' => (int) ($marcacionesPorHora->get($h)?->total ?? 0),
            ];
        }

        // Línea de tendencia: últimos 30 días
        $byDay = \DB::table('marking_logs')
            ->selectRaw('fecha, COUNT(DISTINCT empleado_uid) as presentes')
            ->whereBetween('fecha', [$from, $to])
            ->groupBy('fecha')
            ->orderBy('fecha')
            ->get()->keyBy('fecha');

        $trendData = [];
        for ($i = 29; $i >= 0; $i--) {
            $day = $today->copy()->subDays($i)->toDateString();
            $trendData[] = [
                'fecha'     => \Carbon\Carbon::parse($day)->locale('es')->isoFormat('D MMM'),
                'presentes' => (int) ($byDay->get($day)?->presentes ?? 0),
            ];
        }

        // Barras por área: todas las áreas con empleados activos
        $totalByArea = \DB::table('employees as e')
            ->join('areas as a', 'a.id', '=', 'e.area_id')
            ->selectRaw('a.id as area_id, a.nombre as area, COUNT(*) as total')
            ->where('e.estado', 'Activo')
            ->whereNotNull('e.area_id')
            ->groupBy('a.id', 'a.nombre')
            ->orderBy('a.nombre')
            ->get();

        $presentesByArea = \DB::table('marking_logs as ml')
            ->join('employees as e', 'e.uid', '=', 'ml.empleado_uid')
            ->selectRaw('e.area_id, COUNT(DISTINCT ml.empleado_uid) as presentes')
            ->whereBetween('ml.fecha', [$from, $to])
            ->whereNotNull('e.area_id')
            ->groupBy('e.area_id')
            ->get()->keyBy('area_id');

        $areaData = $totalByArea->map(fn($row) => [
            'area'      => $row->area,
            'presentes' => (int) ($presentesByArea->get($row->area_id)?->presentes ?? 0),
            'ausentes'  => max(0, $row->total - (int) ($presentesByArea->get($row->area_id)?->presentes ?? 0)),
        ])->values();

        return Inertia::render('AsistenciaDashboard', [
            'currentRouteName' => 'asistencia-dashboard',
            'presentesHoy'      => $presentesHoy,
            'presentesAyer'     => $presentesAyer,
            'marcacionesHoy'    => $marcacionesHoy,
            'programadosHoy'    => $programadosHoy,
            'porcentajeHoy'     => $porcentajeHoy,
            'sinMarcarHoy'      => $sinMarcarHoy,
            'sinTurnoHoy'       => $sinTurnoHoy,
            'tardanzasHoy'      => $tardanzasHoy,
            'ausenciasHoy'      => $ausenciasHoy,
            'ausenciasPorTipo'  => $ausenciasPorTipo,
            'horaData'          => $horaData,
            'trendData'        => $trendData,
            'areaData'         => $areaData,
        ]);
    })->name('asistencia-dashboard');
    Route::get('/Markings', function () {
        return Inertia::render('MarkingsLogs', [
            'currentRouteName' => 'markinglogs',
            'devices' => Device::select('id', 'name')->orderBy('name')->get(),
        ]);
    })->name('markinglogs');

    Route::get('/calendario-marcaciones', function () {
        $employees = \App\Models\Employee::activos()
            ->with(['contrato:id,name'])
            ->orderByName()
            ->get(['uid', 'nombres', 'apellidos', 'area_id', 'contrato_id']);
        $areas = \App\Models\area::orderBy('nombre')->get(['id', 'nombre']);
        return Inertia::render('CalendarioVsMarcaciones', [
            'currentRouteName' => 'calendario-marcaciones',
            'employees' => $employees,
            'areas' => $areas,
        ]);
    })->name('calendario.marcaciones');

    Route::get('/calendario-marcaciones/data', [CalendarioMarcacionesController::class, 'data'])
        ->name('calendario.marcaciones.data');

    Route::get('/calendario-marcaciones/swaps', [ShiftSwapController::class, 'byEmployee'])
        ->name('calendario.marcaciones.swaps');

    // Consulta de marcaciones por cédula, con el lector y exportación a Excel.
    Route::get('/marcaciones-por-cedula', [MarcacionesEmpleadoController::class, 'index'])
        ->name('marcaciones.cedula');
    Route::get('/marcaciones-por-cedula/buscar', [MarcacionesEmpleadoController::class, 'buscar'])
        ->name('marcaciones.cedula.buscar');
    Route::get('/marcaciones-por-cedula/exportar', [MarcacionesEmpleadoController::class, 'exportar'])
        ->name('marcaciones.cedula.exportar');

    Route::get('/alertas', function () {
        return Inertia::render('Alertas', ['currentRouteName' => 'alertas']);
    })->name('alertas');
});

Route::middleware(['auth', 'permission:dispositivos.gestionar'])->group(function () {
    Route::get('/devices', [DeviceController::class, 'index'])->name('devices.index');
    Route::get('/devices/create', [DeviceController::class, 'create'])->name('devices.create');
    Route::post('/devices', [DeviceController::class, 'store'])->name('devices.store');
    Route::put('/devices/{device}', [DeviceController::class, 'update'])->name('devices.update');
    Route::delete('/devices/{device}', [DeviceController::class, 'destroy'])->name('devices.destroy');

    // Lee por red el algoritmo de huella de cada equipo y avisa si el parque
    // mezcla familias incompatibles, antes de intentar propagar.
    Route::post('/devices/comprobar-hardware', [ZktecoSyncController::class, 'checkHardware'])
        ->name('devices.comprobarHardware');
    Route::get('/devices/compatibilidad', [ZktecoSyncController::class, 'compatibility'])
        ->name('devices.compatibilidad');

    // Repuebla un huellero nuevo o reemplazado con las huellas respaldadas.
    Route::post('/devices/{device}/restaurar-huellas', [ZktecoSyncController::class, 'restoreFingerprints'])
        ->name('devices.restaurarHuellas');

    // Horas de descarga programada: sustituyen al intervalo fijo del
    // planificador por horas concretas que define el usuario.
    Route::get('/horas-descarga', [DownloadScheduleController::class, 'index'])
        ->name('horasDescarga.index');
    Route::post('/horas-descarga', [DownloadScheduleController::class, 'store'])
        ->name('horasDescarga.store');
    Route::put('/horas-descarga/{schedule}', [DownloadScheduleController::class, 'update'])
        ->name('horasDescarga.update');
    Route::delete('/horas-descarga/{schedule}', [DownloadScheduleController::class, 'destroy'])
        ->name('horasDescarga.destroy');

    // Descarga manual, aparte del calendario de horas programadas.
    Route::post('/descarga-manual', [DownloadScheduleController::class, 'ejecutarManual'])
        ->name('descargaManual.ejecutar');
});
