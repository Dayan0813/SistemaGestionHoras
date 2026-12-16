<?php

namespace App\Services;

use App\Models\Device;
use App\Models\Employee;
use App\Models\FingerprintTemplate;
use Illuminate\Support\Facades\Log;
use App\Support\DeviceReachability;
use Jmrashed\Zkteco\Lib\ZKTeco;

/**
 * Copia las huellas (templates biométricos) de un empleado desde el huellero
 * donde se enroló hacia el resto de huelleros activos.
 *
 * Requisito: el empleado debe tener el mismo `zk_uid` en todos los dispositivos.
 * Eso ya lo garantiza ZktecoSyncController::pushEmployee(), que reutiliza un
 * único uid para todos los equipos.
 *
 * Requisito del hardware: los dispositivos deben compartir la versión del
 * algoritmo de huella (ZKFinger VX 9.0 vs 10.0). Templates de familias
 * distintas no son intercambiables.
 */
class FingerprintPropagationService
{
    /**
     * Datos crudos del último fallo de escritura, para depuración.
     * Se expone con ultimoDiagnostico() tras una propagación fallida.
     */
    private ?array $ultimoDiagnostico = null;

    public function ultimoDiagnostico(): ?array
    {
        return $this->ultimoDiagnostico;
    }

    /**
     * Propaga las huellas de un empleado a todos los huelleros activos.
     *
     * @param  Employee    $employee
     * @param  Device|null $origen Dispositivo del que leer las huellas. Si es
     *                             null, se busca automáticamente el primero
     *                             que tenga huellas de este empleado.
     * @return array{success: bool, message: string, origen: ?string, resultados: array}
     */
    public function propagate(Employee $employee, ?Device $origen = null): array
    {
        if (empty($employee->zk_uid)) {
            return [
                'success' => false,
                'message' => 'El empleado no tiene zk_uid asignado. Primero envíelo al huellero.',
                'origen' => null,
                'resultados' => [],
            ];
        }

        $uid = (int) $employee->zk_uid;
        $devices = Device::where('State', true)->get();

        if ($devices->count() < 2) {
            return [
                'success' => false,
                'message' => 'Se necesitan al menos dos dispositivos activos para propagar huellas.',
                'origen' => null,
                'resultados' => [],
            ];
        }

        // 1. Obtener las huellas del dispositivo de origen.
        $huellas = [];
        $deviceOrigen = null;

        $candidatos = $origen ? collect([$origen]) : $devices;

        foreach ($candidatos as $device) {
            $leidas = $this->leerHuellas($device, $uid);

            if (!empty($leidas)) {
                $huellas = $leidas;
                $deviceOrigen = $device;
                break;
            }
        }

        if (!empty($huellas)) {
            $this->respaldar($employee, $uid, $huellas, $deviceOrigen);
        }

        if (empty($huellas)) {
            return [
                'success' => false,
                'message' => 'No se encontraron huellas registradas para este empleado en ningún dispositivo. '
                    . 'Debe enrolar el dedo físicamente en un huellero primero.',
                'origen' => null,
                'resultados' => [],
            ];
        }

        // 2. Escribirlas en los demás dispositivos.
        $resultados = [];
        $algunoOk = false;

        foreach ($devices as $device) {
            if ($device->id === $deviceOrigen->id) {
                $resultados[] = [
                    'device' => $device->name,
                    'success' => true,
                    'message' => 'Origen (' . count($huellas) . ' huella(s) leídas)',
                ];
                continue;
            }

            // Si ya se sabe que el algoritmo de huella no coincide, escribir
            // sólo gastaría tiempo y devolvería un 2001 difícil de leer.
            if ($deviceOrigen->esCompatibleCon($device) === false) {
                $resultados[] = [
                    'device' => $device->name,
                    'success' => false,
                    'message' => 'Omitido: algoritmo de huella incompatible con '
                        . $deviceOrigen->name . ' (v' . $deviceOrigen->algorithm_family
                        . ' frente a v' . $device->algorithm_family . '). '
                        . 'El empleado debe enrolar su dedo en este equipo.',
                    'incompatible' => true,
                ];
                continue;
            }

            $resultado = $this->escribirHuellas($device, $uid, $huellas);
            $resultados[] = $resultado;

            if ($resultado['success']) {
                $algunoOk = true;
            }
        }

        return [
            'success' => $algunoOk,
            'message' => $algunoOk
                ? 'Huellas copiadas desde ' . $deviceOrigen->name . ' al resto de dispositivos.'
                : 'No se pudo copiar la huella a ningún otro dispositivo.',
            'origen' => $deviceOrigen->name,
            'resultados' => $resultados,
        ];
    }

