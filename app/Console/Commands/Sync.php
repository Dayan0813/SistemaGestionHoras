<?php

namespace App\Console\Commands;

use App\Models\Device;
use App\Services\ZktecoAttendanceService;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Log;

class Sync extends Command
{
    protected $signature = 'app:sync';

    protected $description = 'Sincroniza Marcaciones desde todos los dispositivos zkteco';

    public function handle(ZktecoAttendanceService $service): int
    {
        $this->info('Iniciando Sincronizacion de Marcaciones...');

        $devices = Device::where('State', true)->get();

        if ($devices->isEmpty()) {
            $this->warn('No hay dispositivos activos registrados.');
            return self::SUCCESS;
        }

        $total = 0;

        foreach ($devices as $device) {
            try {
                $saved = $service->sync($device);
                $mensaje = "Dispositivo: {$device->name} | Estado: ok | Registros Nuevos: {$saved}";
                $this->line($mensaje);
                Log::info($mensaje);
                $total += $saved;
            } catch (\Throwable $e) {
                $mensaje = "Dispositivo: {$device->name} | Estado: error | {$e->getMessage()}";
                $this->error($mensaje);
                Log::error($mensaje);
            }
        }

        $this->info("Sincronizacion Completada. Total nuevas: {$total}");
        Log::info("Sincronizacion Completada. Total nuevas: {$total}");

        return self::SUCCESS;
    }
}
