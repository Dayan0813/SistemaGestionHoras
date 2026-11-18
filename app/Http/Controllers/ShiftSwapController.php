<?php

namespace App\Http\Controllers;

use App\Models\Employee;
use App\Models\ShiftSwap;
use Illuminate\Http\Request;
use Inertia\Inertia;

class ShiftSwapController extends Controller
{
    public function index()
    {
        $swaps = ShiftSwap::with(['employee', 'cover', 'registeredBy'])
            ->orderByDesc('swap_date')
            ->get()
            ->map(fn($s) => [
                'id'          => $s->id,
                'swap_date'   => $s->swap_date->format('Y-m-d'),
                'notes'       => $s->notes,
                'employee'    => [
                    'uid'    => $s->employee->uid,
                    'nombre' => trim("{$s->employee->nombres} {$s->employee->apellidos}"),
                ],
                'cover'       => [
                    'uid'    => $s->cover->uid,
                    'nombre' => trim("{$s->cover->nombres} {$s->cover->apellidos}"),
                ],
                'registered_by' => $s->registeredBy?->name,
            ]);

        $employees = Employee::where('estado', 'Activo')
            ->orderBy('apellidos')
            ->get(['uid', 'nombres', 'apellidos']);

        return Inertia::render('ShiftSwaps', [
            'swaps'     => $swaps,
            'employees' => $employees,
        ]);
    }

    public function store(Request $request)
    {
        $data = $request->validate([
            'employee_uid' => 'required|exists:employees,uid',
            'cover_uid'    => 'required|exists:employees,uid|different:employee_uid',
            'swap_date'    => 'required|date',
            'notes'        => 'nullable|string|max:500',
        ]);

        $data['registered_by'] = auth()->id();

        ShiftSwap::create($data);

        return back()->with('success', 'Cambio de turno registrado correctamente.');
    }

    public function destroy(ShiftSwap $shiftSwap)
    {
        $shiftSwap->delete();
        return back()->with('success', 'Cambio de turno eliminado.');
    }

    // Devuelve los cambios de turno de un empleado en un rango de fechas (para CalendarioVsMarcaciones)
    public function byEmployee(Request $request)
    {
        $request->validate([
            'uid'   => 'required|string',
            'desde' => 'required|date',
            'hasta' => 'required|date',
        ]);

        $uid   = $request->uid;
        $desde = $request->desde;
        $hasta = $request->hasta;

        // Días donde el empleado cedió su turno a alguien
        $cedidos = ShiftSwap::with('cover')
            ->where('employee_uid', $uid)
            ->whereBetween('swap_date', [$desde, $hasta])
            ->get()
            ->map(fn($s) => [
                'fecha'  => $s->swap_date->format('Y-m-d'),
                'tipo'   => 'cedido',
                'con'    => trim("{$s->cover->nombres} {$s->cover->apellidos}"),
                'notes'  => $s->notes,
            ]);

        // Días donde el empleado cubrió el turno de otro
        $cubiertos = ShiftSwap::with('employee')
            ->where('cover_uid', $uid)
            ->whereBetween('swap_date', [$desde, $hasta])
            ->get()
            ->map(fn($s) => [
                'fecha'  => $s->swap_date->format('Y-m-d'),
                'tipo'   => 'cubierto',
                'con'    => trim("{$s->employee->nombres} {$s->employee->apellidos}"),
                'notes'  => $s->notes,
            ]);

        return response()->json([
            'swaps' => $cedidos->merge($cubiertos)->values(),
        ]);
    }
}
