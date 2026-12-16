<?php

namespace App\Services;

use App\Models\Employee;
use Carbon\Carbon;
use Illuminate\Database\Eloquent\Collection;

/**
 * Empleados de un área con sus programaciones/excepciones de un mes dado.
 * Compartido por la vista de "Consulta por área" (JSON), su exportación a
 * Excel de una sola área, y la exportación de todas las áreas juntas.
 */
class AreaScheduleQuery
{
    public static function forMonth(int $areaId, int $year, int $month, array $extraAreaIds = []): Collection
    {
        return self::forRange(
            $areaId,
            Carbon::create($year, $month)->startOfMonth()->toDateString(),
            Carbon::create($year, $month)->endOfMonth()->toDateString(),
            $extraAreaIds,
        );
    }

    /**
     * Igual que forMonth() pero para un rango arbitrario de fechas (Y-m-d, ambos inclusive),
     * p. ej. una semana de lunes a domingo para la exportación semanal.
     */
    public static function forRange(int $areaId, string $rangeStart, string $rangeEnd, array $extraAreaIds = []): Collection
    {
        $areaIds = array_unique(array_merge([$areaId], $extraAreaIds));
        $overlaps = function ($query) use ($rangeStart, $rangeEnd) {
            $query->whereBetween('start_date', [$rangeStart, $rangeEnd])
                ->orWhereBetween('end_date', [$rangeStart, $rangeEnd])
                ->orWhere(function ($q) use ($rangeStart, $rangeEnd) {
                    $q->where('start_date', '<=', $rangeEnd)
                        ->where('end_date', '>=', $rangeStart);
                });
        };

        return Employee::query()
            // Personal de estas áreas, MÁS quien sea de otra área pero tenga turnos aquí en el
            // período (al programar se puede asignar personal de otras áreas del usuario).
            ->where(function ($q) use ($areaIds, $overlaps) {
                $q->whereIn('area_id', $areaIds)
                    ->orWhereHas('programations', function ($p) use ($areaIds, $overlaps) {
                        $p->whereIn('area_id', $areaIds)
                            ->where('status', '!=', 'Cancelado')
                            ->where($overlaps);
                    });
            })
            ->whereHas('programations', function ($q) use ($rangeStart, $rangeEnd) {
                $q->where('status', '!=', 'Cancelado')
                    ->where(function ($query) use ($rangeStart, $rangeEnd) {
                        $query->whereBetween('start_date', [$rangeStart, $rangeEnd])
                            ->orWhereBetween('end_date', [$rangeStart, $rangeEnd])
                            ->orWhere(function ($q) use ($rangeStart, $rangeEnd) {
                                $q->where('start_date', '<=', $rangeEnd)
                                    ->where('end_date', '>=', $rangeStart);
                            });
                    });
            })
            ->with([
                'contrato:id,name',
                'programations' => function ($q) use ($areaIds, $rangeStart, $rangeEnd) {
                    $q->whereIn('area_id', $areaIds)
                        ->where('status', '!=', 'Cancelado')
                        ->where(function ($query) use ($rangeStart, $rangeEnd) {
                        $query->whereBetween('start_date', [$rangeStart, $rangeEnd])
                            ->orWhereBetween('end_date', [$rangeStart, $rangeEnd])
                            ->orWhere(function ($q) use ($rangeStart, $rangeEnd) {
                                $q->where('start_date', '<=', $rangeEnd)
                                    ->where('end_date', '>=', $rangeStart);
                            });
                    })
                        ->with([
                            'calendar:id,area_id,hora_entrada,hora_salida,shift_type',
                            'workPosition:id,area_id,attraction,name',
                            'overrides' => function ($oq) use ($rangeStart, $rangeEnd) {
                                $oq->whereBetween('date', [$rangeStart, $rangeEnd])
                                    ->with([
                                        'calendar:id,area_id,hora_entrada,hora_salida,shift_type',
                                        'workPosition:id,area_id,attraction,name',
                                    ]);
                            }
                        ]);
                }
            ])
            ->orderByRaw('
            CASE WHEN EXISTS(
            SELECT 1 FROM coordinator_areas
            WHERE coordinator_areas.area_id = employees.area_id
            AND coordinator_areas.employee_uid = employees.uid
            ) THEN 0 ELSE 1 END ASC
            ')
            ->orderByName()
            ->get();
    }

    public static function activeEmployees(int $areaId, array $extraAreaIds = []): Collection
    {
        $areaIds = array_unique(array_merge([$areaId], $extraAreaIds));
        return Employee::query()
            ->whereIn('area_id', $areaIds)
            ->where('estado', 'Activo')
            ->orderByName()
            ->get();
    }
}
