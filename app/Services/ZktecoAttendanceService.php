<?php

namespace App\Services;

use App\Models\Device;
use App\Models\Employee;
use App\Models\MarkingLog;
use App\Support\DeviceReachability;
use Carbon\Carbon;
use Illuminate\Support\Facades\Log;
use Jmrashed\Zkteco\Lib\ZKTeco;

class ZktecoAttendanceService
{
    public function sync(Device $device): int
    {
        $zk = new ZKTeco($device->ip, $device->port);

        // Sin esto cada lectura espera los 60,5s que fija la librería: un
        // equipo que se queda a medias bloquea la cola de los demás.
        DeviceReachability::ajustarTimeout($zk);

        $conectado = false;

        try {

            if (!$zk->connect()) {
                throw new \Exception(
                    "No se pudo conectar al huellero {$device->ip}:{$device->port}"
                );
            }

            $conectado = true;

            // Sincronizar empleados antes de marcaciones
            $this->syncEmployees($zk, $device);

            $attendance = $zk->getAttendance();

            $saved = 0;
            $ignoradas = [];

            foreach ($attendance as $mark) {

                if (empty($mark['id']) || empty($mark['timestamp'])) {
                    continue;
                }

                // ID del empleado que entrega el huellero
                $userid = (string) $mark['id'];

                /*
                 * El número que el aparato manda en el log ES el `uid` del
                 * empleado: en el huellero cada persona está enrolada con su
                 * código de nómina como identificador de marcación.
                 *
                 * Búsqueda directa y única. Antes se buscaba con un `orWhere`
                 * sobre `userid`, `uid` y `zk_uid`; como los tres campos vivían en
                 * el mismo rango numérico, el número de una persona podía
                 * coincidir con el de otra y la marcación se atribuía a quien no
                 * era. La columna `userid` se eliminó por eso: duplicaba el `uid`
                 * y se desincronizaba. `uid` es UNIQUE, así que no hay ambigüedad
                 * posible.
                 */
                $employee = Employee::where('uid', $userid)->first();

                // Si el empleado NO existe, ignorar la marcación
                if (!$employee) {
                    $ignoradas[$userid] = ($ignoradas[$userid] ?? 0) + 1;

                    continue;
                }

                $timestamp = Carbon::parse($mark['timestamp'], config('app.timezone'));

                // Guardar usando el UID REAL de employees
                $log = MarkingLog::firstOrCreate(
                    [
                        'empleado_uid' => $employee->uid,
                        'timestamp' => $timestamp,
                    ],
                    [
                        'device_id' => $device->id,
                        'fecha' => $timestamp->toDateString(),
                        'hora' => $timestamp->toTimeString(),
                        'raw' => json_encode($mark),
                    ]
                );

                // Solo contar registros nuevos
                if ($log->wasRecentlyCreated) {
                    $saved++;
                }
            }

            // Las marcaciones sin empleado se avisan una vez por identificador,
            // con el total, en vez de una línea INFO por marcación: así no pasan
            // desapercibidas entre miles de líneas de log.
            if (!empty($ignoradas)) {
                Log::warning('Marcaciones descartadas: no hay empleado con ese identificador', [
                    'device_id' => $device->id,
                    'ip' => $device->ip,
                    'total' => array_sum($ignoradas),
                    'por_userid' => $ignoradas,
                ]);
            }

            /*
             * Ya no se avisa de identificadores ambiguos: `uid` es UNIQUE, así
             * que una marcación no puede apuntar a dos personas. El aviso existía
             * mientras la búsqueda cruzaba `userid`, `uid` y `zk_uid`.
             */

            return $saved;

        } catch (\Throwable $e) {

            Log::error('Error sincronizando huellero', [
                'device_id' => $device->id,
                'ip' => $device->ip,
                'error' => $e->getMessage(),
            ]);

            throw $e;

        } finally {

            /*
             * El huellero acepta UNA sola sesión a la vez. Si se sale de aquí
             * sin cerrarla (excepción, timeout, error de BD), el aparato la
             * mantiene abierta y rechaza las conexiones siguientes hasta que
             * vence su temporizador interno — o hasta que se reinicia.
             *
             * Por eso el cierre va en finally: debe ocurrir por cualquier
             * camino de salida, no solo cuando todo sale bien.
             */
            if ($conectado) {
                try {
                    $zk->disconnect();
                } catch (\Throwable $errorCierre) {
                    Log::warning('No se pudo cerrar la sesión con el huellero', [
                        'device_id' => $device->id,
                        'error' => $errorCierre->getMessage(),
                    ]);
                }
            }
        }
    }

