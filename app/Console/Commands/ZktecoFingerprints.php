<?php

namespace App\Console\Commands;

use App\Models\Device;
use App\Models\Employee;
use App\Services\DeviceHardwareService;
use App\Services\FingerprintPropagationService;
use Illuminate\Console\Command;

class ZktecoFingerprints extends Command
{
    protected $signature = 'zkteco:fingerprints
                            {accion : info|propagar|propagar-todos|respaldar|restaurar}
                            {--employee= : ID del empleado (si se omite, aplica a todos)}
                            {--origen= : ID del dispositivo de origen (opcional)}
                            {--destino= : ID del dispositivo destino (obligatorio para restaurar)}
                            {--reprocesar : En propagar-todos, incluye también a los que ya tienen respaldo}';

    protected $description = 'Diagnostica huelleros (info), copia huellas entre ellos (propagar), las respalda en BD (respaldar) o las restaura en un dispositivo (restaurar)';

    public function handle(FingerprintPropagationService $service): int
    {
        return match ($this->argument('accion')) {
            'info' => $this->info_(app(DeviceHardwareService::class)),
            'propagar' => $this->propagar($service),
            'propagar-todos' => $this->propagarTodos($service),
            'respaldar' => $this->respaldar($service),
            'restaurar' => $this->restaurar($service),
            default => $this->fail_('Acción no válida. Use: info | propagar | propagar-todos | respaldar | restaurar'),
        };
    }

    /**
     * Muestra firmware, algoritmo y plataforma de cada huellero, para
     * confirmar que los templates serán compatibles entre ellos.
     */
    private function info_(DeviceHardwareService $hardware): int
    {
        if (Device::count() === 0) {
            $this->error('No hay dispositivos registrados.');
            return self::FAILURE;
        }

        // Consulta cada equipo y guarda lo leído en `devices`, para que la
        // interfaz pueda avisar de incompatibilidades sin volver a la red.
        $resultado = $hardware->refrescarTodos();

        foreach ($resultado['resultados'] as $r) {
            $r['success']
                ? $this->info("✓ {$r['device']} ({$r['ip']}): {$r['message']}")
                : $this->warn("✗ {$r['device']} ({$r['ip']}): {$r['message']}");
        }

        $this->newLine();

        $filas = Device::orderBy('name')->get()->map(fn(Device $d) => [
            $d->name,
            $d->ip,
            $d->state ? 'Activo' : 'Inactivo',
            $d->firmware_version ?? '-',
            $d->platform ?? '-',
            $d->serial_number ?? '-',
            $d->fingerprint_algorithm ?? '-',
            $d->algorithm_family !== null ? 'v' . $d->algorithm_family : 'desconocida',
        ])->all();

        $this->table(
            ['Nombre', 'IP', 'Estado', 'Firmware', 'Plataforma', 'Serie', 'Algoritmo', 'Familia'],
            $filas
        );

        $this->newLine();

        $compat = $resultado['compatibilidad'];

        match ($compat['estado']) {
            'compatible' => $this->info('✓ ' . $compat['message']),
            'incompatible' => $this->error('✗ ' . $compat['message']),
            default => $this->warn('· ' . $compat['message']),
        };

        $this->newLine();
        $this->line('Los templates sólo son intercambiables si la familia del algoritmo');
        $this->line('de huella coincide (ZKFinger VX 9.0 vs 10.0).');

        return self::SUCCESS;
    }

    private function propagar(FingerprintPropagationService $service): int
    {
        $origen = $this->option('origen')
            ? Device::find($this->option('origen'))
            : null;

        $empleados = $this->empleadosObjetivo();

        if ($empleados->isEmpty()) {
            $this->error('No hay empleados con zk_uid asignado.');
            return self::FAILURE;
        }

        $ok = 0;
        $fallos = 0;

        foreach ($empleados as $empleado) {
            $resultado = $service->propagate($empleado, $origen);

            $etiqueta = trim(($empleado->nombres ?? '') . ' ' . ($empleado->apellidos ?? ''))
                ?: ('Empleado #' . $empleado->id);

            if ($resultado['success']) {
                $ok++;
                $this->info("✓ {$etiqueta}: {$resultado['message']}");
            } else {
                $fallos++;
                $this->warn("✗ {$etiqueta}: {$resultado['message']}");
            }

            foreach ($resultado['resultados'] as $r) {
                $this->line("    - {$r['device']}: {$r['message']}");
            }
        }

        $this->newLine();
        $this->info("Propagados: {$ok} | Con problemas: {$fallos}");

        return self::SUCCESS;
    }

