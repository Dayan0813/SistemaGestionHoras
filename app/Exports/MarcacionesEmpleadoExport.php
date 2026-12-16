<?php

namespace App\Exports;

use Illuminate\Support\Collection;
use Maatwebsite\Excel\Concerns\FromCollection;
use Maatwebsite\Excel\Concerns\WithColumnWidths;
use Maatwebsite\Excel\Concerns\WithEvents;
use Maatwebsite\Excel\Concerns\WithTitle;
use Maatwebsite\Excel\Events\AfterSheet;
use PhpOffice\PhpSpreadsheet\Style\Alignment;
use PhpOffice\PhpSpreadsheet\Style\Border;
use PhpOffice\PhpSpreadsheet\Style\Fill;
use PhpOffice\PhpSpreadsheet\Worksheet\Worksheet;

/**
 * Reporte de marcaciones de un empleado, con el lector donde registró.
 *
 * El contenido va centrado en la hoja (columnas B–G) y con una cabecera de
 * reporte, para que sirva tal cual al imprimirlo o enviarlo.
 */
class MarcacionesEmpleadoExport implements FromCollection, WithEvents, WithColumnWidths, WithTitle
{
    /** Columnas reales de datos: se deja la A libre como margen. */
    private const PRIMERA = 'B';
    private const ULTIMA = 'H';

    /** Filas que ocupa la cabecera antes de la tabla. */
    private const FILA_ENCABEZADOS = 6;

    private const VINO = 'A81C24';     // color corporativo
    private const VERDE = '95C020';
    private const GRIS = 'F4F4F5';

    public function __construct(
        private Collection $marcaciones,
        /** Empleados indexados por uid, para resolver cada fila. */
        private Collection $empleados,
        private string $subtitulo,
    ) {}

    public function title(): string
    {
        return 'Marcaciones';
    }

    /**
     * La hoja se arma entera en el evento, así que aquí no se vuelca nada:
     * de lo contrario el escritor pisaría la cabecera.
     */
    public function collection(): Collection
    {
        return collect();
    }

    public function columnWidths(): array
    {
        return [
            'A' => 3,   // margen izquierdo
            'B' => 16,  // cédula
            'C' => 32,  // empleado
            'D' => 24,  // área
            'E' => 14,  // fecha
            'F' => 18,  // hora
            'G' => 20,  // lector
            'H' => 18,  // ip
            'I' => 3,   // margen derecho
        ];
    }

    public function registerEvents(): array
    {
        return [
            AfterSheet::class => function (AfterSheet $event) {
                $hoja = $event->sheet->getDelegate();

                $this->pintarCabecera($hoja);
                $this->pintarTabla($hoja);
                $this->ajustarImpresion($hoja);
            },
        ];
    }

    /** Título del reporte y ficha del empleado. */
    private function pintarCabecera(Worksheet $hoja): void
    {
        $p = self::PRIMERA;
        $u = self::ULTIMA;

        $hoja->mergeCells("{$p}2:{$u}2");
        $hoja->setCellValue("{$p}2", 'REPORTE DE MARCACIONES');
        $hoja->getStyle("{$p}2")->applyFromArray([
            'font' => ['bold' => true, 'size' => 16, 'color' => ['rgb' => 'FFFFFF']],
            'fill' => ['fillType' => Fill::FILL_SOLID, 'startColor' => ['rgb' => self::VINO]],
            'alignment' => ['horizontal' => Alignment::HORIZONTAL_CENTER, 'vertical' => Alignment::VERTICAL_CENTER],
        ]);
        $hoja->getRowDimension(2)->setRowHeight(30);

        $hoja->mergeCells("{$p}3:{$u}3");
        $hoja->setCellValue("{$p}3", $this->subtitulo);
        $hoja->getStyle("{$p}3")->applyFromArray([
            'font' => ['bold' => true, 'size' => 12, 'color' => ['rgb' => '333333']],
            'alignment' => ['horizontal' => Alignment::HORIZONTAL_CENTER],
        ]);
        $hoja->getRowDimension(3)->setRowHeight(20);

        $hoja->mergeCells("{$p}4:{$u}4");
        $hoja->setCellValue(
            "{$p}4",
            'Total: ' . $this->marcaciones->count() . ' marcación(es)  ·  '
            . 'Generado el ' . now()->format('d/m/Y H:i')
        );
        $hoja->getStyle("{$p}4")->applyFromArray([
            'font' => ['size' => 10, 'italic' => true, 'color' => ['rgb' => '777777']],
            'alignment' => ['horizontal' => Alignment::HORIZONTAL_CENTER],
        ]);
    }

