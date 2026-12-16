<?php

namespace App\Console\Commands;

use App\Models\Employee;
use App\Models\MarkingLog;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Reasigna las marcaciones que quedaron atribuidas al empleado equivocado.
 *
 * Qué pasó
 * --------
 * Mientras existió la columna `userid`, la sincronización buscaba al empleado
 * por ese campo. Como `userid` estaba desincronizado respecto del `uid` real, la
 * marcación se guardaba bajo otra persona: Jaime marcaba con su número 41 y la
 * hora se le acreditaba a German.
 *
 * Cómo se sabe el dueño correcto
 * ------------------------------
 * Cada fila de `marking_logs` conserva en `raw` la respuesta cruda del aparato,
 * que incluye el campo `id`: el número que la persona marcó físicamente. Ese
 * número es el `uid` del empleado. No es una inferencia: es el dato original del
 * dispositivo, guardado en el momento de la marcación.
 *
 *   raw.id  ->  employees.uid  ->  dueño real
 *
 * Qué hace
 * --------
 * Para cada marcación donde `empleado_uid` no coincide con `raw.id`, y existe un
 * empleado con ese `uid`, corrige `empleado_uid`.
 *
 * Qué NO hace
 * -----------
 * - No toca marcaciones cuyo `raw.id` no corresponda a ningún empleado: sin
 *   dueño conocido, moverlas sería adivinar.
 * - No toca fecha, hora, timestamp ni `raw`: sólo a quién pertenece la marca.
 * - No borra nada. Si la reasignación chocara con una marca ya existente del
 *   destino (mismo uid y timestamp), se informa y se deja intacta.
 */
class ReassignMarkings extends Command
{
    protected $signature = 'marcaciones:reasignar
        {--apply : Aplica los cambios. Sin esta opción sólo simula}
        {--no-backup : Omite el respaldo de la tabla (no recomendado)}';

    protected $description = 'Reasigna marcaciones mal atribuidas usando el id original que guarda raw';

