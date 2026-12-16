<?php

namespace App\Http\Controllers;

use App\Models\area as Area;
use App\Models\cargo as Cargo;
use App\Models\contrato as Contrato;
use App\Models\Employee;
use App\Models\Programations;
use Illuminate\Support\Facades\DB;
use Illuminate\Http\Request;
use Inertia\Inertia;

class EmployeeController extends Controller
{
    public function index(Request $request)
    {
        $user = auth()->user()->loadMissing('employee');
        $query = Employee::query();

        if ($user->hasRole('coordinator')) {
            $areaIds = $user->coordinatorAreaIds();

            if (empty($areaIds) && $user->employee?->area_id) {
                $areaIds = [$user->employee->area_id];
            }

            if (empty($areaIds)) {
                abort(403, 'Usuario sin área asignada');
            }

            $query->whereIn('area_id', $areaIds);
        }

        // =======================
        // FILTROS
        // =======================

        if ($request->filled('estado') && $request->estado !== 'Todos') {
            $query->where('estado', $request->estado);
        }

        if ($request->filled('area') && $request->area !== 'Todos') {
            $query->where('area_id', $request->area);
        }

        if ($request->filled('contrato_id') && $request->contrato_id !== 'Todos') {
            $query->where('contrato_id', $request->contrato_id);
        }

        // =======================
        // BÚSQUEDA
        // =======================

        if ($request->filled('search')) {
            $search = $request->search;

            $query->where(function ($q) use ($search) {
                $q->where('uid', 'LIKE', "{$search}%")
                    ->orWhereNameLike($search)
                    ->orWhere('empresa', 'LIKE', "%{$search}%")
                    ->orWhereHas('cargo', function ($c) use ($search) {
                        $c->where('name', 'LIKE', "%{$search}%");
                    })
                    ->orWhereHas('contrato', function ($c) use ($search) {
                        $c->where('name', 'LIKE', "%{$search}%");
                    });
            });
        }

        // =======================
        // LISTADO
        // =======================

        $employees = $query
            ->with(['area', 'cargo', 'contrato'])
            ->orderByName()
            ->paginate(50)
            ->withQueryString();

        // =======================
        // ESTADÍSTICAS
        // =======================

        $totalEmployees = (clone $query)->count();
        $totalActiveEmployees = (clone $query)->where('estado', 'Activo')->count();
        $totalInactiveEmployees = (clone $query)->where('estado', 'Inactivo')->count();

        $byContrato = (clone $query)->with('contrato')
            ->get()
            ->groupBy(fn($e) => $e->contrato?->name ?? 'Sin contrato')
            ->map(fn($group) => $group->count())
            ->toArray();

        // =======================
        // DATA PARA FILTROS
        // =======================

        return Inertia::render('Empleados', [
            'employees' => $employees,
            'stats' => [
                'total' => $totalEmployees,
                'Activos' => $totalActiveEmployees,
                'Inactivos' => $totalInactiveEmployees,
                'Contratos' => $byContrato,
            ],
            'filters' => $request->only([
                'estado',
                'area',
                'contrato_id',
                'search'
            ]),
            'areas' => $user->hasRole('coordinator')
                ? Area::whereIn('id', $user->coordinatorAreaIds() ?: [$user->employee?->area_id])->select('nombre', 'id', 'centro_costo')->orderBy('nombre')->get()
                : Area::select('nombre', 'id', 'centro_costo')->orderBy('nombre')->get(),
            'cargo' => Cargo::pluck('name', 'id'),
            'contrato' => Contrato::pluck('name', 'id'),
            'currentRouteName' => 'empleados',
        ]);
    }

    // =======================
    // STORE
    // =======================

