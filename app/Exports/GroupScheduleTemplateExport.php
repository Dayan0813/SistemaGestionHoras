<?php

namespace App\Exports;

use App\Models\area;
use App\Services\AreaScheduleQuery;
use Carbon\Carbon;
use Maatwebsite\Excel\Concerns\FromArray;
use Maatwebsite\Excel\Concerns\WithEvents;
use Maatwebsite\Excel\Concerns\WithTitle;
use Maatwebsite\Excel\Events\AfterSheet;
use PhpOffice\PhpSpreadsheet\Cell\Coordinate;
use PhpOffice\PhpSpreadsheet\Style\Alignment;
use PhpOffice\PhpSpreadsheet\Style\Border;
use PhpOffice\PhpSpreadsheet\Style\Fill;

/**
 * Plantilla de programación para un grupo completo en UNA sola hoja.
 * Cada área ocupa su propio bloque de filas, separado por una fila vacía.
 */
class GroupScheduleTemplateExport implements FromArray, WithTitle, WithEvents
{
    /** @var array{areaModel: area, export: AreaScheduleTemplateExport, startRow: int, rows: array}[] */
    private array $blocks = [];

    private int $dayCount = 0;

    public function __construct(
        private string $grupo,
        private int $year,
        private int $month,
        private ?string $startDate = null,
        private ?int $days = null,
        // Coordinador: sus áreas asignadas. Limita el grupo a esas áreas y ofrece en la lista
        // de empleados de cada área al personal de TODAS ellas. Vacío = todas las áreas del
        // grupo, cada una con solo su propio personal.
        private array $coordinatorAreaIds = [],
    ) {
        $areas = area::where('grupo', $this->grupo)
            ->when(!empty($this->coordinatorAreaIds), fn ($q) => $q->whereIn('id', $this->coordinatorAreaIds))
            ->orderBy('nombre')
            ->get();

        foreach ($areas as $areaModel) {
            $employees = AreaScheduleQuery::activeEmployees($areaModel->id, $this->coordinatorAreaIds);
            $export = new AreaScheduleTemplateExport(
                $employees,
                $this->year,
                $this->month,
                $areaModel->nombre,
                $areaModel->scheduling_mode ?? 'fijo',
                $areaModel->id,
                $this->startDate,
                $this->days,
            );
            // Coordinador: la lista de horarios incluye los de todas sus áreas.
            $export->withExtraAreas($this->coordinatorAreaIds);
            $this->blocks[] = [
                'areaModel' => $areaModel,
                'export'    => $export,
                'rows'      => $export->array(),
                'startRow'  => 0, // se calcula abajo
            ];
        }

        // Calcular startRow de cada bloque y dayCount global
        $currentRow = 1;
        foreach ($this->blocks as &$block) {
            $block['startRow'] = $currentRow;
            $currentRow += count($block['rows']) + 1; // +1 fila vacía separadora
        }
        unset($block);

        // dayCount lo tomamos del primer bloque (todos tienen el mismo período)
        if (!empty($this->blocks)) {
            $from = $this->startDate !== null
                ? Carbon::parse($this->startDate)->startOfWeek(Carbon::MONDAY)
                : Carbon::create($this->year, $this->month, 1);
            $count = $this->startDate !== null && $this->days !== null
                ? $this->days
                : $from->daysInMonth;
            $this->dayCount = max($count, 1);
        }
    }

    public function title(): string
    {
        return substr("Plantilla {$this->grupo}", 0, 31);
    }

    public function array(): array
    {
        $rows = [];
        foreach ($this->blocks as $block) {
            foreach ($block['rows'] as $row) {
                $rows[] = $row;
            }
            $rows[] = ['']; // fila vacía separadora
        }
        return $rows;
    }

    public function registerEvents(): array
    {
        return [
            AfterSheet::class => function (AfterSheet $event) {
                $sheet = $event->sheet->getDelegate();
                $this->styleSheet($sheet);
            },
        ];
    }

