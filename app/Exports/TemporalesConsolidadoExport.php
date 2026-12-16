<?php

namespace App\Exports;

use Carbon\Carbon;
use Illuminate\Support\Str;
use Maatwebsite\Excel\Concerns\FromArray;
use Maatwebsite\Excel\Concerns\WithEvents;
use Maatwebsite\Excel\Concerns\WithStrictNullComparison;
use Maatwebsite\Excel\Concerns\WithTitle;
use Maatwebsite\Excel\Events\AfterSheet;
use PhpOffice\PhpSpreadsheet\Cell\Coordinate;
use PhpOffice\PhpSpreadsheet\Style\Alignment;
use PhpOffice\PhpSpreadsheet\Style\Border;
use PhpOffice\PhpSpreadsheet\Style\Fill;
use PhpOffice\PhpSpreadsheet\Worksheet\PageSetup;

/**
 * Control mensual de temporales en una sola hoja, agrupados por área: cada área abre con una
 * franja (su total y presentes por día) y debajo va una fila por temporal con su total de días
 * trabajados y una columna por cada día del mes (✓ = asistió). La fila bajo el encabezado suma
 * cuántos temporales hubo cada día en todo el parque. En cada área van primero los que
 * asistieron; los demás, al final en gris.
 */
class TemporalesConsolidadoExport implements FromArray, WithEvents, WithStrictNullComparison, WithTitle
{
    private const MESES = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
        'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

