<?php

namespace App\Services;

use App\Support\DeviceReachability;
use App\Models\Device;
use Illuminate\Support\Facades\Log;
use Jmrashed\Zkteco\Lib\ZKTeco;

/**
 * Lee por red los datos de hardware de un huellero (serie, firmware,
 * plataforma y versión del algoritmo de huella) y los guarda en `devices`.
 *
 * El dato que de verdad importa es la versión del algoritmo: los templates
 * sólo son intercambiables entre equipos de la misma familia (ZKFinger VX 9.0
 * vs 10.0). Guardarlo permite avisar antes de intentar una propagación que va
 * a fallar con un código 2001 difícil de interpretar.
 */
class DeviceHardwareService
{
    /**
     * Consulta un dispositivo y actualiza sus datos de hardware.
     *
     * @return array{success: bool, message: string, datos: array}
     */
    public function refrescar(Device $device): array
    {
        // Sondeo TCP corto: evita los ~60s que tarda connect() en rendirse
        // cuando el huellero está apagado o sin servicio.
        if (!DeviceReachability::alcanzable($device)) {
            return [
                'success' => false,
                'message' => DeviceReachability::mensajeInalcanzable($device),
                'datos' => [],
            ];
        }

        $zk = new ZKTeco($device->ip, $device->port ?? 4370);

        // La librería espera 60,5s por lectura: demasiado para una
        // operación interactiva, y arrastra a los equipos siguientes.
        DeviceReachability::ajustarTimeout($zk);

        try {
            if (!$zk->connect()) {
                return [
                    'success' => false,
                    'message' => "No se pudo conectar a {$device->ip}:{$device->port}",
                    'datos' => [],
                ];
            }
        } catch (\Throwable $e) {
            return [
                'success' => false,
                'message' => 'Error de conexión: ' . $e->getMessage(),
                'datos' => [],
            ];
        }

        $datos = [
            'serial_number' => $this->intentar(fn() => $zk->serialNumber()),
            'firmware_version' => $this->intentar(fn() => $zk->version()),
            'platform' => $this->intentar(fn() => $zk->platform()),
            'fingerprint_algorithm' => $this->intentar(fn() => $zk->fmVersion()),
        ];

        $this->desconectarSilencioso($zk);

        // Si el equipo respondió a la conexión pero no a ninguna consulta, no
        // se sobrescribe lo que ya hubiera guardado con nulos.
        if (count(array_filter($datos, fn($v) => $v !== null)) === 0) {
            return [
                'success' => false,
                'message' => "{$device->name} respondió a la conexión pero no devolvió datos de hardware "
                    . '(firmware que no admite estas consultas).',
                'datos' => [],
            ];
        }

        $device->update($datos + ['hardware_synced_at' => now()]);
        $device->refresh();

        $algoritmo = $device->algorithm_family;

        return [
            'success' => true,
            'message' => $algoritmo !== null
                ? "{$device->name}: algoritmo de huella v{$algoritmo} detectado."
                : "{$device->name}: datos leídos, pero el equipo no informó la versión del algoritmo de huella.",
            'datos' => $datos,
        ];
    }

    /**
     * Refresca todos los dispositivos registrados y devuelve además el
     * diagnóstico de compatibilidad resultante.
     *
     * @return array{success: bool, message: string, resultados: array, compatibilidad: array}
     */
    public function refrescarTodos(bool $soloActivos = false): array
    {
        $query = Device::query()->orderBy('name');

        if ($soloActivos) {
            $query->where('State', true);
        }

        $devices = $query->get();

        if ($devices->isEmpty()) {
            return [
                'success' => false,
                'message' => 'No hay dispositivos registrados.',
                'resultados' => [],
                'compatibilidad' => Device::diagnosticoCompatibilidad(),
            ];
        }

        $resultados = [];
        $ok = 0;

        foreach ($devices as $device) {
            $resultado = $this->refrescar($device);

            if ($resultado['success']) {
                $ok++;
            } else {
                Log::warning('No se pudo leer el hardware del huellero', [
                    'device_id' => $device->id,
                    'ip' => $device->ip,
                    'motivo' => $resultado['message'],
                ]);
            }

            $resultados[] = [
                'device' => $device->name,
                'ip' => $device->ip,
                'success' => $resultado['success'],
                'message' => $resultado['message'],
            ];
        }

        $fallidos = $devices->count() - $ok;

        return [
            'success' => $ok > 0,
            'message' => "{$ok} dispositivo(s) consultado(s)"
                . ($fallidos > 0 ? ", {$fallidos} sin respuesta" : '') . '.',
            'resultados' => $resultados,
            // Se recalcula después de actualizar, para reflejar lo recién leído.
            'compatibilidad' => Device::diagnosticoCompatibilidad(),
        ];
    }

    /** Devuelve el valor como texto, o null si la consulta falla o viene vacía. */
    private function intentar(callable $fn): ?string
    {
        try {
            $valor = $fn();

            if (!is_scalar($valor)) {
                return null;
            }

            $texto = trim((string) $valor);

            return $texto !== '' ? $texto : null;
        } catch (\Throwable $e) {
            return null;
        }
    }

    private function desconectarSilencioso(ZKTeco $zk): void
    {
        try {
            $zk->disconnect();
        } catch (\Throwable $e) {
            // Ignorar: la conexión ya estaba rota.
        }
    }
}