    /**
     * Guarda en base de datos los templates leídos, para poder restaurarlos
     * en un dispositivo nuevo o reemplazado sin re-enrolar al empleado.
     *
     * @param array $huellas Templates indexados por dedo (0-9).
     * @return int Cantidad de templates respaldados.
     */
    public function respaldar(Employee $employee, int $uid, array $huellas, ?Device $origen = null): int
    {
        $guardados = 0;

        foreach ($huellas as $dedo => $template) {
            if ($template === '' || $template === null) {
                continue;
            }

            try {
                FingerprintTemplate::updateOrCreate(
                    [
                        'employee_id' => $employee->id,
                        'finger_id' => (int) $dedo,
                    ],
                    [
                        'zk_uid' => $uid,
                        'template' => base64_encode($template),
                        'template_size' => strlen($template),
                        'device_id' => $origen?->id,
                    ]
                );

                $guardados++;
            } catch (\Throwable $e) {
                Log::warning('Error respaldando template de huella', [
                    'employee_id' => $employee->id,
                    'finger_id' => $dedo,
                    'error' => $e->getMessage(),
                ]);
            }
        }

        return $guardados;
    }

    /**
     * Restaura en un dispositivo las huellas respaldadas en base de datos.
     * Sirve para poner en marcha un huellero nuevo o reemplazado.
     *
     * @return array{success: bool, message: string, resultados: array}
     */
    public function restaurar(Device $device, ?Employee $employee = null): array
    {
        $query = FingerprintTemplate::query()->with(['employee', 'device']);

        if ($employee) {
            $query->where('employee_id', $employee->id);
        }

        $respaldos = $query->get();

        if ($respaldos->isEmpty()) {
            return [
                'success' => false,
                'message' => 'No hay huellas respaldadas en la base de datos.',
                'resultados' => [],
            ];
        }

        // Agrupar por empleado: el huellero recibe todos los dedos de un uid juntos.
        $porEmpleado = $respaldos->groupBy('employee_id');

        // Si los respaldos salieron de equipos con otro algoritmo, el destino
        // los rechazará. Mejor decirlo antes de abrir la conexión.
        $incompatibles = $respaldos
            ->pluck('device')
            ->filter()
            ->unique('id')
            ->filter(fn(Device $origen) => $origen->esCompatibleCon($device) === false);

        if ($incompatibles->isNotEmpty()) {
            return [
                'success' => false,
                'message' => "Las huellas respaldadas provienen de {$incompatibles->pluck('name')->implode(', ')}, "
                    . "cuyo algoritmo de huella no coincide con el de {$device->name} "
                    . '(v' . $device->algorithm_family . '). No se pueden restaurar en este equipo.',
                'resultados' => [],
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
                    'resultados' => [],
                ];
            }
        } catch (\Throwable $e) {
            return [
                'success' => false,
                'message' => 'Error de conexión: ' . $e->getMessage(),
                'resultados' => [],
            ];
        }

        $resultados = [];
        $ok = 0;

        foreach ($porEmpleado as $employeeId => $templates) {
            $primero = $templates->first();
            $uid = (int) $primero->zk_uid;

            $etiqueta = $primero->employee
                ? (trim(($primero->employee->nombres ?? '') . ' ' . ($primero->employee->apellidos ?? ''))
                    ?: ('Empleado #' . $employeeId))
                : ('Empleado #' . $employeeId);

            $huellas = [];

            foreach ($templates as $t) {
                $binario = base64_decode($t->template, true);

                if ($binario !== false && $binario !== '') {
                    $huellas[(int) $t->finger_id] = $binario;
                }
            }

            if (empty($huellas)) {
                $resultados[] = [
                    'empleado' => $etiqueta,
                    'success' => false,
                    'message' => 'Respaldo corrupto o vacío',
                ];
                continue;
            }

            try {
                $escritas = $zk->setFingerprint($uid, $huellas);

                $resultados[] = [
                    'empleado' => $etiqueta,
                    'success' => $escritas > 0,
                    'message' => $escritas > 0
                        ? "{$escritas} de " . count($huellas) . ' huella(s) restauradas'
                        : 'El dispositivo rechazó las huellas',
                ];

                if ($escritas > 0) {
                    $ok++;
                }
            } catch (\Throwable $e) {
                $resultados[] = [
                    'empleado' => $etiqueta,
                    'success' => false,
                    'message' => 'Error: ' . $e->getMessage(),
                ];
            }
        }