    public function store(Request $request)
    {
        $user = auth()->user()->loadMissing('employee');

        $validated = $request->validate([
            // El nombre completo (name) lo arma el modelo a partir de nombres + apellidos.
            'nombres' => 'required|string|max:255',
            'apellidos' => 'nullable|string|max:255',
            'cardno' => 'nullable|string',
            'estado' => 'required|string',
            'documentos' => 'nullable|string',
            'dispositivo' => 'nullable|string',
            'horario' => 'nullable|string',
            'empresa' => 'nullable|string',
            'cargo_id' => 'nullable|exists:cargo,id',
            'contrato_id' => 'nullable|exists:contrato,id',
            'dependencia' => 'nullable|string',
            'area_id' => 'nullable|exists:areas,id',
            'centrocosto' => 'nullable|string',
        ]);

        // Coordinador: solo puede crear empleados en su propia área.
        if ($user->hasRole('coordinator')) {
            if (!$user->employee?->area_id) {
                abort(403, 'Usuario sin área asignada');
            }
            $validated['area_id'] = $user->employee->area_id;
        }

        // Mismo criterio área/cargo/contrato que update()
        if (!empty($validated['area_id'])) {
            $area = Area::find($validated['area_id']);
            $validated['centrocosto'] = $area?->centro_costo;
        } elseif (!empty($validated['centrocosto'])) {
            $area = Area::where('centro_costo', $validated['centrocosto'])->first();
            if ($area) {
                $validated['area_id'] = $area->id;
            }
        }

        if (!empty($validated['cargo_id'])) {
            $validated['cargo'] = $validated['cargo_id'];
        }

        if (!empty($validated['contrato_id'])) {
            $contrato = Contrato::find($validated['contrato_id']);
            $validated['tipo_contrato'] = $contrato?->name;
            $validated['empresa'] = $contrato?->id;
        }

        /*
         * El uid es la identidad del empleado: lo referencian programaciones,
         * marcaciones y la cuenta de usuario, y es además el identificador con el
         * que la persona marca en el huellero. No se pide en el formulario.
         *
         * Tiene que ser NUMÉRICO: el aparato sólo acepta números como
         * identificador de marcación. Antes se generaba como 'M' + aleatorio, y
         * esos empleados nunca podían registrar una marcación aunque estuvieran
         * enrolados. Se toma el siguiente número libre por encima del máximo.
         */
        $maxUid = (int) Employee::whereRaw('uid REGEXP "^[0-9]+$"')
            ->max(DB::raw('CAST(uid AS UNSIGNED)'));

        $uid = (string) max($maxUid + 1, 10000);
        while (Employee::where('uid', $uid)->exists()) {
            $uid = (string) ((int) $uid + 1);
        }

        Employee::create([
            ...$validated,
            'uid' => $uid,
        ]);

        return redirect()
            ->route('empleados')
            ->with('success', 'Empleado creado correctamente');
    }

    // =======================
    // UPDATE
    // =======================

    public function update(Request $request, Employee $employee)
    {
        $this->ensureCoordinatorArea($employee);

        // uid es intencionalmente NO editable: programaciones, marcaciones y el
        // usuario de acceso lo referencian como llave foránea; cambiarlo dejaría
        // huérfanos esos registros.
        $validated = $request->validate([
            // El nombre completo (name) lo arma el modelo a partir de nombres + apellidos.
            'nombres' => 'required|string|max:255',
            'apellidos' => 'nullable|string|max:255',
            'cardno' => 'nullable|string',
            'estado' => 'required|string',
            'documentos' => 'nullable|string',
            'dispositivo' => 'nullable|string',
            'horario' => 'nullable|string',
            'empresa' => 'nullable|string',
            'cargo_id' => 'nullable|exists:cargo,id',
            'contrato_id' => 'nullable|exists:contrato,id',
            'dependencia' => 'nullable|string',
            'area_id' => 'nullable|exists:areas,id',
            'centrocosto' => 'nullable|string',
        ]);

        // ===============================
        // ÁREA → CENTRO DE COSTO
        // ===============================
        if (!empty($validated['area_id'])) {
            $area = Area::find($validated['area_id']);
            $validated['centrocosto'] = $area?->centro_costo;
        }

        // ===============================
        // CENTRO DE COSTO → ÁREA (RESPALDO)
        // ===============================
        if (empty($validated['area_id']) && !empty($validated['centrocosto'])) {
            $area = Area::where('centro_costo', $validated['centrocosto'])->first();
            if ($area) {
                $validated['area_id'] = $area->id;
            }
        }

        // ===============================
        // CARGO
        // ===============================
        if (!empty($validated['cargo_id'])) {
            $validated['cargo'] = $validated['cargo_id'];
        }

        // ===============================
        // CONTRATO → EMPRESA
        // ===============================
        if (!empty($validated['contrato_id'])) {
            $contrato = Contrato::find($validated['contrato_id']);
            $validated['tipo_contrato'] = $contrato?->name;
            $validated['empresa'] = $contrato?->id;
        }

        $previousAreaId = $employee->area_id;

        $employee->update($validated);

        // Si el área cambió, sus programaciones vigentes/futuras de la área ANTERIOR
        // se cancelan: si no, quedarían "activas" ahí para siempre y podrían solaparse
        // en fecha con las nuevas de la área actual (ver ProgramationsController::store/
        // update, que ahora acota los choques a una sola área) sin que nada las descarte.
        // El historial pasado (end_date ya vencido) se deja intacto.
        if (!empty($validated['area_id']) && $previousAreaId && (int) $validated['area_id'] !== (int) $previousAreaId) {
            Programations::where('employee_uid', $employee->uid)
                ->where('area_id', $previousAreaId)
                ->where('status', '!=', 'Cancelado')
                ->where('end_date', '>=', now()->toDateString())
                ->update(['status' => 'Cancelado']);
        }

        return redirect()
            ->route('empleados')
            ->with('success', 'Empleado actualizado correctamente');
    }


