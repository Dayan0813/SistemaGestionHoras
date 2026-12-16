<?php

namespace App\Http\Controllers;

use App\Models\Device;
use App\Models\Employee;
use App\Services\DeviceHardwareService;
use App\Services\FingerprintPropagationService;
use Jmrashed\Zkteco\Lib\ZKTeco;
use Illuminate\Http\Request;

class ZktecoSyncController extends Controller
{
    public function pushEmployee(Request $request, Employee $employee)
    {
        $devices = Device::where('State', true)->get();

        if ($devices->isEmpty()) {
            return response()->json([
                'success' => false,
                'message' => 'No hay dispositivos activos registrados.',
            ], 422);
        }

        $usadosBd = Employee::whereNotNull('zk_uid')
            ->where('id', '!=', $employee->id)
            ->pluck('zk_uid')
            ->map(fn($v) => (int) $v)
            ->toArray();

        $nombre = mb_substr(
            iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $employee->name) ?: $employee->name,
            0, 24
        );

        $resultados = [];
        $alguno_ok  = false;
        $uidFinal   = null;

        foreach ($devices as $device) {
            $zk = new ZKTeco($device->ip, $device->port ?? 4370);

            if (!$zk->connect()) {
                $resultados[] = [
                    'device'  => $device->name,
                    'success' => false,
                    'message' => "No se pudo conectar a {$device->ip}:{$device->port}",
                ];
                continue;
            }

            $usadosUids   = [];   // slots de memoria ocupados en el dispositivo
            $slotPorUid   = [];   // identificador de marcación => slot que ya ocupa
            $leyoDispositivo = false;
            try {
                $users = $zk->getUser();
                $leyoDispositivo = true;
                foreach ($users as $user) {
                    if (!empty($user['uid'])) $usadosUids[] = (int) $user['uid'];

                    if (!empty($user['uid']) && !empty($user['userid'])) {
                        $slotPorUid[trim((string) $user['userid'])] = (int) $user['uid'];
                    }
                }
            } catch (\Throwable $e) {
                // continuar sin datos del dispositivo
            }

            /*
             * Al dispositivo se le manda SIEMPRE el `uid` del empleado (su código
             * de nómina) como identificador de marcación. Lo único que hay que
             * resolver es el slot de memoria donde queda alojado.
             *
             * Si ya está enrolado, se respeta su slot actual: moverlo dejaría la
             * huella apuntando a otro sitio.
             */
            $uidEmpleado  = trim((string) $employee->uid);
            $slotExistente = $slotPorUid[$uidEmpleado] ?? null;

            if ($slotExistente !== null) {
                if ((int) $employee->zk_uid !== $slotExistente) {
                    $employee->update(['zk_uid' => $slotExistente]);
                    $employee->refresh();
                }

                $uidFinal = $slotExistente;
            } elseif ($uidFinal === null) {
                /*
                 * Alta nueva: buscar un slot libre. No se puede elegir a ciegas
                 * cuando no se pudo leer el dispositivo — sin saber qué hay
                 * dentro, cualquier número puede pisar a otro empleado.
                 */
                if (!$leyoDispositivo) {
                    $zk->disconnect();
                    $resultados[] = [
                        'device'  => $device->name,
                        'success' => false,
                        'message' => 'No se pudo leer el listado de usuarios del dispositivo; '
                            . 'no se asigna slot para no pisar a otro empleado.',
                    ];
                    continue;
                }

                $ocupados = array_unique(array_merge($usadosBd, $usadosUids));

                $slot = 1;
                while (in_array($slot, $ocupados)) {
                    $slot++;
                }
                $uidFinal = $slot;

                $employee->update(['zk_uid' => $uidFinal]);
                $employee->refresh();
            }

            $uid    = $uidFinal;            // slot de memoria en el aparato
            $userid = $uidEmpleado;         // identificador de marcación = uid de nómina

            // Enviar comando y leer ACK directamente
            $byte1 = chr($uid % 256);
            $byte2 = chr($uid >> 8);
            $command_string = implode('', [
                $byte1, $byte2,
                chr(0),
                str_pad('', 8, chr(0)),
                str_pad($nombre, 24, chr(0)),
                str_pad('', 4, chr(0)),
                str_pad(chr(1), 9, chr(0)),
                str_pad($userid, 9, chr(0)),
                str_repeat(chr(0), 15),
            ]);

            $cmdResp = -1;
            try {
                $zk->_command(8, $command_string);
                $raw = $zk->_data_recv;
                if (strlen($raw) >= 2) {
                    $cmdResp = ord($raw[0]) + ord($raw[1]) * 256;
                }
                $ok = ($cmdResp === 2000);
            } catch (\Throwable $e) {
                $ok = false;
                $errorMsg = $e->getMessage();
            }

            $zk->disconnect();

            $resultados[] = [
                'device'  => $device->name,
                'success' => $ok,
                'message' => $ok
                    ? 'Enviado correctamente'
                    : ('Registro rechazado' .
                       (isset($errorMsg) ? ": {$errorMsg}" : '') .
                       " — uid={$uid}, nombre={$nombre}, cmdResp={$cmdResp}, leidos=" . count($usadosUids)),
            ];

            if ($ok) {
                $alguno_ok = true;
            }
        }