        $this->desconectarSilencioso($zk);

        return [
            'success' => $ok > 0,
            'message' => $ok > 0
                ? "Huellas restauradas en {$device->name} para {$ok} empleado(s)."
                : 'No se pudo restaurar ninguna huella.',
            'resultados' => $resultados,
        ];
    }

    /**
     * Lee las huellas de un empleado desde los huelleros y sólo las respalda,
     * sin escribir en ningún dispositivo.
     *
     * @return array{success: bool, message: string, respaldadas: int}
     */
    public function respaldarDesdeDispositivos(Employee $employee, ?Device $origen = null): array
    {
        if (empty($employee->zk_uid)) {
            return [
                'success' => false,
                'message' => 'El empleado no tiene zk_uid asignado.',
                'respaldadas' => 0,
            ];
        }

        $uid = (int) $employee->zk_uid;
        $candidatos = $origen ? collect([$origen]) : Device::where('State', true)->get();

        foreach ($candidatos as $device) {
            $huellas = $this->leerHuellas($device, $uid);

            if (!empty($huellas)) {
                $guardadas = $this->respaldar($employee, $uid, $huellas, $device);

                return [
                    'success' => $guardadas > 0,
                    'message' => "{$guardadas} huella(s) respaldadas desde {$device->name}.",
                    'respaldadas' => $guardadas,
                ];
            }
        }

        return [
            'success' => false,
            'message' => 'No se encontraron huellas de este empleado en ningún dispositivo.',
            'respaldadas' => 0,
        ];
    }

    /**
     * Lee los templates de huella de un uid en un dispositivo.
     *
     * @return array Templates indexados por dedo (0-9). Vacío si no hay o falla.
     */
    private function leerHuellas(Device $device, int $uid): array
    {
        $zk = new ZKTeco($device->ip, $device->port ?? 4370);

        // La librería espera 60,5s por lectura: demasiado para una
        // operación interactiva, y arrastra a los equipos siguientes.
        DeviceReachability::ajustarTimeout($zk);

        try {
            if (!$zk->connect()) {
                return [];
            }

            $huellas = $zk->getFingerprint($uid);
            $zk->disconnect();

            $limpias = is_array($huellas) ? array_filter($huellas) : [];

            /*
             * Aquí NO se mira el código de respuesta del aparato, y no es un
             * olvido: para esta operación no significa nada.
             *
             * getFingerprint() pregunta por los diez dedos en bucle (ver
             * Fingerprint::get) y el huellero contesta 2001 a cada dedo que no
             * está enrolado. Al terminar, _data_recv guarda la respuesta del
             * ÚLTIMO dedo consultado —el 9, que casi nadie registra—, así que
             * el código vale 2001 tanto si se leyeron huellas como si no.
             *
             * Comprobado contra el equipo: un empleado con dos huellas leídas
             * correctamente también termina con código 2001. Tomarlo por un
             * fallo llenaba el log de advertencias por cada persona que aún no
             * ha puesto el dedo —lo normal— y enterraba los fallos de verdad.
             *
             * Que la lista venga vacía ya es la respuesta: ese empleado no
             * tiene huellas en este dispositivo. Los fallos reales (equipo que
             * no contesta, sesión rechazada) se ven en connect() y en el catch.
             */

            return $limpias;
        } catch (\Throwable $e) {
            $this->desconectarSilencioso($zk);

            Log::warning('Error leyendo huellas del huellero', [
                'device_id' => $device->id,
                'ip' => $device->ip,
                'zk_uid' => $uid,
                'error' => $e->getMessage(),
            ]);

            return [];
        }
    }

    /**
     * Escribe los templates de huella de un uid en un dispositivo.
     *
     * @return array{device: string, success: bool, message: string}
     */
    private function escribirHuellas(Device $device, int $uid, array $huellas): array
    {
        $zk = new ZKTeco($device->ip, $device->port ?? 4370);

        // La librería espera 60,5s por lectura: demasiado para una
        // operación interactiva, y arrastra a los equipos siguientes.
        DeviceReachability::ajustarTimeout($zk);

        try {
            if (!$zk->connect()) {
                return [
                    'device' => $device->name,
                    'success' => false,
                    'message' => "No se pudo conectar a {$device->ip}:{$device->port}",
                ];
            }

            $escritas = $zk->setFingerprint($uid, $huellas);

            // Leer el ACK antes de desconectar: contiene la causa real del fallo.
            $codigo = $this->codigoRespuesta($zk);

            $zk->disconnect();

            $total = count($huellas);

            if ($escritas > 0) {
                return [
                    'device' => $device->name,
                    'success' => true,
                    'message' => "{$escritas} de {$total} huella(s) copiadas",
                    'codigo' => $codigo,
                ];
            }

            // Falló: informar el código crudo y los tamaños, para poder
            // diagnosticar sin volver a los equipos.
            $tamanos = implode(', ', array_map(
                fn($dedo, $t) => "dedo {$dedo}: " . strlen($t) . 'B',
                array_keys($huellas),
                $huellas
            ));

            $this->ultimoDiagnostico = [
                'device' => $device->name,
                'ip' => $device->ip,
                'zk_uid' => $uid,
                'codigo' => $codigo,
                'causa' => $this->explicarCodigo($codigo),
                'templates' => $tamanos,
            ];

            Log::error('El huellero rechazó las huellas', $this->ultimoDiagnostico);

            return [
                'device' => $device->name,
                'success' => false,
                'message' => 'Rechazado (código ' . ($codigo ?? 'sin respuesta') . '): '
                    . $this->explicarCodigo($codigo)
                    . ". Enviado — uid={$uid}, {$tamanos}",
                'codigo' => $codigo,
            ];
        } catch (\Throwable $e) {
            $this->desconectarSilencioso($zk);

            Log::error('Error escribiendo huellas en el huellero', [
                'device_id' => $device->id,
                'ip' => $device->ip,
                'zk_uid' => $uid,
                'error' => $e->getMessage(),
            ]);

            return [
                'device' => $device->name,
                'success' => false,
                'message' => 'Error: ' . $e->getMessage(),
            ];
        }
    }

    /**
     * Propaga las huellas de TODOS los empleados pendientes, en una sola
     * pasada. Pensado para el botón masivo y para la tarea programada.
     *
     * Para no releer los huelleros sin necesidad, por defecto sólo procesa a
     * quienes aún no tienen respaldo en `fingerprint_templates`: un empleado
     * respaldado ya pasó por una propagación exitosa.
     *
     * @param bool $soloPendientes false reprocesa a todos (útil tras cambiar
     *                             un huellero o si alguien reenroló su dedo).
     * @return array{success: bool, message: string, procesados: int, copiados: int, sin_huella: int, fallidos: int, detalle: array}
     */
    public function propagateAll(bool $soloPendientes = true): array
    {
        if (Device::where('State', true)->count() < 2) {
            return [
                'success' => false,
                'message' => 'Se necesitan al menos dos dispositivos activos para propagar huellas.',
                'procesados' => 0,
                'copiados' => 0,
                'sin_huella' => 0,
                'fallidos' => 0,
                'detalle' => [],
            ];
        }

        $query = Employee::whereNotNull('zk_uid');

        if ($soloPendientes) {
            $query->whereDoesntHave('fingerprintTemplates');
        }

        $empleados = $query->get();

        if ($empleados->isEmpty()) {
            return [
                'success' => true,
                'message' => $soloPendientes
                    ? 'No hay empleados pendientes: todos tienen sus huellas sincronizadas.'
                    : 'No hay empleados con zk_uid asignado.',
                'procesados' => 0,
                'copiados' => 0,
                'sin_huella' => 0,
                'fallidos' => 0,
                'detalle' => [],
            ];
        }

        $copiados = 0;
        $sinHuella = 0;
        $fallidos = 0;
        $detalle = [];

        foreach ($empleados as $empleado) {
            $resultado = $this->propagate($empleado);
            $etiqueta = $this->etiqueta($empleado);

            if ($resultado['success']) {
                $copiados++;
                $estado = 'copiado';
            } elseif (str_contains($resultado['message'], 'No se encontraron huellas')) {
                // Aún no ha puesto el dedo en ningún lector: no es un error,
                // simplemente todavía no le toca.
                $sinHuella++;
                $estado = 'sin_enrolar';
            } else {
                $fallidos++;
                $estado = 'error';
            }

            $detalle[] = [
                'empleado' => $etiqueta,
                'estado' => $estado,
                'message' => $resultado['message'],
            ];
        }

        $partes = [];

        // Si el parque mezcla algoritmos, el recuento por sí solo no explica
        // por qué tantos empleados quedaron sin copiar.
        $compat = \App\Models\Device::diagnosticoCompatibilidad();

        if ($compat['estado'] === 'incompatible') {
            $partes[] = 'ATENCIÓN: ' . $compat['message'];
        }

        if ($copiados > 0) {
            $partes[] = "{$copiados} empleado(s) sincronizado(s)";
        }

        if ($sinHuella > 0) {
            $partes[] = "{$sinHuella} aún sin enrolar el dedo";
        }

        if ($fallidos > 0) {
            $partes[] = "{$fallidos} con error";
        }

        return [
            'success' => $copiados > 0 || $fallidos === 0,
            'message' => empty($partes)
                ? 'Nada que hacer.'
                : implode(', ', $partes) . '.',
            'procesados' => $empleados->count(),
            'copiados' => $copiados,
            'sin_huella' => $sinHuella,
            'fallidos' => $fallidos,
            'detalle' => $detalle,
        ];
    }

    /** Nombre legible de un empleado para los mensajes de resultado. */
    private function etiqueta(Employee $employee): string
    {
        $nombre = trim(($employee->nombres ?? '') . ' ' . ($employee->apellidos ?? ''));

        return $nombre !== '' ? $nombre : ('Empleado #' . $employee->id);
    }

    /**
     * Lee el código de respuesta que el huellero devolvió en la última
     * operación. El equipo siempre contesta con un número: 2000 es "hecho",
     * cualquier otro indica un problema distinto.
     *
     * La librería descarta ese número y sólo devuelve true/false, así que al
     * fallar no se sabe si el equipo no entendió el comando, si lo entendió y
     * rechazó el dato, o si la respuesta nunca llegó. Esto lo recupera leyendo
     * la respuesta cruda, igual que hace ZktecoSyncController::pushEmployee().
     *
     * @return int|null El código, o null si no hubo respuesta legible.
     */
    private function codigoRespuesta(ZKTeco $zk): ?int
    {
        $raw = $zk->_data_recv ?? '';

        if (strlen($raw) < 2) {
            return null;
        }

        return ord($raw[0]) + ord($raw[1]) * 256;
    }

    /**
     * Traduce el código de respuesta del huellero a una causa accionable.
     */
    private function explicarCodigo(?int $codigo): string
    {
        return match (true) {
            $codigo === null => 'el dispositivo no respondió (timeout o conexión caída)',
            $codigo === self::ACK_OK => 'respuesta correcta',
            /*
             * 2001 es el "no" genérico del aparato y llega por motivos muy
             * distintos: el dedo pedido no existe, el template no le sirve, o
             * la sesión ya no es válida. Antes se afirmaba que era
             * incompatibilidad de algoritmo, y eso mandaba a revisar el parque
             * de equipos cuando lo que pasaba era otra cosa: no se da por
             * segura una causa que el código no distingue.
             */
            $codigo === self::ACK_ERROR => 'el dispositivo rechazó la operación '
                . '(código genérico: puede ser un template que no acepta, un dedo '
                . 'inexistente o una sesión caducada)',
            $codigo === self::ACK_UNAUTH => 'no autorizado: el dispositivo pide clave de comunicación',
            $codigo === self::ACK_UNKNOWN => 'el dispositivo no reconoce el comando '
                . '(firmware que no admite escritura de huellas por red)',
            $codigo === self::PREPARE_DATA => 'el dispositivo quedó esperando datos '
                . '(transferencia incompleta: template truncado o red inestable)',
            default => "código inesperado {$codigo}",
        };
    }

    /** Códigos del protocolo ZKTeco, para interpretar la respuesta. */
    private const ACK_OK = 2000;
    private const ACK_ERROR = 2001;
    private const ACK_UNAUTH = 2005;
    private const ACK_UNKNOWN = 0xffff;
    private const PREPARE_DATA = 1500;

    private function desconectarSilencioso(ZKTeco $zk): void
    {
        try {
            $zk->disconnect();
        } catch (\Throwable $e) {
            // Ignorar: la conexión ya estaba rota.
        }
    }
}
