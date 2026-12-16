<?php

namespace App\Exports;

use App\Models\Employee;
use App\Models\WorkPosition;
use App\Services\OperatingCalendar;
use App\Services\WeeklyStaffingValidator;
use Carbon\Carbon;
use Illuminate\Support\Collection;
use Maatwebsite\Excel\Concerns\FromArray;
use Maatwebsite\Excel\Concerns\WithEvents;
use Maatwebsite\Excel\Concerns\WithTitle;
use Maatwebsite\Excel\Events\AfterSheet;
use PhpOffice\PhpSpreadsheet\Cell\Coordinate;
use PhpOffice\PhpSpreadsheet\Cell\DataValidation;
use PhpOffice\PhpSpreadsheet\NamedRange;
use PhpOffice\PhpSpreadsheet\Style\Alignment;
use PhpOffice\PhpSpreadsheet\Style\Border;
use PhpOffice\PhpSpreadsheet\Style\Conditional;
use PhpOffice\PhpSpreadsheet\Style\Fill;
use PhpOffice\PhpSpreadsheet\Worksheet\Worksheet;

/**
 * Plantilla de programación para un período (por defecto un mes; desde la pantalla, Desde + Duración).
 *
 * - Área fija: una fila por empleado y una columna por día con el horario (HH:MM-HH:MM, D, VAC, INC).
 * - Área variable: una fila por puesto y una columna por día; en cada celda se elige de una lista
 *   el empleado que cubre ese puesto ese día. El horario se elige al subir el archivo. Las
 *   vacaciones e incapacidades se registran en Ausencias, no en la plantilla.
 *   La columna A (oculta) guarda el id del puesto para identificar la fila.
 */
class AreaScheduleTemplateExport implements FromArray,WithTitle,WithEvents{
    // Sección de ausencias de las plantillas de áreas variables anteriores: la importación la
    // sigue leyendo si un archivo viejo la trae.
    public const ABSENCES_MARKER   = 'AUSENCIAS (VAC / INC)';
    public const DESCANSOS_MARKER  = 'DESCANSOS';
    public const CONVENTION_PREFIX = 'Convención';
    /** Turnos que se eligen en la plantilla de áreas fijas (en mayúsculas); su horario se escoge al subir el archivo. */
    public const SHIFT_NAMES = ['APERTURA', 'NORMAL', 'CIERRE'];
    /** Recordatorio del controlador de relleno de Excel para repetir un valor en varios días. */
    private const FILL_TIP = 'Para repetir un valor en varios días: selecciónelo y arrastre el cuadrito de la esquina inferior derecha de la celda hacia los otros días.';

    private bool $isVariable;
    private string $employeeListRef = 'EmpleadosLista'; // se sobreescribe con referencia directa al crear la hoja oculta
    /** @var array<int, Carbon> fecha de cada columna de día, en orden */
    private array $dates;
    private Collection $workPositions;
    /** @var array<string, array{id: int, name: string, color: string}> tipo de día (calendario operativo) por fecha */
    private array $dayTypes;
    /** @var array<int, int> day_type_id => personal mínimo de esta área (calendario operativo) */
    private array $minStaffByType;
    /** @var array<int, array<int, int>> day_type_id => { work_position_id => min_staff } */
    private array $minStaffByPosition;
    /** @var array<int, array{start: string, end: string}> temporada alta (abre el parque lunes/martes) */
    private array $highSeasonRanges;