    private function styleSheet(\PhpOffice\PhpSpreadsheet\Worksheet\Worksheet $sheet): void
    {
        $lastCol = Coordinate::stringFromColumnIndex(3 + $this->dayCount);

        // Anchos de columna
        $sheet->getColumnDimension('A')->setWidth(16);
        $sheet->getColumnDimension('C')->setWidth(14);
        for ($col = 4; $col <= 3 + $this->dayCount; $col++) {
            $sheet->getColumnDimension(Coordinate::stringFromColumnIndex($col))->setWidth(22);
        }

        // Ancho de B: el label más largo entre todos los puestos y empleados de todos los bloques
        $maxLen = 20;
        foreach ($this->blocks as $block) {
            $ref = new \ReflectionObject($block['export']);

            $empProp = $ref->getProperty('employees');
            $empProp->setAccessible(true);
            $employees = $empProp->getValue($block['export']);
            foreach ($employees as $e) {
                $maxLen = max($maxLen, mb_strlen(AreaScheduleTemplateExport::employeeLabel($e)));
            }

            $posProp = $ref->getProperty('workPositions');
            $posProp->setAccessible(true);
            $positions = $posProp->getValue($block['export']);
            foreach ($positions as $p) {
                $label = $p->attraction ? "{$p->name} - {$p->attraction}" : $p->name;
                $maxLen = max($maxLen, mb_strlen($label));
            }
        }
        // Factor ~1.2 para convertir caracteres a unidades de ancho de Excel
        $sheet->getColumnDimension('B')->setWidth((int) ceil($maxLen * 1.2));

        foreach ($this->blocks as $i => $block) {
            $startRow = $block['startRow'];
            $rowCount = count($block['rows']);
            $endRow   = $startRow + $rowCount - 1;

            // Cada área usa 3 columnas auxiliares (empleados, fijos, temporales): 1024, 1027, 1030…
            $listBaseCol = 1024 + $i * 3;
            $block['export']->applyAreaStyles($sheet, $startRow, $listBaseCol);

            // Fila 1 del bloque: título mergeado
            $titleRow = $startRow;
            $sheet->mergeCells("A{$titleRow}:{$lastCol}{$titleRow}");
            $sheet->getStyle("A{$titleRow}")->getFont()->setBold(true)->setSize(13);
            $sheet->getStyle("A{$titleRow}")->getFill()
                ->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB('1F3864');
            $sheet->getStyle("A{$titleRow}")->getFont()->getColor()->setRGB('FFFFFF');
            $sheet->getRowDimension($titleRow)->setRowHeight(26);

            // Fila 2 del bloque: encabezados de columnas
            $headerRow = $startRow + 1;
            $sheet->getStyle("A{$headerRow}:{$lastCol}{$headerRow}")
                ->getFont()->setBold(true)->setSize(10);
            $sheet->getStyle("A{$headerRow}:{$lastCol}{$headerRow}")
                ->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB('E5E7EB');
            $sheet->getStyle("D{$headerRow}:{$lastCol}{$headerRow}")
                ->getAlignment()->setWrapText(true)
                ->setHorizontal(Alignment::HORIZONTAL_CENTER)
                ->setVertical(Alignment::VERTICAL_CENTER);
            $sheet->getRowDimension($headerRow)->setRowHeight(32);

            // Bordes del bloque completo
            $sheet->getStyle("A{$titleRow}:{$lastCol}{$endRow}")
                ->getBorders()->getAllBorders()
                ->setBorderStyle(Border::BORDER_THIN)
                ->getColor()->setRGB('D1D5DB');

            // Wrap text, fuente pequeña y altura en filas de datos (todo excepto título, encabezado y convención)
            $firstDataRow = $startRow + 2; // después de título y encabezado
            $lastDataRow  = $endRow - 1;   // antes de la fila de convención
            if ($firstDataRow <= $lastDataRow) {
                $sheet->getStyle("A{$firstDataRow}:B{$lastDataRow}")
                    ->getAlignment()->setWrapText(true)
                    ->setVertical(Alignment::VERTICAL_CENTER);
                $sheet->getStyle("D{$firstDataRow}:{$lastCol}{$lastDataRow}")
                    ->getFont()->setSize(8);
                $sheet->getStyle("D{$firstDataRow}:{$lastCol}{$lastDataRow}")
                    ->getAlignment()->setWrapText(true)
                    ->setVertical(Alignment::VERTICAL_CENTER)
                    ->setHorizontal(Alignment::HORIZONTAL_CENTER);
                for ($r = $firstDataRow; $r <= $lastDataRow; $r++) {
                    $sheet->getRowDimension($r)->setRowHeight(28);
                }
            }

            // Fila de convención (última fila del bloque): merge
            $sheet->mergeCells("A{$endRow}:{$lastCol}{$endRow}");
            $sheet->getStyle("A{$endRow}")->getAlignment()->setWrapText(true);

            // Colores de tipo de día en la fila de encabezado (reutilizamos la lógica del Export)
            $this->colorDayHeaderRow($sheet, $headerRow, $block['export']);

            // Freeze en primera área solo
        }

        // Congelar hasta la fila de encabezado de la primera área
        if (!empty($this->blocks)) {
            $freezeRow = $this->blocks[0]['startRow'] + 2;
            $sheet->freezePane("A{$freezeRow}");
        }
    }

    /** Pinta los encabezados de día con el color del tipo de día. */
    private function colorDayHeaderRow(
        \PhpOffice\PhpSpreadsheet\Worksheet\Worksheet $sheet,
        int $row,
        AreaScheduleTemplateExport $export,
    ): void {
        // Usamos reflexión para acceder a dayTypes y highSeasonRanges (propiedades privadas)
        $ref = new \ReflectionObject($export);

        $dayTypesProp = $ref->getProperty('dayTypes');
        $dayTypesProp->setAccessible(true);
        $dayTypes = $dayTypesProp->getValue($export);

        $isVariableProp = $ref->getProperty('isVariable');
        $isVariableProp->setAccessible(true);
        $isVariable = $isVariableProp->getValue($export);

        $highSeasonProp = $ref->getProperty('highSeasonRanges');
        $highSeasonProp->setAccessible(true);
        $highSeasonRanges = $highSeasonProp->getValue($export);

        $datesProp = $ref->getProperty('dates');
        $datesProp->setAccessible(true);
        $dates = $datesProp->getValue($export);

        foreach ($dates as $i => $date) {
            $day = $i + 1;
            $color = $isVariable && \App\Services\OperatingCalendar::isParkClosed($date, $highSeasonRanges)
                ? '#4B5563'
                : ($dayTypes[$date->toDateString()]['color'] ?? null);
            if ($color === null) continue;
            $cell = Coordinate::stringFromColumnIndex(3 + $day) . $row;
            $sheet->getStyle($cell)->getFill()
                ->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB(ltrim($color, '#'));
            $sheet->getStyle($cell)->getFont()->getColor()->setRGB('FFFFFF');
        }
    }
}
