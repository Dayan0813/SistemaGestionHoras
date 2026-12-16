<?php

namespace App\Imports;

use App\Exports\AreaScheduleTemplateExport;
use App\Models\area;
use Carbon\Carbon;
use Illuminate\Support\Collection;
use Maatwebsite\Excel\Concerns\ToCollection;
use Maatwebsite\Excel\Concerns\WithHeadingRow;

/**
 * Importa la plantilla de grupo (una sola hoja con bloques de áreas apiladas).
 * Cada bloque empieza con una fila de título "PROGRAMACION - NombreÁrea - del ...".
 * Divide la hoja en sub-colecciones y delega en AreaScheduleTemplateImport.
 */
class GroupScheduleTemplateImport implements ToCollection
{
    private array $errors = [];
    private array $staffingIssues = [];
    private int $totalCreated = 0;
    private int $totalAbsences = 0;

    public function __construct(
        private string $grupo,
        private int $year,
        private int $month,
        private array $coordinatorAreaIds = [],
    ) {}

    public function hasErrors(): bool { return !empty($this->errors); }
    public function getErrors(): array { return $this->errors; }
    public function getStaffingIssues(): array { return $this->staffingIssues; }
    public function getTotalCreated(): int { return $this->totalCreated; }
    public function getTotalAbsences(): int { return $this->totalAbsences; }

    public function collection(Collection $rows): void
    {
        // Áreas del grupo indexadas por nombre en minúsculas
        $groupAreas = area::where('grupo', $this->grupo)->orderBy('nombre')->get()
            ->keyBy(fn ($a) => mb_strtolower(trim($a->nombre)));

        // Dividir la hoja en bloques: cada bloque empieza cuando la celda A contiene
        // "PROGRAMACION - NombreÁrea - del ..." o la celda B tiene ese patrón.
        $blocks = $this->splitIntoBlocks($rows, $groupAreas);

        foreach ($blocks as ['areaModel' => $areaModel, 'rows' => $blockRows]) {
            $import = new AreaScheduleTemplateImport(
                $areaModel->id,
                $this->year,
                $this->month,
                $areaModel->scheduling_mode ?? 'fijo',
                null,
                [],
                $this->coordinatorAreaIds,
            );

            // Pasar las filas del bloque directamente
            $import->collection(collect($blockRows));

            if ($import->hasErrors()) {
                foreach ($import->getErrors() as $err) {
                    $this->errors[] = "[{$areaModel->nombre}] {$err}";
                }
                foreach ($import->getStaffingIssues() as $issue) {
                    $this->staffingIssues[] = $issue;
                }
                continue;
            }

            $summary = $import->getSummary();
            $this->totalCreated  += $summary['programations_created'];
            $this->totalAbsences += $summary['absences_created'];
        }
    }

    /**
     * Divide las filas en bloques, uno por área.
     * Una fila es "título de bloque" cuando su primera o segunda celda contiene "PROGRAMACION - ".
     */
    private function splitIntoBlocks(Collection $rows, Collection $groupAreas): array
    {
        $blocks = [];
        $currentArea = null;
        $currentRows = [];

        foreach ($rows as $row) {
            $cellA = trim((string) ($row[0] ?? ''));
            $cellB = trim((string) ($row[1] ?? ''));
            $titleCell = str_contains(strtoupper($cellA), 'PROGRAMACION') ? $cellA
                : (str_contains(strtoupper($cellB), 'PROGRAMACION') ? $cellB : null);

            if ($titleCell !== null) {
                // Guardar bloque anterior
                if ($currentArea !== null && !empty($currentRows)) {
                    $blocks[] = ['areaModel' => $currentArea, 'rows' => $currentRows];
                }
                // Buscar el área por nombre en el título
                $currentArea = $this->findAreaInTitle($titleCell, $groupAreas);
                $currentRows = $titleCell !== null ? [collect($row->toArray())] : [];
                continue;
            }

            // Fila vacía entre bloques: saltar pero no cortar el bloque actual
            if ($currentArea !== null) {
                $currentRows[] = collect($row->toArray());
            }
        }

        // Último bloque
        if ($currentArea !== null && !empty($currentRows)) {
            $blocks[] = ['areaModel' => $currentArea, 'rows' => $currentRows];
        }

        return $blocks;
    }

    /** Extrae el nombre del área del título y lo busca en el mapa de áreas del grupo. */
    private function findAreaInTitle(string $title, Collection $groupAreas): ?area
    {
        // Formato: "PROGRAMACION - NombreÁrea - del ..."
        if (preg_match('/PROGRAMACION\s*-\s*(.+?)\s*-\s*del\s/ui', $title, $m)) {
            $name = mb_strtolower(trim($m[1]));
            if ($groupAreas->has($name)) {
                return $groupAreas->get($name);
            }
            // Coincidencia parcial
            return $groupAreas->first(fn ($a) => str_contains($name, mb_strtolower(trim($a->nombre)))
                || str_contains(mb_strtolower(trim($a->nombre)), $name));
        }
        return null;
    }
}
