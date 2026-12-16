<?php

namespace App\Console\Commands;

use App\Models\Device;
use App\Models\DownloadSchedule;
use App\Services\ZktecoAttendanceService;
use App\Support\DeviceReachability;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Log;

/**
 * Ejecuta las descargas cuya hora programada es la actual.
 *
 * El planificador de Laravel lo invoca cada minuto; aquí se decide si
 * toca descargar, comparando con download_schedules.
 */
class RunDownloadSchedule extends Command
{
    protected $signature = 'zkteco:descarga-programada {--hora= : Forzar una hora HH:MM (pruebas)}';

    protected $description = 'Descarga marcaciones en las horas programadas';

    public function handle(ZktecoAttendanceService $service): int
    {
        $hora = $this->option('hora') ?: now()->format('H:i');

        $programadas = DownloadSchedule::where('activo', true)
            ->get()
            ->filter(fn ($p) => $p->hora_corta === $hora);

        if ($programadas->isEmpty()) {
            return self::SUCCESS;
        }

        foreach ($programadas as $programada) {
            $devices = $programada->device_id
                ? Device::where('id', $programada->device_id)->get()
                : Device::where('State', true)->get();

            $total = 0;
            $fallos = [];

            foreach ($devices as $device) {
                // Mismo sondeo previo que el resto del sistema: evita los
                // ~60s de espera de un huellero apagado.
                if (! DeviceReachability::alcanzable($device)) {
                    $fallos[] = $device->name;
                    continue;
                }

                try {
                    $total += $service->sync($device);
                } catch (\Throwable $e) {
                    $fallos[] = $device->name;
                    Log::warning('Descarga programada: fallo en huellero', [
                        'device' => $device->name,
                        'error'  => $e->getMessage(),
                    ]);
                }
            }

            $resultado = "{$total} marcación(es) nueva(s)"
                . ($fallos ? '; sin respuesta: ' . implode(', ', $fallos) : '');

            $programada->update([
                'ultima_ejecucion' => now(),
                'ultimo_resultado' => $resultado,
            ]);

            $this->info("[{$hora}] {$resultado}");
            Log::info("Descarga programada {$hora}: {$resultado}");
        }

        return self::SUCCESS;
    }
}
