<?php

namespace App\Http\Controllers;

use App\Exports\MarcacionesEmpleadoExport;
use App\Models\area;
use App\Models\Employee;
use App\Models\MarkingLog;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Inertia\Inertia;
use Maatwebsite\Excel\Facades\Excel;

/**
 * Consulta de marcaciones por cédula o por área, con el lector donde se
 * registraron y exportación a Excel.
 */
class MarcacionesEmpleadoController extends Controller
{
    public function index()
    {
        return Inertia::render('Marcaciones/PorCedula', [
            'currentRouteName' => 'marcaciones.cedula',
            'areas' => area::orderBy('nombre')->get(['id', 'nombre']),
        ]);
    }

    /** Búsqueda para la pantalla. */
    public function buscar(Request $request)
    {
        $filtros = $this->validarFiltros($request);

        $empleados = $this->empleados($filtros);

        if ($empleados->isEmpty()) {
            return response()->json(['message' => $this->mensajeVacio($filtros)], 404);
        }

        $marcaciones = $this->consulta($empleados->pluck('uid'), $filtros)->get();

        // Índice por uid: evita una consulta por fila al pintar la tabla.
        $porUid = $empleados->keyBy('uid');

        return response()->json([
            'titulo' => $this->titulo($filtros, $empleados),
            'empleados' => $empleados->count(),
            'total' => $marcaciones->count(),
            'marcaciones' => $marcaciones->map(function ($m) use ($porUid) {
                $e = $porUid->get($m->empleado_uid);

                return [
                    'id' => $m->id,
                    'cedula' => $e?->documentos ?? '',
                    'empleado' => $e ? trim("{$e->nombres} {$e->apellidos}") : '',
                    'area' => $e?->area?->nombre ?? 'Sin área',
                    'fecha' => substr((string) $m->fecha, 0, 10),
                    'hora' => substr((string) $m->hora, 0, 8),
                    'lector' => $m->device?->name ?? 'Desconocido',
                    'ip' => $m->device?->ip,
                ];
            }),
        ]);
    }

    /** Mismo filtro que la pantalla, pero en Excel. */
    public function exportar(Request $request)
    {
        $filtros = $this->validarFiltros($request);

        $empleados = $this->empleados($filtros);

        if ($empleados->isEmpty()) {
            return back()->withErrors(['cedula' => $this->mensajeVacio($filtros)]);
        }

        $marcaciones = $this->consulta($empleados->pluck('uid'), $filtros)->get();

        $nombre = 'marcaciones_'
            . ($filtros['cedula'] ?? 'area_' . ($filtros['area_id'] ?? 'todas'))
            . '_' . now()->format('Ymd_His') . '.xlsx';

        return Excel::download(
            new MarcacionesEmpleadoExport(
                $marcaciones,
                $empleados->keyBy('uid'),
                $this->titulo($filtros, $empleados),
            ),
            $nombre
        );
    }

    /**
     * Se exige cédula o área: sin ninguna de las dos la consulta traería
     * las marcaciones de toda la empresa.
     */
    private function validarFiltros(Request $request): array
    {
        $validados = $request->validate([
            'cedula' => ['nullable', 'string'],
            'area_id' => ['nullable', 'exists:areas,id'],
            'desde' => ['nullable', 'date'],
            'hasta' => ['nullable', 'date'],
        ]);

        /*
         * Se exige al menos un filtro, pero un rango de fechas basta: es lo que
         * permite ver "las marcaciones de hoy" desde el dashboard sin tener que
         * elegir antes una persona o un área. Sin ningún filtro la consulta
         * traería la tabla entera, así que eso se sigue rechazando.
         */
        if (blank($validados['cedula'] ?? null)
            && blank($validados['area_id'] ?? null)
            && blank($validados['desde'] ?? null)
            && blank($validados['hasta'] ?? null)) {
            abort(422, 'Indique una cédula, un área o un rango de fechas.');
        }

        return $validados;
    }

    /** Empleados que cumplen el filtro. */
    private function empleados(array $filtros): Collection
    {
        /*
         * Filtrando sólo por fechas no hay criterio sobre el empleado, y
         * cargarlos todos (varios miles) para luego usar sus uid sería
         * malgastar memoria. Se parte de las marcaciones del rango y se traen
         * únicamente los empleados que aparecen en ellas.
         */
        if (blank($filtros['cedula'] ?? null) && blank($filtros['area_id'] ?? null)) {
            $uids = MarkingLog::query()
                ->when($filtros['desde'] ?? null, fn ($q, $d) => $q->whereDate('fecha', '>=', $d))
                ->when($filtros['hasta'] ?? null, fn ($q, $h) => $q->whereDate('fecha', '<=', $h))
                ->distinct()
                ->pluck('empleado_uid');

            if ($uids->isEmpty()) {
                return collect();
            }

            return Employee::with('area:id,nombre')
                ->whereIn('uid', $uids)
                ->orderBy('nombres')
                ->get();
        }

        return Employee::with('area:id,nombre')
            ->when(
                filled($filtros['cedula'] ?? null),
                fn ($q) => $q->where('documentos', trim($filtros['cedula']))
            )
            ->when(
                filled($filtros['area_id'] ?? null),
                fn ($q) => $q->where('area_id', $filtros['area_id'])
            )
            ->orderBy('nombres')
            ->get();
    }

    private function consulta(Collection $uids, array $filtros)
    {
        return MarkingLog::with('device:id,name,ip')
            ->whereIn('empleado_uid', $uids)
            ->when($filtros['desde'] ?? null, fn ($q, $d) => $q->whereDate('fecha', '>=', $d))
            ->when($filtros['hasta'] ?? null, fn ($q, $h) => $q->whereDate('fecha', '<=', $h))
            ->orderByDesc('fecha')
            ->orderByDesc('hora');
    }

    private function mensajeVacio(array $filtros): string
    {
        if (filled($filtros['cedula'] ?? null)) {
            return "No existe ningún empleado con la cédula {$filtros['cedula']}.";
        }

        if (filled($filtros['area_id'] ?? null)) {
            return 'El área seleccionada no tiene empleados registrados.';
        }

        return 'No hay marcaciones en el rango de fechas indicado.';
    }

    /** Encabezado del reporte, según lo que se haya filtrado. */
    private function titulo(array $filtros, Collection $empleados): string
    {
        if (filled($filtros['cedula'] ?? null)) {
            $e = $empleados->first();

            return trim("{$e->nombres} {$e->apellidos}") . '  ·  C.C. ' . $e->documentos;
        }

        if (filled($filtros['area_id'] ?? null)) {
            $areaNombre = area::find($filtros['area_id'])?->nombre ?? 'Área';

            return "Área: {$areaNombre}  ·  {$empleados->count()} empleado(s)";
        }

        // Sólo fechas: el encabezado describe el rango consultado.
        $desde = $filtros['desde'] ?? null;
        $hasta = $filtros['hasta'] ?? null;

        if ($desde && $hasta && $desde === $hasta) {
            return 'Marcaciones del ' . \Carbon\Carbon::parse($desde)->format('d/m/Y');
        }

        if ($desde && $hasta) {
            return 'Marcaciones del ' . \Carbon\Carbon::parse($desde)->format('d/m/Y')
                . ' al ' . \Carbon\Carbon::parse($hasta)->format('d/m/Y');
        }

        return $desde
            ? 'Marcaciones desde el ' . \Carbon\Carbon::parse($desde)->format('d/m/Y')
            : 'Marcaciones hasta el ' . \Carbon\Carbon::parse($hasta)->format('d/m/Y');
    }
}