    public function handle(): int
    {
        $aplicar = (bool) $this->option('apply');

        $this->info($aplicar
            ? '*** MODO APLICAR: se escribirán cambios en la base ***'
            : '--- MODO SIMULACIÓN: no se escribe nada (use --apply para aplicar) ---');
        $this->newLine();

        // ------------------------------------------------------------------
        // 1. Clasificar cada marcación contra el id original del aparato
        // ------------------------------------------------------------------
        $uidsValidos = Employee::pluck('uid')
            ->map(fn($v) => trim((string) $v))
            ->flip();

        $cambios    = [];   // marking_logs.id => uid correcto
        $yaCorrecta = 0;
        $sinRaw     = 0;
        $sinDueno   = [];   // raw.id que no es de ningún empleado
        $choques    = [];   // el destino ya tiene una marca en ese timestamp
        $resumen    = [];   // "de -> a" => cantidad

        // Marcas existentes por (uid, timestamp), para detectar choques con el
        // índice único de la tabla.
        $ocupado = [];
        foreach (DB::table('marking_logs')->select('empleado_uid', 'timestamp')->get() as $m) {
            $ocupado[trim((string) $m->empleado_uid) . '|' . $m->timestamp] = true;
        }

        foreach (DB::table('marking_logs')->get() as $m) {
            $idReloj = $this->idDelReloj($m->raw);

            if ($idReloj === null) {
                $sinRaw++;
                continue;
            }

            $actual = trim((string) $m->empleado_uid);

            if ($idReloj === $actual) {
                $yaCorrecta++;
                continue;
            }

            if (!isset($uidsValidos[$idReloj])) {
                $sinDueno[$idReloj] = ($sinDueno[$idReloj] ?? 0) + 1;
                continue;
            }

            // ¿El destino ya tiene una marca con ese mismo timestamp?
            if (isset($ocupado[$idReloj . '|' . $m->timestamp])) {
                $choques[] = ['id' => $m->id, 'de' => $actual, 'a' => $idReloj, 'ts' => $m->timestamp];
                continue;
            }

            $cambios[$m->id] = $idReloj;
            $resumen[$actual . ' → ' . $idReloj] = ($resumen[$actual . ' → ' . $idReloj] ?? 0) + 1;
        }

        // ------------------------------------------------------------------
        // 2. Informe
        // ------------------------------------------------------------------
        $this->table(['Caso', 'Marcaciones'], [
            ['Ya correctas',                       $yaCorrecta],
            ['Se reasignan',                       count($cambios)],
            ['Choque de timestamp (sin tocar)',    count($choques)],
            ['id del reloj sin empleado',          array_sum($sinDueno)],
            ['Sin raw utilizable',                 $sinRaw],
        ]);

        if ($resumen) {
            arsort($resumen);
            $this->newLine();
            $this->line('Reasignaciones por empleado:');

            $filas = [];
            foreach ($resumen as $par => $n) {
                [$de, $a] = explode(' → ', $par);
                $eDe = Employee::where('uid', $de)->first();
                $eA  = Employee::where('uid', $a)->first();

                $filas[] = [
                    $n,
                    $de . ' ' . mb_substr(trim(($eDe->nombres ?? '') . ' ' . ($eDe->apellidos ?? '')), 0, 24),
                    $a . ' ' . mb_substr(trim(($eA->nombres ?? '') . ' ' . ($eA->apellidos ?? '')), 0, 24),
                ];
            }

            $this->table(['Marcas', 'Quitar de', 'Pasar a'], $filas);
        }

        if ($sinDueno) {
            $this->newLine();
            $this->warn('Identificadores del reloj sin empleado en nómina (no se tocan):');
            foreach ($sinDueno as $id => $n) {
                $this->line("  id={$id}: {$n} marcaciones");
            }
        }

        if ($choques) {
            $this->newLine();
            $this->warn(count($choques) . ' marcaciones no se mueven: el destino ya tiene una marca en ese instante.');
            foreach (array_slice($choques, 0, 10) as $c) {
                $this->line("  log #{$c['id']}  {$c['de']} → {$c['a']}  {$c['ts']}");
            }
        }

        if (empty($cambios)) {
            $this->newLine();
            $this->info('No hay nada que reasignar.');
            return self::SUCCESS;
        }

        if (!$aplicar) {
            $this->newLine();
            $this->info('Simulación: se reasignarían ' . count($cambios) . ' marcaciones.');
            $this->line('Para aplicar: php artisan marcaciones:reasignar --apply');
            return self::SUCCESS;
        }

        // ------------------------------------------------------------------
        // 3. Respaldo
        // ------------------------------------------------------------------
        if (!$this->option('no-backup')) {
            $tabla = 'marking_logs_backup_' . now()->format('Ymd_His');

            Schema::create($tabla, function ($t) {
                $t->unsignedBigInteger('marking_log_id')->primary();
                $t->string('empleado_uid')->nullable();
                $t->timestamp('timestamp')->nullable();
            });

            DB::table($tabla)->insertUsing(
                ['marking_log_id', 'empleado_uid', 'timestamp'],
                DB::table('marking_logs')->select('id', 'empleado_uid', 'timestamp')
            );

            $this->newLine();
            $this->info("Respaldo creado: {$tabla} (" . DB::table($tabla)->count() . ' filas)');
            $this->line("Restaurar con:  UPDATE marking_logs m JOIN {$tabla} b ON b.marking_log_id = m.id "
                . 'SET m.empleado_uid = b.empleado_uid;');
        } else {
            $this->warn('Respaldo omitido (--no-backup).');
        }

        // ------------------------------------------------------------------
        // 4. Aplicar
        // ------------------------------------------------------------------
        if (!$this->confirm('¿Reasignar ' . count($cambios) . ' marcaciones?', false)) {
            $this->line('Cancelado. No se escribió nada.');
            return self::SUCCESS;
        }

        $escritos = 0;

        DB::transaction(function () use ($cambios, &$escritos) {
            // Agrupar por destino: un UPDATE por grupo en vez de uno por fila.
            $porDestino = [];
            foreach ($cambios as $logId => $uid) {
                $porDestino[$uid][] = $logId;
            }

            foreach ($porDestino as $uid => $ids) {
                foreach (array_chunk($ids, 500) as $chunk) {
                    DB::table('marking_logs')->whereIn('id', $chunk)
                        ->update(['empleado_uid' => $uid]);
                    $escritos += count($chunk);
                }
            }
        });

        $this->newLine();
        $this->info("Listo: {$escritos} marcaciones reasignadas.");
        $this->line('Las consolidaciones de horas ya calculadas no se recalculan solas: '
            . 'vuelva a generarlas para los periodos afectados.');

        return self::SUCCESS;
    }

    /**
     * Extrae el `id` que mandó el aparato. El campo `raw` quedó guardado con
     * doble codificación JSON (una cadena JSON dentro de otra), así que se
     * decodifica hasta llegar al array.
     */
    private function idDelReloj(?string $raw): ?string
    {
        if ($raw === null || $raw === '') return null;

        $datos = json_decode($raw, true);

        if (is_string($datos)) {
            $datos = json_decode($datos, true);
        }

        if (!is_array($datos) || !isset($datos['id'])) return null;

        $id = trim((string) $datos['id']);

        return $id === '' ? null : $id;
    }
}