    private const DIAS = ['', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

    private const HEADER_ROW = 4;   // día de la semana; el número del día va en la fila siguiente
    private const TOTAL_ROW = 6;    // debajo del encabezado para que siempre se vea
    private const FIRST_ROW = 7;
    private const FIRST_DAY_COL = 4; // A: #, B: nombre, C: total

    /** Filas de la hoja donde empieza cada área (se llenan en array()). */
    private array $areaRows = [];

    private int $lastRow = self::TOTAL_ROW;

    public function __construct(
        private int $year,
        private int $month,
        private array $temporales,   // [{uid, nombre, area}]
        private array $marcaciones,  // [{empleado_uid, fecha}]
    ) {}

    public function title(): string
    {
        return self::MESES[$this->month] . ' ' . $this->year;
    }

    public function array(): array
    {
        $daysInMonth = $this->daysInMonth();

        $asistio = [];
        foreach ($this->marcaciones as $m) {
            $m = (array) $m;
            $asistio[$m['empleado_uid']][(int) date('j', strtotime($m['fecha']))] = true;
        }

        $weekdays = ['#', 'Área / Nombre', 'Días trabajados'];
        $numbers = ['', '', ''];
        for ($d = 1; $d <= $daysInMonth; $d++) {
            $weekdays[] = self::DIAS[$this->isoWeekday($d)];
            $numbers[] = $d;
        }

        $body = [];
        $perDay = array_fill(1, $daysInMonth, 0);
        // sortBy es estable: dentro de cada grupo se conserva el orden alfabético.
        $areas = collect($this->temporales)
            ->map(fn ($t) => (array) $t)
            ->sortBy(fn ($t) => isset($asistio[$t['uid']]) ? 0 : 1)
            ->groupBy(fn ($t) => $t['area'] ?? '')
            ->sortKeysUsing(fn ($a, $b) => ($a === '') <=> ($b === '') ?: strcasecmp(Str::ascii($a), Str::ascii($b)));

        $this->areaRows = [];
        foreach ($areas as $area => $temporales) {
            $this->areaRows[] = self::FIRST_ROW + count($body);
            $areaPerDay = array_fill(1, $daysInMonth, 0);
            $rows = [];
            foreach ($temporales as $i => $t) {
                $days = $asistio[$t['uid']] ?? [];
                $row = [$i + 1, $t['nombre'], count($days)];
                for ($d = 1; $d <= $daysInMonth; $d++) {
                    $present = isset($days[$d]);
                    $row[] = $present ? '✓' : null;
                    $areaPerDay[$d] += $present ? 1 : 0;
                    $perDay[$d] += $present ? 1 : 0;
                }
                $rows[] = $row;
            }
            $count = count($temporales);
            $label = ($area === '' ? 'Sin área' : $area) . " ({$count} " . ($count === 1 ? 'temporal' : 'temporales') . ')';
            array_push(
                $body,
                // Los días sin nadie quedan vacíos para no llenar la franja de ceros.
                [$label, '', array_sum($areaPerDay), ...array_map(fn ($n) => $n ?: null, array_values($areaPerDay))],
                ...$rows,
            );
        }
        $this->lastRow = self::TOTAL_ROW + count($body);

        return [
            ['Control de temporales — ' . $this->title()],
            ['✓ = asistió ese día (tiene marcación). En cada área aparecen primero los que asistieron en el mes; los que no, al final en gris.'],
            [''],
            $weekdays,
            $numbers,
            ['', 'Temporales presentes por día', array_sum($perDay), ...array_values($perDay)],
            ...$body,
        ];
    }

    public function registerEvents(): array
    {
        return [AfterSheet::class => function (AfterSheet $event) {
            $sheet = $event->sheet->getDelegate();
            $daysInMonth = $this->daysInMonth();
            $header = self::HEADER_ROW;
            $first = self::FIRST_ROW;
            $totalRow = self::TOTAL_ROW;
            $lastRow = $this->lastRow;
            $firstDay = Coordinate::stringFromColumnIndex(self::FIRST_DAY_COL);
            $lastDay = Coordinate::stringFromColumnIndex(self::FIRST_DAY_COL + $daysInMonth - 1);

            $fill = fn (string $range, string $rgb) => $sheet->getStyle($range)->getFill()
                ->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB($rgb);

            // Anchos y altos con aire
            foreach (['A' => 6, 'B' => 46, 'C' => 13] as $col => $width) {
                $sheet->getColumnDimension($col)->setWidth($width);
            }
            for ($d = 0; $d < $daysInMonth; $d++) {
                $sheet->getColumnDimension(Coordinate::stringFromColumnIndex(self::FIRST_DAY_COL + $d))->setWidth(5.5);
            }
            $sheet->getRowDimension(1)->setRowHeight(28);
            $sheet->getRowDimension(2)->setRowHeight(18);
            for ($r = $header; $r <= $lastRow; $r++) {
                $sheet->getRowDimension($r)->setRowHeight(21);
            }

            // Título
            $sheet->getStyle('A1')->getFont()->setBold(true)->setSize(16)->getColor()->setRGB('2D6A2D');
            $sheet->getStyle('A2')->getFont()->setItalic(true)->setSize(10)->getColor()->setRGB('777777');

            // Alineación general
            $table = "A{$header}:{$lastDay}{$lastRow}";
            $sheet->getStyle("A1:{$lastDay}{$lastRow}")->getAlignment()->setVertical(Alignment::VERTICAL_CENTER);
            $sheet->getStyle($table)->getAlignment()->setHorizontal(Alignment::HORIZONTAL_CENTER);
            $sheet->getStyle("B{$totalRow}:B{$lastRow}")->getAlignment()
                ->setHorizontal(Alignment::HORIZONTAL_LEFT)->setIndent(1);
            $sheet->getStyle($table)->getBorders()->getAllBorders()
                ->setBorderStyle(Border::BORDER_THIN)->getColor()->setRGB('DDDDDD');

            // Sábados y domingos en gris suave para ubicar las semanas
            for ($d = 1; $d <= $daysInMonth; $d++) {
                if ($lastRow >= $first && $this->isoWeekday($d) >= 6) {
                    $col = Coordinate::stringFromColumnIndex(self::FIRST_DAY_COL + $d - 1);
                    $fill("{$col}{$first}:{$col}{$lastRow}", 'F3F4F6');
                }
            }

            // Encabezado (dos filas: día de la semana y número)
            foreach (['A', 'B', 'C'] as $col) {
                $sheet->mergeCells("{$col}{$header}:{$col}" . ($header + 1));
            }
            $headerRange = "A{$header}:{$lastDay}" . ($header + 1);
            $fill($headerRange, '2D6A2D');
            $sheet->getStyle($headerRange)->getFont()->setBold(true)->getColor()->setRGB('FFFFFF');
            $sheet->getStyle("{$firstDay}{$header}:{$lastDay}{$header}")->getFont()->setSize(9);
            $sheet->getStyle("C{$header}")->getAlignment()->setWrapText(true);

            if ($lastRow >= $first) {
                $sheet->getStyle("{$firstDay}{$first}:{$lastDay}{$lastRow}")->getFont()
                    ->setBold(true)->getColor()->setRGB('2D6A2D');
                $sheet->getStyle("C{$first}:C{$lastRow}")->getFont()->setBold(true);
                $fill("C{$first}:C{$lastRow}", 'E8F4E8');

                // Sin asistencias en el mes: en gris
                for ($r = $first; $r <= $lastRow; $r++) {
                    if ((int) $sheet->getCell("C{$r}")->getValue() === 0) {
                        $sheet->getStyle("A{$r}:C{$r}")->getFont()->getColor()->setRGB('AAAAAA');
                    }
                }

                // Franja de cada área; sus temporales se pueden plegar con el botón [-] de Excel.
                $sheet->setShowSummaryBelow(false);
                $areaRows = array_flip($this->areaRows);
                for ($r = $first; $r <= $lastRow; $r++) {
                    if (! isset($areaRows[$r])) {
                        $sheet->getRowDimension($r)->setOutlineLevel(1);
                        continue;
                    }
                    $range = "A{$r}:{$lastDay}{$r}";
                    $sheet->getRowDimension($r)->setRowHeight(25);
                    $sheet->mergeCells("A{$r}:B{$r}");
                    $fill($range, 'DCEBDC');
                    $sheet->getStyle($range)->getFont()->setBold(true)->getColor()->setRGB('1F4D1F');
                    $sheet->getStyle("A{$r}")->getFont()->setSize(12);
                    $sheet->getStyle("A{$r}")->getAlignment()
                        ->setHorizontal(Alignment::HORIZONTAL_LEFT)->setIndent(1);
                    $sheet->getStyle($range)->getBorders()->getTop()
                        ->setBorderStyle(Border::BORDER_MEDIUM)->getColor()->setRGB('8DB98D');
                }
            }

            // Fila de totales
            $totalRange = "A{$totalRow}:{$lastDay}{$totalRow}";
            $fill($totalRange, 'B9D8B9');
            $sheet->getStyle($totalRange)->getFont()->setBold(true);
            $sheet->getStyle($totalRange)->getBorders()->getBottom()
                ->setBorderStyle(Border::BORDER_MEDIUM)->getColor()->setRGB('2D6A2D');

            // Encabezado y nombres siempre visibles al desplazarse
            $sheet->freezePane("C{$first}");
            $sheet->setShowGridlines(false);

            // Impresión: horizontal, a lo ancho de una página y repitiendo el encabezado
            $sheet->getPageSetup()
                ->setOrientation(PageSetup::ORIENTATION_LANDSCAPE)
                ->setPaperSize(PageSetup::PAPERSIZE_A4)
                ->setFitToWidth(1)
                ->setFitToHeight(0)
                ->setRowsToRepeatAtTopByStartAndEnd($header, $totalRow);
        }];
    }

    private function daysInMonth(): int
    {
        return Carbon::create($this->year, $this->month, 1)->daysInMonth;
    }

    private function isoWeekday(int $day): int
    {
        return Carbon::create($this->year, $this->month, $day)->dayOfWeekIso;
    }
}