    /**
     * Propaga las huellas de todos los empleados pendientes en una pasada.
     * Es la acción que ejecuta la tarea programada cada hora.
     */
    private function propagarTodos(FingerprintPropagationService $service): int
    {
        $resultado = $service->propagateAll(!$this->option('reprocesar'));

        foreach ($resultado['detalle'] as $d) {
            match ($d['estado']) {
                'copiado' => $this->info("✓ {$d['empleado']}: {$d['message']}"),
                'sin_enrolar' => $this->line("· {$d['empleado']}: pendiente de enrolar el dedo"),
                default => $this->warn("✗ {$d['empleado']}: {$d['message']}"),
            };
        }

        $this->newLine();
        $this->info($resultado['message']);

        return self::SUCCESS;
    }

    /**
     * Lee las huellas de los huelleros y las guarda en la base de datos.
     */
    private function respaldar(FingerprintPropagationService $service): int
    {
        $origen = $this->option('origen')
            ? Device::find($this->option('origen'))
            : null;

        $empleados = $this->empleadosObjetivo();

        if ($empleados->isEmpty()) {
            $this->error('No hay empleados con zk_uid asignado.');
            return self::FAILURE;
        }

        $total = 0;
        $conHuella = 0;

        $barra = $this->output->createProgressBar($empleados->count());
        $barra->start();

        foreach ($empleados as $empleado) {
            $resultado = $service->respaldarDesdeDispositivos($empleado, $origen);

            if ($resultado['success']) {
                $conHuella++;
                $total += $resultado['respaldadas'];
            }

            $barra->advance();
        }

        $barra->finish();
        $this->newLine(2);

        $this->info("Empleados con huellas respaldadas: {$conHuella} de {$empleados->count()}");
        $this->info("Templates guardados en base de datos: {$total}");

        return self::SUCCESS;
    }

    /**
     * Escribe en un dispositivo las huellas respaldadas en base de datos.
     */
    private function restaurar(FingerprintPropagationService $service): int
    {
        if (!$this->option('destino')) {
            return $this->fail_('Indique el dispositivo destino con --destino=<id>');
        }

        $destino = Device::find($this->option('destino'));

        if (!$destino) {
            return $this->fail_('No existe un dispositivo con ese id.');
        }

        $empleado = $this->option('employee')
            ? Employee::find($this->option('employee'))
            : null;

        if ($this->option('employee') && !$empleado) {
            return $this->fail_('No existe un empleado con ese id.');
        }

        $alcance = $empleado ? 'un empleado' : 'TODOS los empleados respaldados';

        if (!$this->confirm("Se restaurarán las huellas de {$alcance} en '{$destino->name}' ({$destino->ip}). ¿Continuar?", true)) {
            $this->line('Cancelado.');
            return self::SUCCESS;
        }

        $resultado = $service->restaurar($destino, $empleado);

        foreach ($resultado['resultados'] as $r) {
            $r['success']
                ? $this->info("✓ {$r['empleado']}: {$r['message']}")
                : $this->warn("✗ {$r['empleado']}: {$r['message']}");
        }

        $this->newLine();
        $resultado['success']
            ? $this->info($resultado['message'])
            : $this->error($resultado['message']);

        return $resultado['success'] ? self::SUCCESS : self::FAILURE;
    }

    /**
     * @return \Illuminate\Support\Collection<int, Employee>
     */
    private function empleadosObjetivo()
    {
        return $this->option('employee')
            ? Employee::where('id', $this->option('employee'))->get()
            : Employee::whereNotNull('zk_uid')->get();
    }

    private function fail_(string $mensaje): int
    {
        $this->error($mensaje);
        return self::FAILURE;
    }
}