    private function syncEmployees(ZKTeco $zk, Device $device): void
    {
        $users = $zk->getUser();
        $fallidos = 0;

        foreach ($users as $user) {

            try {

                $deviceUid = $user['uid'] ?? null;
                $userid = isset($user['userid']) ? trim((string) $user['userid']) : '';
                $name = isset($user['name']) ? trim((string) $user['name']) : '';
                $cardno = isset($user['cardno']) ? trim((string) $user['cardno']) : null;

                if ($deviceUid === null || $userid === '') {
                    continue;
                }

                /*
                 * El identificador de marcación del aparato ES el `uid` del
                 * empleado (su código de nómina), así que se busca por ahí.
                 *
                 * Antes se buscaba por `userid` y, si no aparecía, se CREABA un
                 * empleado con `uid` = slot de memoria del dispositivo. Eso metía
                 * en la tabla filas cuyo `uid` no era ningún código de nómina y
                 * chocaba con el de otra persona: el origen del desorden que
                 * hacía que las marcaciones se atribuyeran a quien no era.
                 */
                $employee = Employee::where('uid', $userid)->first();

                if (!$employee) {
                    /*
                     * Enrolado en el huellero pero sin ficha de nómina. No se crea:
                     * un empleado nace en el Timework, no en el aparato, y crearlo
                     * aquí inventa un `uid` que no le corresponde a nadie. Se
                     * registra para poder darlo de alta o corregir su enrolamiento.
                     */
                    Log::warning('Usuario del huellero sin ficha de empleado', [
                        'device_id'      => $device->id,
                        'identificador'  => $userid,
                        'slot_memoria'   => $deviceUid,
                        'nombre_en_zk'   => $name,
                    ]);

                    continue;
                }

                $data = [];

                // `zk_uid` es el slot de memoria donde el aparato guarda su huella.
                if ((int) $employee->zk_uid !== (int) $deviceUid) {
                    $data['zk_uid'] = (int) $deviceUid;
                }

                if ($cardno !== null && $cardno !== '' && $employee->cardno !== $cardno) {
                    $data['cardno'] = $cardno;
                }

                if (empty($employee->dispositivo)) {
                    $data['dispositivo'] = $device->id;
                }

                /*
                 * El nombre NO se toca: en la base viene del Timework (nombres y
                 * apellidos separados, con tildes), mientras que el del aparato
                 * está truncado a 24 caracteres y a veces es sólo el número.
                 */

                if (!empty($data)) {
                    $employee->update($data);
                }

            } catch (\Throwable $e) {
                $fallidos++;

                /*
                 * Un empleado que no se puede guardar deja su `userid` vacío, y
                 * sin `userid` sus marcaciones no se podían asociar a nadie. El
                 * fallo iba a WARNING y se perdía de vista, así que además de
                 * registrarlo con su identificador se cuenta, y si falla TODO el
                 * lote se corta la sincronización en vez de seguir como si nada.
                 */
                Log::error('Error sincronizando empleado desde huellero', [
                    'device_id' => $device->id,
                    'userid' => $user['userid'] ?? null,
                    'uid' => $user['uid'] ?? null,
                    'error' => $e->getMessage(),
                ]);
            }
        }

        if ($fallidos > 0) {
            Log::warning('Empleados que el huellero no pudo sincronizar', [
                'device_id' => $device->id,
                'fallidos' => $fallidos,
                'total' => count($users),
            ]);
        }

        // Si no se pudo guardar ni uno, el problema es de fondo (esquema, base de
        // datos caída): abortar para no descartar luego las marcaciones por falta
        // de empleados.
        if ($fallidos > 0 && $fallidos === count($users)) {
            throw new \RuntimeException(
                "No se pudo sincronizar ningún empleado del huellero {$device->ip} ({$fallidos} fallos)."
            );
        }
    }
}