    // Filas fijas de la hoja: 1 título, 2 encabezado de días y luego:
    // - área variable: 3 "Personal requerido" y desde la 4 los puestos;
    // - área fija: desde la 3 los empleados (el personal mínimo no aplica a turnos fijos).
    // La importación salta solas las filas que no traen cédula ni id de puesto en la columna A.

public function __construct(
    private Collection $employees,
    private int $year,
    private int $month,
    private string $areaName,
    private string $schedulingMode = 'fijo',
    private int $areaId = 0,
    // Período a programar (Desde + Duración de la pantalla). Sin él, el mes $year-$month completo.
    ?string $startDate = null,
    ?int $days = null,
    // Título de hoja personalizado (≤31 chars). Si es null se genera automáticamente.
    private ?string $sheetTitle = null,
) {
    $from = $startDate !== null ? Carbon::parse($startDate)->startOfDay() : Carbon::create($this->year, $this->month, 1);
    $count = $startDate !== null && $days !== null ? $days : $from->daysInMonth;
    $this->dates = array_map(fn ($i) => $from->copy()->addDays($i), range(0, max($count, 1) - 1));
    // El contrato pinta cada empleado de verde (fijo) o amarillo (temporal) en la plantilla.
    if ($this->employees instanceof \Illuminate\Database\Eloquent\Collection) {
        $this->employees->loadMissing('contrato:id,name');
    }
    $this->workPositions = $this->areaId
        ? WorkPosition::where('area_id', $this->areaId)->where('active', true)->orderBy('name')->get()
        : collect();
    // Si el área tiene puestos activos se usa la plantilla variable (una fila por puesto),
    // independientemente del scheduling_mode del área (que puede ser 'fijo' con puestos).
    $this->isVariable = $this->schedulingMode === 'variable' || $this->workPositions->isNotEmpty();
    $this->dayTypes = OperatingCalendar::daysInRange($this->dates[0]->toDateString(), end($this->dates)->toDateString());
    $this->minStaffByType = $this->areaId ? OperatingCalendar::minStaffForArea($this->areaId) : [];
    $this->minStaffByPosition = $this->areaId ? OperatingCalendar::minStaffByPositionForArea($this->areaId) : [];
    $this->highSeasonRanges = OperatingCalendar::highSeasonRanges();
}

/** Otras áreas (p. ej. las del coordinador) cuyos horarios también se ofrecen en la lista. */
private array $extraAreaIds = [];

public function withExtraAreas(array $areaIds): static
{
    $this->extraAreaIds = array_map('intval', $areaIds);
    return $this;
}

/**
 * Horarios "HH:MM-HH:MM" de esta área y de las áreas extra, sin repetir, ordenados por hora.
 * Al importar, si el horario elegido no existe en el área se crea allí automáticamente.
 */
private function shiftLabels(): Collection
{
    $areaIds = array_unique(array_merge([$this->areaId], $this->extraAreaIds));
    return \App\Models\calendars::whereIn('area_id', $areaIds)
        ->where('is_custom', false)
        ->orderBy('hora_entrada')->orderBy('hora_salida')
        ->get()
        ->map(fn ($c) => substr($c->hora_entrada, 0, 5) . '-' . substr($c->hora_salida, 0, 5))
        ->unique()
        ->values();
}

/**
 * Escribe la lista de horarios en una columna oculta de la hoja y devuelve su rango absoluto
 * (sin límite de 255 caracteres de las listas escritas en línea). $withAbsences agrega
 * D/VAC/INC (plantilla fija). Null si no hay nada que ofrecer.
 */
private function writeShiftList(Worksheet $sheet, int $col, bool $withAbsences): ?string
{
    $options = $this->shiftLabels();
    if ($withAbsences) {
        $options = $options->concat(['D', 'VAC', 'INC'])->unique()->values();
    }
    if ($options->isEmpty()) {
        return null;
    }
    $letter = Coordinate::stringFromColumnIndex($col);
    foreach ($options as $i => $option) {
        $sheet->setCellValue($letter . ($i + 1), $option);
    }
    $sheet->getColumnDimension($letter)->setVisible(false);

    return "\${$letter}\$1:\${$letter}\$" . $options->count();
}

/** Fila "Personal requerido" (solo áreas variables); null en áreas fijas. */
private function requiredRow(): ?int
{
    return $this->isVariable ? 3 : null;
}

/** Primera fila de puestos (variable) o empleados (fijo). */
private function firstDataRow(): int
{
    return $this->isVariable ? 4 : 3;
}

/** Fila "Personal requerido": mínimo del calendario operativo (vacío si ese día no tiene). */
private function requiredRowValues(): array
{
    $required = ['', 'Personal requerido', '']; // columna C vacía (Horario)
    for ($day = 1; $day <= $this->dayCount(); $day++) {
        $date = $this->dateAt($day);
        $typeId = $this->dayTypes[$date->toDateString()]['id'] ?? null;
        $closed = OperatingCalendar::isParkClosed($date, $this->highSeasonRanges);
        $required[] = !$closed && $typeId !== null && isset($this->minStaffByType[$typeId]) ? $this->minStaffByType[$typeId] : '';
    }
    return $required;
}

// Colores por tipo de contrato (mismos tonos que la pantalla: verde = fijo, ámbar = temporal).
private const CONTRACT_COLORS = [
    'fijo' => ['fill' => 'EAF3D3', 'font' => '5E7A15'],
    'temporal' => ['fill' => 'FEF3C7', 'font' => '92400E'],
];
private const CONTRACT_LEGEND = 'Verde = contrato fijo · Amarillo = contrato temporal.';

/** Pinta una celda (o rango) con el color del contrato del empleado; sin contrato no cambia. */
private function paintByContract(Worksheet $sheet, string $range, Employee $employee): void
{
    $colors = self::CONTRACT_COLORS[WeeklyStaffingValidator::contractType($employee)] ?? null;
    if ($colors === null) {
        return;
    }
    $sheet->getStyle($range)->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB($colors['fill']);
    $sheet->getStyle($range)->getFont()->setBold(true)->getColor()->setRGB($colors['font']);
}

/** "Personal requerido" en negrita, centrado y con fondo gris claro (solo áreas variables). */
private function styleRequiredRow(Worksheet $sheet): void
{
    $row = $this->requiredRow();
    $lastColumn = Coordinate::stringFromColumnIndex(3 + $this->dayCount()); // +3: A=ID, B=Puesto, C=Horario
    $sheet->getStyle("B{$row}:{$lastColumn}{$row}")->getFont()->setBold(true);
    $sheet->getStyle("D{$row}:{$lastColumn}{$row}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_CENTER);
    $sheet->getStyle("B{$row}:{$lastColumn}{$row}")->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB('F9FAFB');
}

// Días de descanso: nombres cortos en español (mismo orden que isoWeekday 1=Lun … 7=Dom).
public const REST_DAY_NAMES = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

/** Texto con el que se muestra (y se elige) un empleado en la plantilla. */
public static function employeeLabel(Employee $employee): string
{
    return sprintf('%s (%s)', $employee->name, $employee->documentos);
}

public function title(): string
{
    if ($this->sheetTitle !== null) {
        return substr($this->sheetTitle, 0, 31);
    }
    return substr(sprintf('Plantilla %s %s', $this->areaName, $this->dates[0]->format('d-m-Y')), 0, 31);
}

private function spansMonths(): bool
{
    return $this->dates[0]->format('Y-m') !== end($this->dates)->format('Y-m');
}

private function dayCount(): int
{
    return count($this->dates);
}

/** Fecha de la columna de día número $day (1 = primera columna de días). */
private function dateAt(int $day): Carbon
{
    return $this->dates[$day - 1]->copy();
}

/**
 * Lee el rango de fechas que la plantilla lleva escrito en su título ("... del 05/10/2026 al
 * 11/10/2026"). null si es una plantilla vieja (mensual, sin rango).
 * @return array{0: Carbon, 1: Carbon}|null
 */
public static function parseRangeFromTitle(string $title): ?array
{
    if (!preg_match('#del (\d{2}/\d{2}/\d{4}) al (\d{2}/\d{2}/\d{4})#', $title, $m)) {
        return null;
    }
    return [Carbon::createFromFormat('d/m/Y', $m[1])->startOfDay(), Carbon::createFromFormat('d/m/Y', $m[2])->startOfDay()];
}

private function dayHeaders(): array
{
    $dayHeaders =[];
    for ($day = 1 ; $day <= $this->dayCount(); $day++){
        $date = $this->dateAt($day);
        $weekdayAbbrev = ucfirst($date->locale('es')->isoFormat('ddd'));
        // Con tipo de día del calendario operativo: "2 (Vie.) · B" (y la celda en su color).
        // Sin el prefijo "Calendario " para que quepa en la columna (mismo criterio que la pantalla).
        $dayType = isset($this->dayTypes[$date->toDateString()])
            ? preg_replace('/^calendario\s+/i', '', $this->dayTypes[$date->toDateString()]['name'])
            : null;
        // Si el período pasa de un mes a otro se muestra también el mes ("31/10", "1/11").
        $dayLabel = $this->spansMonths() ? $date->format('j/n') : $date->format('j');
        $header = sprintf('%s (%s)', $dayLabel, $weekdayAbbrev) . ($dayType !== null ? " · {$dayType}" : '');
        // Parque cerrado (lunes/martes fuera de temporada alta): las áreas variables descansan y
        // las fijas salen temprano — se avisa en el propio encabezado.
        if (OperatingCalendar::isParkClosed($date, $this->highSeasonRanges)) {
            $header .= $this->isVariable
                ? ' · CERRADO'
                : ' · sale ' . OperatingCalendar::closedDayExitTimes()[$date->isoWeekday()];
        }
        $dayHeaders[] = $header;
    }
    return $dayHeaders;
}

/**
 * Pinta los encabezados de día de la fila $row con el color de su tipo de día; en áreas
 * variables los días de parque cerrado van en gris oscuro (el área no trabaja).
 */
private function colorDayHeaders(Worksheet $sheet, int $row): void
{
    for ($day = 1; $day <= $this->dayCount(); $day++) {
        $date = $this->dateAt($day);
        $color = $this->isVariable && OperatingCalendar::isParkClosed($date, $this->highSeasonRanges)
            ? '#4B5563'
            : ($this->dayTypes[$date->toDateString()]['color'] ?? null);
        if ($color === null) {
            continue;
        }
        $cell = Coordinate::stringFromColumnIndex(3 + $day) . $row; // +3: A=ID, B=Puesto, C=Horario
        $sheet->getStyle($cell)->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB(ltrim($color, '#'));
        $sheet->getStyle($cell)->getFont()->getColor()->setRGB('FFFFFF');
    }
}

// La importación lee el rango de este título (parseRangeFromTitle): no cambiar su formato.
private function titleText(): string
{
    return sprintf(
        'PROGRAMACION - %s - del %s al %s',
        $this->areaName,
        $this->dates[0]->format('d/m/Y'),
        end($this->dates)->format('d/m/Y'),
    );
}

private function emptyDays(): array
{
    return array_fill(0, $this->dayCount(), '');
}

public function array():array{
    return $this->isVariable ? $this->variableRows() : $this->fixedRows();
}

private function fixedRows(): array
{
    $rows = [];
    $rows[] = [$this->titleText()];
    $rows[] = array_merge(['Cédula', 'Nombre', 'Días descanso'], $this->dayHeaders());
    foreach ($this->employees as $employee) {
        $rows[] = array_merge([$employee->documentos, $employee->name, ''], $this->emptyDays());
    }
    $rows[] = [''];
    $rows[] = [self::CONVENTION_PREFIX . ' : En cada día elige el horario del turno (ej. 08:00-18:00) o D = Descansa, VAC = Vacaciones, INC = Incapacidad. En "Días descanso" escribe los días de la semana que descansa (ej. Sáb, Dom). ' . self::FILL_TIP . ' ' . self::CONTRACT_LEGEND];

    return $rows;
}

/**
 * Número de filas a generar para un puesto: el máximo mínimo de personal definido
 * en el calendario operativo para algún tipo de día del período, o 1 si no hay mínimo.
 * El coordinador puede agregar más filas a mano en Excel.
 */
private function positionRowCount(int $positionId): int
{
    $max = 1;
    foreach ($this->dates as $date) {
        $typeId = $this->dayTypes[$date->toDateString()]['id'] ?? null;
        if ($typeId === null) {
            continue;
        }
        $min = $this->minStaffByPosition[$typeId][$positionId] ?? null;
        if ($min !== null && $min > $max) {
            $max = $min;
        }
    }
    return $max;
}

private function variableRows(): array
{
    $rows = [];
    $rows[] = ['', $this->titleText()];
    $rows[] = array_merge(['ID', 'Puesto', 'Horario'], $this->dayHeaders());
    $rows[] = $this->requiredRowValues();
    foreach ($this->workPositions as $position) {
        $label = $position->attraction ? "{$position->name} - {$position->attraction}" : $position->name;
        $rowCount = $this->positionRowCount($position->id);
        for ($i = 0; $i < $rowCount; $i++) {
            $rows[] = array_merge([$position->id, $label, ''], $this->emptyDays());
        }
    }
    // Sección de descansos: una fila etiquetada donde cada celda de día = empleado que descansa
    $rows[] = [''];
    $rows[] = array_merge(['', self::DESCANSOS_MARKER, ''], $this->emptyDays());
    $rows[] = [''];
    $rows[] = ['', self::CONVENTION_PREFIX . ' : en columna "Horario" elige el turno del puesto (ej. 08:00-17:00). En cada día elige el empleado que cubre ese puesto. '
        . 'En la fila DESCANSOS elige el empleado que descansa ese día. '
        . '"Personal requerido" sale del calendario operativo. ' . self::FILL_TIP . ' '
        . 'Los días CERRADO deben quedar vacíos. ' . self::CONTRACT_LEGEND];

    return $rows;
}

 public function registerEvents():array{
    return[
        AfterSheet::class=> function (AfterSheet $event){
            $sheet = $event->sheet->getDelegate();
            $this->isVariable ? $this->styleVariable($sheet) : $this->styleFixed($sheet);
        },
    ];
 }

 /**
  * Aplica solo los dropdowns de esta área en la hoja de un grupo, con offset de fila.
  * $startRow es la primera fila del bloque de esta área en la hoja compartida.
  */
 /**
  * Aplica dropdowns de horario y empleados para esta área en la hoja del grupo.
  * $startRow es la primera fila del bloque de esta área en la hoja compartida.
  * $listBaseCol es la columna de inicio donde se escriben las listas auxiliares
  * (cada área necesita su propio rango para no pisar a las otras).
  */
 public function applyAreaStyles(Worksheet $sheet, int $startRow, int $listBaseCol = 1024): void
 {
    $firstDataRow = $startRow + $this->firstDataRow() - 1;

    if ($this->isVariable) {
        $totalPositionRows = $this->workPositions->sum(fn ($p) => $this->positionRowCount($p->id));
        $lastPositionRow = $firstDataRow + $totalPositionRows - 1;

        // Dropdown horario columna C (horarios de todas las áreas del coordinador)
        if ($this->workPositions->isNotEmpty()) {
            $shiftList = $this->writeShiftList($sheet, $listBaseCol + 1, false);
            if ($shiftList !== null) {
                $this->applyListValidation($sheet,
                    "C{$firstDataRow}:C{$lastPositionRow}",
                    $shiftList,
                    'Elige el horario que aplica a este puesto.',
                    'Selecciona un horario de la lista.');
            }
        }

        // Dropdown empleados: escribir lista en columna $listBaseCol de la misma hoja
        $listRef = $this->employees->isNotEmpty() ? $this->writeEmployeeList($sheet, $listBaseCol) : null;
        if ($this->workPositions->isNotEmpty() && $listRef !== null) {

            $validation = new DataValidation();
            $validation->setType(DataValidation::TYPE_LIST);
            $validation->setAllowBlank(true);
            $validation->setShowDropDown(true);
            $validation->setShowInputMessage(true);
            $validation->setPromptTitle('Empleado');
            $validation->setPrompt('Elige el empleado que cubre este puesto.');
            $validation->setShowErrorMessage(false);
            $validation->setFormula1($listRef);

            $dayCount = count($this->dates);
            for ($row = $firstDataRow; $row <= $lastPositionRow; $row++) {
                for ($col = 4; $col <= 3 + $dayCount; $col++) {
                    $address = Coordinate::stringFromColumnIndex($col) . $row;
                    $cellValidation = clone $validation;
                    $cellValidation->setFormula1($listRef);
                    $sheet->getCell($address)->setDataValidation($cellValidation);
                }
            }
        }

        // Fila DESCANSOS del bloque: va después de los puestos y una fila vacía.
        // Cada celda de día = empleado que descansa ese día (misma lista de empleados).
        $descRow = $lastPositionRow + 2;
        if (trim((string) $sheet->getCell("B{$descRow}")->getValue()) === self::DESCANSOS_MARKER) {
            if ($listRef !== null) {
                $restValidation = new DataValidation();
                $restValidation->setType(DataValidation::TYPE_LIST);
                $restValidation->setAllowBlank(true);
                $restValidation->setShowDropDown(true);
                $restValidation->setShowInputMessage(true);
                $restValidation->setPromptTitle('Descanso');
                $restValidation->setPrompt('Elige el empleado que descansa ese día.');
                $restValidation->setShowErrorMessage(false);
                $restValidation->setFormula1($listRef);
                for ($col = 4; $col <= 3 + count($this->dates); $col++) {
                    $sheet->getCell(Coordinate::stringFromColumnIndex($col) . $descRow)->setDataValidation(clone $restValidation);
                }
            }
        }
    } else {
        // Área fija: dropdown horario en celdas de días (columnas D en adelante)
        if ($this->employees->isNotEmpty()) {
            $lastEmpRow = $firstDataRow + $this->employees->count() - 1;
            $shiftOptions = $this->writeShiftList($sheet, $listBaseCol + 1, true);
            $this->applyListValidation(
                $sheet,
                $this->fixedDayRange($firstDataRow, $lastEmpRow),
                $shiftOptions,
                'Elige el horario del turno o D=Descansa, VAC=Vacaciones, INC=Incapacidad.',
                'Selecciona un horario válido, D, VAC o INC.',
            );
        }
    }
 }

 private function styleFixed(Worksheet $sheet): void
 {
    // Plantilla fija: A=Cédula, B=Nombre, C=Días descanso, D...=días del período
    $lastDataRow = $sheet->getHighestRow();
    $lastColumn = Coordinate::stringFromColumnIndex(3 + $this->dayCount());
    $sheet->mergeCells("A1:{$lastColumn}1");
    $sheet->getStyle('A1')->getFont()->setBold(true)->setSize(14);
    $sheet->getRowDimension(1)->setRowHeight(30);
    $sheet->getStyle("A2:{$lastColumn}2")->getFont()->setBold(true)->setSize(11);
    $this->colorFixedDayHeaders($sheet, 2);
    foreach ($this->employees->values() as $index => $employee) {
        $row = $this->firstDataRow() + $index;
        $this->paintByContract($sheet, "A{$row}:B{$row}", $employee);
    }
    $sheet->freezePane('A' . $this->firstDataRow());

    // A=Cédula(16), B=Nombre(20), C=Días descanso(14), D...=días(13)
    $sheet->getColumnDimension('A')->setWidth(16);
    $sheet->getColumnDimension('B')->setWidth(20);
    $sheet->getColumnDimension('C')->setWidth(14);
    for ($col = 4; $col <= 3 + $this->dayCount(); $col++) {
        $sheet->getColumnDimension(Coordinate::stringFromColumnIndex($col))->setWidth(13);
    }

    // Encabezados de día (D en adelante) en dos líneas y centrados
    $sheet->getStyle("D2:{$lastColumn}2")->getAlignment()->setWrapText(true)
        ->setHorizontal(Alignment::HORIZONTAL_CENTER)->setVertical(Alignment::VERTICAL_CENTER);
    // Encabezado "Días descanso" también centrado
    $sheet->getStyle('C2')->getAlignment()->setHorizontal(Alignment::HORIZONTAL_CENTER)->setVertical(Alignment::VERTICAL_CENTER);
    $sheet->getRowDimension(2)->setRowHeight(32);
    $sheet->getStyle("A1:{$lastColumn}{$lastDataRow}")->getBorders()->getAllBorders()
        ->setBorderStyle(Border::BORDER_THIN)->getColor()->setRGB('D1D5DB');

    $sheet->getStyle('A' . $this->firstDataRow() . ":{$lastColumn}{$lastDataRow}")->getAlignment()->setWrapText(true);
    $sheet->mergeCells("A{$lastDataRow}:{$lastColumn}{$lastDataRow}");
    $this->wrapConventionRow($sheet, $lastDataRow, 'A', 16 + 20 + 14 + 13 * $this->dayCount());

    // Lista desplegable para columna C (Días descanso): combinaciones de días
    if ($this->employees->isNotEmpty()) {
        $restFormula = '"' . implode(',', self::REST_DAY_NAMES) . ',Lun;Sáb,Sáb;Dom,Lun;Dom"';
        $firstEmpRow = $this->firstDataRow();
        $lastEmpRow  = $firstEmpRow + $this->employees->count() - 1;
        $this->applyListValidation($sheet, "C{$firstEmpRow}:C{$lastEmpRow}", $restFormula,
            'Días de descanso (ej. Sáb, Dom). Puedes escribir libremente separando con coma.',
            'Use los nombres cortos: Lun, Mar, Mié, Jue, Vie, Sáb, Dom, separados por coma.');
    }

    // Lista desplegable para celdas de días (D en adelante): horarios reales + D/VAC/INC
    if ($this->employees->isNotEmpty()) {
        $shiftOptions = $this->writeShiftList($sheet, 1027, true);
        $firstEmpRow  = $this->firstDataRow();
        $lastEmpRow   = $firstEmpRow + $this->employees->count() - 1;
        $this->applyListValidation(
            $sheet,
            $this->fixedDayRange($firstEmpRow, $lastEmpRow),
            $shiftOptions,
            'Elige el horario del turno o D=Descansa, VAC=Vacaciones, INC=Incapacidad.',
            'Selecciona un horario válido, D, VAC o INC.',
        );
    }
 }


 /** Encabezados de día coloreados para la plantilla fija (columnas desde D=4). */
 private function colorFixedDayHeaders(Worksheet $sheet, int $row): void
 {
    for ($day = 1; $day <= $this->dayCount(); $day++) {
        $date  = $this->dateAt($day);
        $color = $this->dayTypes[$date->toDateString()]['color'] ?? null;
        if ($color === null) continue;
        $cell = Coordinate::stringFromColumnIndex(3 + $day) . $row;
        $sheet->getStyle($cell)->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB(ltrim($color, '#'));
        $sheet->getStyle($cell)->getFont()->getColor()->setRGB('FFFFFF');
    }
 }

 /** Rango de celdas de días para la plantilla fija (D en adelante). */
 private function fixedDayRange(int $firstRow, int $lastRow): string
 {
    $lastColumn = Coordinate::stringFromColumnIndex(3 + $this->dayCount());
    return "D{$firstRow}:{$lastColumn}{$lastRow}";
 }

 private function styleVariable(Worksheet $sheet): void
 {
    // Variable: A=ID(oculto), B=Puesto, C=Horario, D...=días
    $dayCount = $this->dayCount();
    $lastColumn = Coordinate::stringFromColumnIndex(3 + $dayCount);
    $lastDataRow = $sheet->getHighestRow();

    $positionsHeaderRow = 2;
    $firstPositionRow = $this->firstDataRow();
    $totalPositionRows = $this->workPositions->sum(fn ($p) => $this->positionRowCount($p->id));
    $lastPositionRow = $firstPositionRow + $totalPositionRows - 1;

    $sheet->getColumnDimension('A')->setVisible(false);
    $longestPosition = $this->workPositions
        ->map(fn ($p) => mb_strlen($p->attraction ? "{$p->name} - {$p->attraction}" : $p->name))
        ->max() ?? 0;
    $longestEmployee = $this->employees->map(fn ($e) => mb_strlen(self::employeeLabel($e)))->max() ?? 0;
    $sheet->getColumnDimension('B')->setWidth(max(28, $longestPosition) + 4);
    $sheet->getColumnDimension('C')->setWidth(12); // Horario
    for ($col = 4; $col <= 3 + $dayCount; $col++) {
        $sheet->getColumnDimension(Coordinate::stringFromColumnIndex($col))->setWidth(38);
    }

    $sheet->mergeCells("B1:{$lastColumn}1");
    $sheet->getStyle('B1')->getFont()->setBold(true)->setSize(14);
    $sheet->getRowDimension(1)->setRowHeight(30);
    $sheet->freezePane('A' . $this->firstDataRow());
    $this->styleRequiredRow($sheet);

    $sheet->getStyle("A{$positionsHeaderRow}:{$lastColumn}{$positionsHeaderRow}")->getFont()->setBold(true);
    $sheet->getStyle("A{$positionsHeaderRow}:{$lastColumn}{$positionsHeaderRow}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_CENTER);
    $sheet->getStyle("A{$positionsHeaderRow}:{$lastColumn}{$positionsHeaderRow}")->getFill()
        ->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB('E5E7EB');
    $this->colorDayHeaders($sheet, $positionsHeaderRow);

    $sheet->getStyle("A1:{$lastColumn}{$lastDataRow}")->getBorders()->getAllBorders()
        ->setBorderStyle(Border::BORDER_THIN)->getColor()->setRGB('D1D5DB');
    $sheet->mergeCells("B{$lastDataRow}:{$lastColumn}{$lastDataRow}");
    $this->wrapConventionRow($sheet, $lastDataRow, 'B',
        max(28, $longestPosition) + 4 + 14 + max(18, $longestEmployee + 4) * $dayCount);

    // Lista desplegable columna C (Horario): horarios de todas las áreas del coordinador
    if ($this->workPositions->isNotEmpty()) {
        $shiftList = $this->writeShiftList($sheet, 1027, false);
        if ($shiftList !== null) {
            $this->applyListValidation($sheet,
                "C{$firstPositionRow}:C{$lastPositionRow}",
                $shiftList,
                'Elige el horario que aplica a este puesto.',
                'Selecciona un horario de la lista.');
        }
    }

    // Empleados en celdas de días (D en adelante); también crea la hoja oculta EmpleadosArea
    // y el rango nombrado EmpleadosLista que styleDescansos reutiliza.
    if ($this->workPositions->isNotEmpty() && $this->employees->isNotEmpty()) {
        $this->addEmployeeDropdowns($sheet, $firstPositionRow, $lastPositionRow);
    }

    // Fila DESCANSOS: se llama después de addEmployeeDropdowns para reutilizar EmpleadosLista.
    $this->styleDescansos($sheet, $lastColumn);
 }

 private function styleDescansos(Worksheet $sheet, string $lastColumn): void
 {
    // Buscar la fila donde B = DESCANSOS_MARKER
    $descRow = null;
    for ($r = 1; $r <= $sheet->getHighestRow(); $r++) {
        if (trim((string) $sheet->getCell("B{$r}")->getValue()) === self::DESCANSOS_MARKER) {
            $descRow = $r;
            break;
        }
    }
    if ($descRow === null) return;

    // Estilo de la etiqueta "DESCANSOS" en columna B
    $sheet->getStyle("B{$descRow}")->getFont()->setBold(true)->getColor()->setRGB('FFFFFF');
    $sheet->getStyle("B{$descRow}")->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB('1E3A5F');

    // Fondo azul claro en las celdas de día (D en adelante) para distinguir la fila
    $dayRange = "D{$descRow}:{$lastColumn}{$descRow}";
    $sheet->getStyle($dayRange)->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB('DBEAFE');
    $sheet->getStyle($dayRange)->getAlignment()->setHorizontal(Alignment::HORIZONTAL_CENTER);
    $sheet->getRowDimension($descRow)->setRowHeight(20);

    if ($this->employees->isEmpty()) return;

    // EmpleadosLista ya fue creado por addEmployeeDropdowns en la misma hoja
    $spreadsheet = $sheet->getParent();

    // Dropdown de empleados en cada celda de día (D en adelante)
    $validation = new DataValidation();
    $validation->setType(DataValidation::TYPE_LIST);
    $validation->setAllowBlank(true);
    $validation->setShowDropDown(true);
    $validation->setShowInputMessage(true);
    $validation->setShowErrorMessage(false);
    $validation->setPrompt('Elige el empleado que descansa ese día.');
    $validation->setFormula1($this->employeeListRef);

    for ($col = 4; $col <= 3 + $this->dayCount(); $col++) {
        $address = Coordinate::stringFromColumnIndex($col) . $descRow;
        $cellValidation = clone $validation;
        $cellValidation->setFormula1($this->employeeListRef);
        $sheet->getCell($address)->setDataValidation($cellValidation);
    }
 }

 /**
  * La fila de convención va combinada a lo ancho de la hoja: se ajusta en varias líneas y se le
  * da el alto a mano (Excel no autoajusta filas combinadas). $width = ancho total en caracteres.
  */
 private function wrapConventionRow(Worksheet $sheet, int $row, string $fromColumn, float $width): void
 {
    $text = (string) $sheet->getCell("{$fromColumn}{$row}")->getValue();
    $lines = max(1, (int) ceil(mb_strlen($text) * 1.1 / max($width, 1)));
    $sheet->getStyle("{$fromColumn}{$row}")->getAlignment()->setWrapText(true)->setVertical(Alignment::VERTICAL_TOP);
    $sheet->getRowDimension($row)->setRowHeight(15 * $lines + 4);
 }

 /** Rango de celdas de días para plantilla variable (D en adelante, col 4). */
 private function dayRange(int $firstRow, int $lastRow): string
 {
    $lastColumn = Coordinate::stringFromColumnIndex(3 + $this->dayCount());
    return "D{$firstRow}:{$lastColumn}{$lastRow}";
 }

 /**
  * Escribe la lista de empleados (ordenada por nombre) en una columna oculta y devuelve su
  * rango absoluto, para usarlo como origen de la lista desplegable.
  */
 private function writeEmployeeList(Worksheet $sheet, int $col): string
 {
    $letter = Coordinate::stringFromColumnIndex($col);
    $labels = $this->employees->map(fn ($e) => self::employeeLabel($e))
        ->sortBy(fn ($label) => mb_strtolower($label))
        ->values();
    foreach ($labels as $index => $label) {
        $sheet->setCellValue($letter . ($index + 1), $label);
    }
    $sheet->getColumnDimension($letter)->setVisible(false);
    $count = max(1, $labels->count());

    return "\${$letter}\$1:\${$letter}\${$count}";
 }

 private function applyListValidation(Worksheet $sheet, string $range, string $formula, string $prompt, string $error): void
 {
    $validation = new DataValidation();
    $validation->setType(DataValidation::TYPE_LIST);
    $validation->setErrorStyle(DataValidation::STYLE_STOP);
    $validation->setAllowBlank(true);
    $validation->setShowDropDown(true);
    $validation->setShowInputMessage(true);
    $validation->setShowErrorMessage(true);
    $validation->setErrorTitle('Valor inválido');
    $validation->setError($error);
    $validation->setPrompt($prompt);
    $validation->setFormula1($formula);

    foreach ($sheet->rangeToArray($range, null, false, false, true) as $row => $columns) {
        foreach (array_keys($columns) as $column) {
            $sheet->getCell("{$column}{$row}")->setDataValidation(clone $validation);
        }
    }
 }

 private function addEmployeeDropdowns(Worksheet $sheet, int $firstPositionRow, int $lastPositionRow): void
 {
    // La lista de empleados se escribe en la misma hoja principal, en una columna muy alejada
    // (columna AMJ = col 1024) que queda fuera del rango visible. Usar una hoja oculta separada
    // provoca que Excel no muestre el dropdown cuando el archivo viene de fuente externa.
    $listCol = 1024; // columna AMJ, fuera del rango de datos
    $listColLetter = Coordinate::stringFromColumnIndex($listCol);

    $this->employeeListRef = $this->writeEmployeeList($sheet, $listCol);

    $count = $this->employees->count();
    $spreadsheet = $sheet->getParent();
    $spreadsheet->addNamedRange(new NamedRange('EmpleadosLista', $sheet, "\${$listColLetter}\$1:\${$listColLetter}\${$count}"));

    // Listas de fijos y temporales en columnas ocultas de la misma hoja (1025=AMK, 1026=AML)
    $conditionals = [];
    foreach (['fijo' => [1025, 'FijosLista'], 'temporal' => [1026, 'TemporalesLista']] as $type => [$colIdx, $rangeName]) {
        $colLetter = Coordinate::stringFromColumnIndex($colIdx);
        $typeLabels = $this->employees
            ->filter(fn ($e) => WeeklyStaffingValidator::contractType($e) === $type)
            ->map(fn ($e) => self::employeeLabel($e))
            ->values();
        if ($typeLabels->isEmpty()) {
            continue;
        }
        foreach ($typeLabels as $index => $label) {
            $sheet->setCellValue($colLetter . ($index + 1), $label);
        }
        $sheet->getColumnDimension($colLetter)->setVisible(false);
        $spreadsheet->addNamedRange(new NamedRange($rangeName, $sheet, "\${$colLetter}\$1:\${$colLetter}\$" . $typeLabels->count()));

        $conditional = new Conditional();
        $conditional->setConditionType(Conditional::CONDITION_EXPRESSION)
            ->addCondition("COUNTIF({$rangeName},C{$firstPositionRow})>0");
        $conditional->getStyle()->getFill()->setFillType(Fill::FILL_SOLID)->getEndColor()->setRGB(self::CONTRACT_COLORS[$type]['fill']);
        $conditional->getStyle()->getFont()->setBold(true)->getColor()->setRGB(self::CONTRACT_COLORS[$type]['font']);
        $conditionals[] = $conditional;
    }
    if (!empty($conditionals)) {
        $sheet->getStyle($this->dayRange($firstPositionRow, $lastPositionRow))->setConditionalStyles($conditionals);
    }

    // Dropdown de empleados en cada celda de día (D en adelante)
    $validation = new DataValidation();
    $validation->setType(DataValidation::TYPE_LIST);
    $validation->setAllowBlank(true);
    $validation->setShowDropDown(true);
    $validation->setShowInputMessage(true);
    $validation->setPromptTitle('Empleado');
    $validation->setPrompt('Elige el empleado que cubre este puesto.');
    $validation->setShowErrorMessage(false);
    $validation->setFormula1($this->employeeListRef);

    for ($row = $firstPositionRow; $row <= $lastPositionRow; $row++) {
        for ($col = 4; $col <= 3 + $this->dayCount(); $col++) {
            $address = Coordinate::stringFromColumnIndex($col) . $row;
            $cellValidation = clone $validation;
            $cellValidation->setFormula1($this->employeeListRef);
            $sheet->getCell($address)->setDataValidation($cellValidation);
        }
    }
 }


}