    // =======================
    // DELETE
    // =======================

    public function destroy($id)
    {
        $employee = Employee::findOrFail($id);
        $this->ensureCoordinatorArea($employee);

        // Borrar un empleado elimina en cascada (a nivel de base de datos) su
        // cuenta de usuario, sus programaciones y sus marcaciones. Si tiene
        // algo de eso, se bloquea el borrado: para dejar de contar a alguien
        // que ya no trabaja aquí, se usa el estado "Inactivo", que conserva
        // el historial en vez de destruirlo.
        if ($employee->user()->exists()) {
            return back()->withErrors([
                'delete' => 'Este empleado tiene una cuenta de acceso al sistema. Elimina o reasigna esa cuenta antes de poder eliminarlo.',
            ]);
        }

        if ($employee->programations()->exists() || $employee->markingLogs()->exists()) {
            return back()->withErrors([
                'delete' => 'Este empleado tiene programaciones o marcaciones registradas. Márcalo como "Inactivo" para conservar su historial en vez de eliminarlo.',
            ]);
        }

        $employee->delete();

        return redirect()
            ->route('empleados')
            ->with('success', 'Empleado eliminado correctamente');
    }

    // =======================
    // PERFIL (solo lectura)
    // =======================

    /**
     * Ficha de un empleado para mostrar al hacer clic en su nombre desde las vistas de
     * programación (Consulta por área, Vista previa). Mismo control de acceso que
     * update/destroy: un coordinador solo ve empleados de su propia área; admin/aux_th/
     * aux_admin_th pueden ver cualquiera (ensureCoordinatorArea ya maneja esa distinción).
     */
    public function profile(string $uid)
    {
        $employee = Employee::where('uid', $uid)
            ->with(['area:id,nombre', 'cargo:id,name', 'contrato:id,name'])
            ->firstOrFail();

        $this->ensureCoordinatorArea($employee);

        // 'cargo' es a la vez una columna de texto libre legacy (empleados viejos, sin
        // cargo_id normalizado) y el nombre de la relación cargo() — cuando la columna tiene
        // valor, la propiedad mágica $employee->cargo devuelve ese STRING en vez del modelo
        // relacionado, y "$employee->cargo?->name" revienta contra un string. getRelationValue()
        // fuerza a leer la relación real (ya cargada arriba con el 'with'), sin ese conflicto.
        $cargoRelation = $employee->getRelationValue('cargo');
        $cargoLegacyText = is_string($employee->getAttributes()['cargo'] ?? null) ? $employee->getAttributes()['cargo'] : null;

        return response()->json([
            'uid' => $employee->uid,
            'name' => $employee->name,
            'estado' => $employee->estado,
            'cardno' => $employee->cardno,
            'documentos' => $employee->documentos,
            'dispositivo' => $employee->dispositivo,
            'horario' => $employee->horario,
            'empresa' => $employee->empresa,
            'dependencia' => $employee->dependencia,
            'centrocosto' => $employee->centrocosto,
            'area' => $employee->area?->nombre,
            'cargo' => $cargoRelation?->name ?? $cargoLegacyText,
            'contrato' => $employee->contrato?->name,
        ]);
    }

    private function ensureCoordinatorArea(Employee $employee): void
    {
        $user = auth()->user()->loadMissing('employee');

        if (!$user->hasRole('coordinator')) {
            return;
        }

        if (!$user->employee?->area_id || (int) $user->employee->area_id !== (int) $employee->area_id) {
            abort(403, 'No puedes gestionar empleados de otra área');
        }
    }
}