    /** Encabezados y filas de datos. */
    private function pintarTabla(Worksheet $hoja): void
    {
        $p = self::PRIMERA;
        $u = self::ULTIMA;
        $f = self::FILA_ENCABEZADOS;

        $columnas = ['CÉDULA', 'EMPLEADO', 'ÁREA', 'FECHA', 'HORA MARCACIÓN', 'LECTOR', 'IP LECTOR'];

        foreach ($columnas as $i => $titulo) {
            $hoja->setCellValue(chr(ord($p) + $i) . $f, $titulo);
        }

        $hoja->getStyle("{$p}{$f}:{$u}{$f}")->applyFromArray([
            'font' => ['bold' => true, 'size' => 11, 'color' => ['rgb' => 'FFFFFF']],
            'fill' => ['fillType' => Fill::FILL_SOLID, 'startColor' => ['rgb' => self::VERDE]],
            'alignment' => ['horizontal' => Alignment::HORIZONTAL_CENTER, 'vertical' => Alignment::VERTICAL_CENTER],
        ]);
        $hoja->getRowDimension($f)->setRowHeight(22);

        $fila = $f + 1;

        foreach ($this->marcaciones as $m) {
            $e = $this->empleados->get($m->empleado_uid);

            $valores = [
                $e?->documentos ?? '',
                $e ? trim("{$e->nombres} {$e->apellidos}") : '',
                $e?->area?->nombre ?? 'Sin área',
                substr((string) $m->fecha, 0, 10),
                // Hora real del huellero, no la de descarga.
                substr((string) $m->hora, 0, 8),
                $m->device?->name ?? 'Desconocido',
                $m->device?->ip ?? '',
            ];

            foreach ($valores as $i => $valor) {
                $celda = chr(ord($p) + $i) . $fila;
                // Como texto: así una cédula larga no se vuelve notación
                // científica ni se pierden los ceros a la izquierda.
                $hoja->setCellValueExplicit($celda, (string) $valor, \PhpOffice\PhpSpreadsheet\Cell\DataType::TYPE_STRING);
            }

            // Filas alternas, para leer mejor listados largos.
            if ($fila % 2 === 0) {
                $hoja->getStyle("{$p}{$fila}:{$u}{$fila}")->applyFromArray([
                    'fill' => ['fillType' => Fill::FILL_SOLID, 'startColor' => ['rgb' => self::GRIS]],
                ]);
            }

            $fila++;
        }

        $ultima = $fila - 1;

        if ($ultima >= $f + 1) {
            $hoja->getStyle("{$p}" . ($f + 1) . ":{$u}{$ultima}")->applyFromArray([
                'alignment' => ['horizontal' => Alignment::HORIZONTAL_CENTER],
                'font' => ['size' => 10],
            ]);

            // El nombre se lee mejor alineado a la izquierda.
            $hoja->getStyle('C' . ($f + 1) . ":D{$ultima}")
                ->getAlignment()->setHorizontal(Alignment::HORIZONTAL_LEFT);
        }

        $hoja->getStyle("{$p}{$f}:{$u}" . max($ultima, $f))->applyFromArray([
            'borders' => [
                'allBorders' => ['borderStyle' => Border::BORDER_THIN, 'color' => ['rgb' => 'D4D4D8']],
            ],
        ]);

        // Encabezados fijos al desplazarse.
        $hoja->freezePane("{$p}" . ($f + 1));
    }

    private function ajustarImpresion(Worksheet $hoja): void
    {
        $hoja->getPageSetup()->setOrientation(\PhpOffice\PhpSpreadsheet\Worksheet\PageSetup::ORIENTATION_LANDSCAPE);
        $hoja->getPageSetup()->setFitToWidth(1);
        $hoja->getPageSetup()->setFitToHeight(0);

        // Centrado horizontal también en papel.
        $hoja->getPageMargins()->setTop(0.5)->setBottom(0.5);
        $hoja->setPrintGridlines(false);
        // Oculta la cuadrícula en pantalla, para que destaque la tabla.
        $hoja->setShowGridlines(false);
    }
}