        if ($alguno_ok && empty($employee->dispositivo)) {
            $employee->update(['dispositivo' => $devices->first()->id]);
        }

        return response()->json([
            'success'    => $alguno_ok,
            'message'    => $alguno_ok
                ? 'Empleado enviado al huellero. Ahora puede ir a registrar su huella en el dispositivo.'
                : 'No se pudo enviar el empleado a ningún dispositivo.',
            'resultados' => $resultados,
        ]);
    }

    /**
     * Copia las huellas ya enroladas de un empleado al resto de huelleros
     * activos, para que no tenga que poner el dedo en cada dispositivo.
     */
    public function propagateFingerprints(
        Request $request,
        Employee $employee,
        FingerprintPropagationService $service
    ) {
        $origen = null;

        if ($request->filled('device_id')) {
            $origen = Device::find($request->input('device_id'));
        }

        $resultado = $service->propagate($employee, $origen);

        return response()->json($resultado, $resultado['success'] ? 200 : 422);
    }

    /**
     * Propaga las huellas de todos los empleados pendientes de una sola vez.
     * Evita tener que pulsar el botón fila por fila tras dar de alta un lote.
     */
    public function propagateAllFingerprints(
        Request $request,
        FingerprintPropagationService $service
    ) {
        // ?todos=1 reprocesa incluso a los que ya tienen respaldo.
        $soloPendientes = !$request->boolean('todos');

        $resultado = $service->propagateAll($soloPendientes);

        return response()->json($resultado, $resultado['success'] ? 200 : 422);
    }

    /**
     * Envía al huellero la ficha de todos los empleados que aún no la tienen,
     * para no repetir el alta uno por uno tras registrar un lote.
     */
    public function pushAllEmployees(Request $request)
    {
        if (Device::where('State', true)->count() === 0) {
            return response()->json([
                'success' => false,
                'message' => 'No hay dispositivos activos registrados.',
            ], 422);
        }

        $empleados = Employee::whereNull('zk_uid')
            ->where('estado', 'Activo')
            ->get();

        if ($empleados->isEmpty()) {
            return response()->json([
                'success' => true,
                'message' => 'Todos los empleados activos ya están registrados en los huelleros.',
                'enviados' => 0,
                'fallidos' => 0,
                'detalle' => [],
            ]);
        }

        $enviados = 0;
        $fallidos = 0;
        $detalle = [];

        foreach ($empleados as $empleado) {
            $respuesta = $this->pushEmployee($request, $empleado);
            $data = $respuesta->getData(true);

            $nombre = trim(($empleado->nombres ?? '') . ' ' . ($empleado->apellidos ?? ''))
                ?: ('Empleado #' . $empleado->id);

            if (!empty($data['success'])) {
                $enviados++;
            } else {
                $fallidos++;
            }

            $detalle[] = [
                'empleado' => $nombre,
                'success' => (bool) ($data['success'] ?? false),
                'message' => $data['message'] ?? '',
            ];
        }

        return response()->json([
            'success' => $enviados > 0,
            'message' => "{$enviados} empleado(s) enviados al huellero"
                . ($fallidos > 0 ? ", {$fallidos} con error" : '')
                . '. Ahora deben registrar su huella en cualquier dispositivo.',
            'enviados' => $enviados,
            'fallidos' => $fallidos,
            'detalle' => $detalle,
        ], $enviados > 0 ? 200 : 422);
    }

    /**
     * Restaura en un dispositivo las huellas respaldadas en base de datos.
     *
     * Es lo que se usa al poner en marcha un huellero nuevo o al reemplazar
     * uno averiado: evita que cada empleado tenga que volver a enrolar el dedo.
     * Hasta ahora sólo existía por consola (zkteco:fingerprints restaurar).
     */
    public function restoreFingerprints(
        Request $request,
        Device $device,
        FingerprintPropagationService $service
    ) {
        $validado = $request->validate([
            'employee_id' => 'nullable|integer|exists:employees,id',
        ]);

        $employee = !empty($validado['employee_id'])
            ? Employee::find($validado['employee_id'])
            : null;

        $resultado = $service->restaurar($device, $employee);

        return response()->json($resultado, $resultado['success'] ? 200 : 422);
    }

    /**
     * Lee de cada huellero su serie, firmware y versión del algoritmo de
     * huella, y devuelve el diagnóstico de compatibilidad del parque.
     *
     * Permite avisar que dos equipos no pueden compartir huellas antes de
     * intentar la propagación y recibir un código 2001 sin contexto.
     */
    public function checkHardware(Request $request, DeviceHardwareService $service)
    {
        $resultado = $service->refrescarTodos($request->boolean('solo_activos'));

        return response()->json($resultado, $resultado['success'] ? 200 : 422);
    }

    /**
     * Diagnóstico de compatibilidad con los datos ya guardados, sin tocar la
     * red. Sirve para pintar el aviso al cargar la pantalla.
     */
    public function compatibility()
    {
        return response()->json(Device::diagnosticoCompatibilidad());
    }
}
