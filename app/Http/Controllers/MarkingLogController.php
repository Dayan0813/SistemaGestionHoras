<?php

namespace App\Http\Controllers;

use App\Models\Device;
use App\Models\Employee;
use App\Models\MarkingLog;
use Illuminate\Support\Carbon;
use App\Support\DeviceReachability;
use Jmrashed\Zkteco\Lib\ZKTeco;

class MarkingLogController extends Controller
{
    
    public function streamGlobal()
    {

        return response()->stream(function () {

            $totalEmpleadosNuevos = 0;
            $totalEmpleadosActualizados = 0;

            $totalNuevas = 0;
            $totalDuplicadas = 0;
            $totalIgnoradas = 0;
            $totalErrores = 0;

            $this->sendEvent('log', [
                'type' => 'info',
                'message' => 'Iniciando sincronización GLOBAL...'
            ]);

            $devices = Device::where('State', true)->get();

            if ($devices->isEmpty()) {

                $this->sendEvent('log', [
                    'type' => 'warning',
                    'message' => 'No hay dispositivos activos.'
                ]);

                $this->sendEvent('end', [
                    'done' => true,
                    'global' => true
                ]);

                return;
            }

            foreach ($devices as $device) {

                $zk = null;
                $conectado = false;

                try {

                    // =================================================
                    // CONECTAR AL HUELLERO
                    // =================================================

                    $port = $device->port ?? 4370;

                    // Sondeo corto antes del protocolo ZK: si el equipo está
                    // caído, connect() tardaría ~60s en rendirse y el stream
                    // moriría por timeout del servidor web.
                    $this->sendHeartbeat();

                    if (!DeviceReachability::alcanzable($device)) {

                        throw new \Exception(
                            DeviceReachability::mensajeInalcanzable($device)
                        );
                    }

                    $zk = new ZKTeco(
                        $device->ip,
                        $port
                    );
                    // La librería espera 60,5s por lectura; acotarlo evita que un
                    // equipo lento agote el tiempo del servidor web.
                    DeviceReachability::ajustarTimeout($zk);

                    if (!$zk->connect()) {

                        throw new \Exception(
                            "No se pudo conectar al dispositivo."
                        );
                    }

                    $conectado = true;

                    $this->sendEvent('log', [
                        'type' => 'success',
                        'message' =>
                            "Conectado correctamente a {$device->name}"
                    ]);


                    // =================================================
                    // SINCRONIZAR EMPLEADOS
                    // =================================================

                    $users = $zk->getUser();

                    foreach ($users as $user) {

                        try {

                            /*
                             * UID REAL DEL HUELLERO
                             *
                             * Ejemplo:
                             *
                             * uid = 417
                             * userid = 1768
                             */

                            $deviceUid = $user['uid'] ?? null;

                            $userid = isset($user['userid'])
                                ? trim((string) $user['userid'])
                                : '';

                            $name = isset($user['name'])
                                ? trim((string) $user['name'])
                                : '';

                            $cardno = isset($user['cardno'])
                                ? trim((string) $user['cardno'])
                                : null;


                            // =============================================
                            // VALIDAR
                            // =============================================

                            if (
                                $deviceUid === null ||
                                $userid === ''
                            ) {
                                continue;
                            }

                            if ($name === '') {
                                $name = 'Empleado ' . $userid;
                            }


                            // =============================================
                            // BUSCAR POR UID (identificador de marcación)
                            // =============================================

                            $employee = Employee::where(
                                'uid',
                                $userid
                            )->first();


                            // =============================================
                            // EMPLEADO NO EXISTE
                            // =============================================

                            if (!$employee) {

                                /*
                                 * Primero comprobamos que el UID del
                                 * huellero tampoco esté registrado.
                                 */

                                $employeeByUid = Employee::where(
                                    'uid',
                                    $deviceUid
                                )->first();


                                // =============================================
                                // YA EXISTE POR UID
                                // =============================================

                                if ($employeeByUid) {

                                    $employee = $employeeByUid;

                                    $employee->update([
                                        'name' => $name,
                                        'cardno' => $cardno,
                                        'dispositivo' => $device->id,
                                    ]);

                                    $totalEmpleadosActualizados++;

                                    $this->sendEvent('log', [
                                        'type' => 'info',
                                        'message' =>
                                            "Empleado actualizado por UID: " .
                                            "{$name} " .
                                            "(UID: {$deviceUid}, " .
                                            "USERID: {$userid})"
                                    ]);

                                }

                                // =============================================
                                // CREAR EMPLEADO
                                // =============================================

                                else {

                                    $employee = Employee::create([

                                        /*
                                         * MUY IMPORTANTE:
                                         *
                                         * El UID viene del huellero.
                                         */
                                        'uid' => $deviceUid,

                                        /*
                                         * ID/USERID del huellero.
                                         */

                                        'name' => $name,

                                        'cardno' => $cardno,

                                        'estado' => 'Activo',

                                        'dispositivo' => $device->id,

                                        /*
                                         * Información que el huellero
                                         * no proporciona.
                                         */
                                        'documentos' => null,
                                        'horario' => null,
                                        'empresa' => null,
                                        'cargo_id' => null,
                                        'dependencia' => null,
                                        'centrocosto' => null,
                                        'area_id' => null,
                                        'contrato_id' => null,
                                    ]);

                                    $totalEmpleadosNuevos++;

                                    $this->sendEvent('log', [
                                        'type' => 'success',
                                        'message' =>
                                            "Empleado creado: {$name} " .
                                            "(UID: {$deviceUid}, " .
                                            "USERID: {$userid})"
                                    ]);
                                }
                            }

                            // =============================================
                            // EMPLEADO EXISTENTE
                            // =============================================

                            else {

                                $data = [];

                                if (
                                    $name !== '' &&
                                    $employee->name !== $name
                                ) {
                                    $data['name'] = $name;
                                }

                                if (
                                    $cardno !== null &&
                                    $cardno !== '' &&
                                    $employee->cardno !== $cardno
                                ) {
                                    $data['cardno'] = $cardno;
                                }

                                if (
                                    empty($employee->dispositivo)
                                ) {
                                    $data['dispositivo'] = $device->id;
                                }

                                if (!empty($data)) {

                                    $employee->update($data);

                                    $totalEmpleadosActualizados++;
                                }
                            }

                        } catch (\Throwable $e) {

                            $totalErrores++;

                            $this->sendEvent('log', [
                                'type' => 'error',
                                'message' =>
                                    "Error sincronizando empleado: " .
                                    $e->getMessage()
                            ]);
                        }
                    }


                    // =================================================
                    // OBTENER MARCACIONES
                    // =================================================

                    $attendances = $zk->getAttendance();

                    $this->sendEvent('log', [
                        'type' => 'info',
                        'message' =>
                            "Marcaciones encontradas: " .
                            count($attendances)
                    ]);


                    // =================================================
                    // PROCESAR MARCACIONES
                    // =================================================

                    foreach ($attendances as $row) {

                        $userid = $row['id'] ?? null;
                        $timestamp = $row['timestamp'] ?? null;

                        try {

                            // =============================================
                            // VALIDAR MARCACIÓN
                            // =============================================

                            if (
                                empty($userid) ||
                                empty($timestamp)
                            ) {
                                continue;
                            }

                            $userid = trim(
                                (string) $userid
                            );


                            // =============================================
                            // BUSCAR EMPLEADO
                            // =============================================

                            $employee = Employee::where(
                                'uid',
                                $userid
                            )->first();


                            // =============================================
                            // SI NO EXISTE
                            // =============================================

                            if (!$employee) {

                                $totalIgnoradas++;

                                $this->sendEvent('log', [
                                    'type' => 'warning',
                                    'message' =>
                                        "Marcación ignorada: " .
                                        "empleado {$userid} " .
                                        "no existe en employees."
                                ]);

                                continue;
                            }


                            // =============================================
                            // FECHA
                            // =============================================

                            $dt = Carbon::parse(
                                $timestamp,
                                config('app.timezone')
                            );


                            // =============================================
                            // BUSCAR DUPLICADO
                            // =============================================

                            $existing = MarkingLog::where(
                                'empleado_uid',
                                $employee->uid
                            )
                                ->where(
                                    'timestamp',
                                    $dt
                                )
                                ->exists();


                            if ($existing) {

                                $totalDuplicadas++;

                                continue;
                            }


                            // =============================================
                            // GUARDAR MARCACIÓN
                            // =============================================

                            MarkingLog::create([

                                /*
                                 * ==================================================
                                 * IMPORTANTE
                                 * ==================================================
                                 *
                                 * Aquí NO guardamos:
                                 *
                                 * $userid
                                 *
                                 * Aquí guardamos:
                                 *
                                 * employees.uid
                                 *
                                 */

                                'empleado_uid' => $employee->uid,

                                'device_id' => $device->id,

                                'timestamp' => $dt,

                                'fecha' =>
                                    $dt->toDateString(),

                                'hora' =>
                                    $dt->toTimeString(),

                                'raw' => json_encode(
                                    $row,
                                    JSON_UNESCAPED_UNICODE
                                ),
                            ]);


                            $totalNuevas++;

                            $this->sendEvent('log', [
                                'type' => 'success',
                                'message' =>
                                    "Marcación guardada: " .
                                    "{$employee->name} " .
                                    "— marcó el {$dt->format('d/m/Y')} " .
                                    "a las {$dt->format('H:i:s')} " .
                                    "(USERID: {$userid})"
                            ]);


                        } catch (\Throwable $e) {

                            $totalErrores++;

                            $this->sendEvent('log', [
                                'type' => 'error',
                                'message' =>
                                    "Error procesando UID {$userid}: " .
                                    $e->getMessage()
                            ]);
                        }
                    }


                    $this->sendEvent('log', [
                        'type' => 'success',
                        'message' =>
                            "Sincronización terminada: " .
                            "{$device->name}"
                    ]);


                } catch (\Throwable $e) {

                    $totalErrores++;

                    $this->sendEvent('log', [
                        'type' => 'error',
                        'message' =>
                            "{$device->name}: " .
                            $e->getMessage()
                    ]);

                } finally {

                    /*
                     * El huellero admite UNA sola sesión a la vez. Si se sale
                     * de aquí sin cerrarla —excepción, error de BD, o el
                     * navegador que corta el SSE a mitad— el aparato la deja
                     * abierta y rechaza las descargas siguientes hasta que
                     * vence su temporizador interno o se reinicia.
                     *
                     * Por eso el cierre va en finally y se guía por
                     * $conectado: cerrar es obligatorio por cualquier camino
                     * de salida, pero solo si la sesión llegó a abrirse.
                     */
                    if ($conectado) {
                        try {
                            $zk->disconnect();
                        } catch (\Throwable $errorCierre) {
                            // El huellero ya no responde: nada más que hacer.
                        }
                    }
                }
            }


            // =========================================================
            // RESUMEN
            // =========================================================

            $this->sendEvent('log', [
                'type' => 'success',
                'message' =>
                    'Sincronización GLOBAL finalizada.'
            ]);

            $this->sendEvent('log', [
                'type' => 'info',
                'message' =>
                    "Empleados nuevos: " .
                    $totalEmpleadosNuevos
            ]);

            $this->sendEvent('log', [
                'type' => 'info',
                'message' =>
                    "Marcaciones nuevas: " .
                    $totalNuevas
            ]);

            if ($totalErrores > 0) {
                $this->sendEvent('log', [
                    'type' => 'error',
                    'message' => "Errores: {$totalErrores}",
                ]);
            }


            // =========================================================
            // EVENTO FINAL
            // =========================================================

            $this->sendEvent('end', [
                'done' => true,
                'global' => true,

                'empleados_nuevos' =>
                    $totalEmpleadosNuevos,

                'empleados_actualizados' =>
                    $totalEmpleadosActualizados,

                'nuevas' =>
                    $totalNuevas,

                'duplicadas' =>
                    $totalDuplicadas,

                'ignoradas' =>
                    $totalIgnoradas,

                'errores' =>
                    $totalErrores,
            ]);

        }, 200, [
            'Content-Type' => 'text/event-stream',
            'Cache-Control' => 'no-cache',
            'Connection' => 'keep-alive',
            'X-Accel-Buffering' => 'no',
        ]);
    }


    /**
     * ============================================================
     * SINCRONIZACIÓN DE UN SOLO DISPOSITIVO
     * ============================================================
     */
    public function streamOnly(Device $device)
    {
        return response()->stream(function () use ($device) {

            $totalEmpleadosNuevos = 0;
            $totalEmpleadosActualizados = 0;

            $totalNuevas = 0;
            $totalDuplicadas = 0;
            $totalIgnoradas = 0;
            $totalErrores = 0;

            $zk = null;
            $conectado = false;

            $this->sendEvent('log', [
                'type' => 'info',
                'message' =>
                    "Conectando a {$device->name}..."
            ]);

            try {

                // =================================================
                // CONEXIÓN
                // =================================================

                $port = $device->port ?? 4370;

                // Mismo sondeo previo que en la sincronización global.
                $this->sendHeartbeat();

                if (!DeviceReachability::alcanzable($device)) {

                    throw new \Exception(
                        DeviceReachability::mensajeInalcanzable($device)
                    );
                }

                $zk = new ZKTeco(
                    $device->ip,
                    $port
                );
                // La librería espera 60,5s por lectura; acotarlo evita que un
                // equipo lento agote el tiempo del servidor web.
                DeviceReachability::ajustarTimeout($zk);

                if (!$zk->connect()) {

                    throw new \Exception(
                        "No se pudo conectar al dispositivo."
                    );
                }

                $conectado = true;

                $this->sendEvent('log', [
                    'type' => 'success',
                    'message' =>
                        "Conectado correctamente."
                ]);


                // =================================================
                // EMPLEADOS
                // =================================================

                $users = $zk->getUser();


                foreach ($users as $user) {

                    try {

                        $deviceUid =
                            $user['uid'] ?? null;

                        $userid = isset($user['userid'])
                            ? trim(
                                (string) $user['userid']
                            )
                            : '';

                        $name = isset($user['name'])
                            ? trim(
                                (string) $user['name']
                            )
                            : '';

                        $cardno = isset($user['cardno'])
                            ? trim(
                                (string) $user['cardno']
                            )
                            : null;


                        if (
                            $deviceUid === null ||
                            $userid === ''
                        ) {
                            continue;
                        }

                        if ($name === '') {
                            $name =
                                'Empleado ' . $userid;
                        }


                        // =============================================
                        // BUSCAR POR UID (identificador de marcación)
                        // =============================================

                        $employee = Employee::where(
                            'uid',
                            $userid
                        )->first();


                        // =============================================
                        // CREAR
                        // =============================================

                        if (!$employee) {

                            $employeeByUid =
                                Employee::where(
                                    'uid',
                                    $deviceUid
                                )->first();


                            if ($employeeByUid) {

                                $employee =
                                    $employeeByUid;

                                $employee->update([
                                    'name' => $name,
                                    'cardno' => $cardno,
                                    'dispositivo' =>
                                        $device->id,
                                ]);

                                $totalEmpleadosActualizados++;

                            } else {

                                $employee =
                                    Employee::create([

                                        'uid' =>
                                            $deviceUid,

                                        'name' =>
                                            $name,

                                        'cardno' =>
                                            $cardno,

                                        'estado' => 'Activo',

                                        'dispositivo' =>
                                            $device->id,

                                        'documentos' =>
                                            null,

                                        'horario' =>
                                            null,

                                        'empresa' =>
                                            null,

                                        'cargo_id' =>
                                            null,

                                        'dependencia' =>
                                            null,

                                        'centrocosto' =>
                                            null,

                                        'area_id' =>
                                            null,

                                        'contrato_id' =>
                                            null,
                                    ]);

                                $totalEmpleadosNuevos++;

                                $this->sendEvent('log', [
                                    'type' => 'success',
                                    'message' =>
                                        "Empleado creado: " .
                                        "{$name} " .
                                        "(UID: {$deviceUid}, " .
                                        "USERID: {$userid})"
                                ]);
                            }
                        }

                        // =============================================
                        // ACTUALIZAR
                        // =============================================

                        else {

                            $data = [];

                            if ($name !== '' && $employee->name !== $name) {
                                $data['name'] = $name;
                            }

                            if ($cardno !== null && $cardno !== '' && $employee->cardno !== $cardno) {
                                $data['cardno'] = $cardno;
                            }

                            if (empty($employee->dispositivo)) {
                                $data['dispositivo'] = $device->id;
                            }

                            if (!empty($data)) {
                                $employee->update($data);
                                $totalEmpleadosActualizados++;
                            }
                        }

                    } catch (\Throwable $e) {

                        $totalErrores++;

                        $this->sendEvent('log', [
                            'type' => 'error',
                            'message' =>
                                "Error sincronizando empleado: " .
                                $e->getMessage()
                        ]);
                    }
                }


                // =================================================
                // MARCACIONES
                // =================================================

                $attendances =
                    $zk->getAttendance();


                $this->sendEvent('log', [
                    'type' => 'info',
                    'message' =>
                        'Marcaciones encontradas: ' .
                        count($attendances)
                ]);


                foreach ($attendances as $row) {

                    $userid =
                        $row['id'] ?? null;

                    $timestamp =
                        $row['timestamp'] ?? null;

                    try {

                        if (
                            empty($userid) ||
                            empty($timestamp)
                        ) {
                            continue;
                        }

                        $userid =
                            trim(
                                (string) $userid
                            );


                        // =============================================
                        // BUSCAR EMPLEADO
                        // =============================================

                        $employee =
                            Employee::where(
                                'uid',
                                $userid
                            )->first();


                        // =============================================
                        // NO EXISTE
                        // =============================================

                        if (!$employee) {

                            $totalIgnoradas++;

                            $this->sendEvent('log', [
                                'type' => 'warning',
                                'message' =>
                                    "Marcación ignorada: " .
                                    "empleado {$userid} " .
                                    "no existe."
                            ]);

                            continue;
                        }


                        // =============================================
                        // FECHA
                        // =============================================

                        $dt =
                            Carbon::parse(
                                $timestamp,
                                config('app.timezone')
                            );


                        // =============================================
                        // DUPLICADO
                        // =============================================

                        $existing =
                            MarkingLog::where(
                                'empleado_uid',
                                $employee->uid
                            )
                            ->where(
                                'timestamp',
                                $dt
                            )
                            ->exists();


                        if ($existing) {

                            $totalDuplicadas++;

                            continue;
                        }


                        // =============================================
                        // GUARDAR
                        // =============================================

                        MarkingLog::create([

                            'empleado_uid' =>
                                $employee->uid,

                            'device_id' =>
                                $device->id,

                            'timestamp' =>
                                $dt,

                            'fecha' =>
                                $dt->toDateString(),

                            'hora' =>
                                $dt->toTimeString(),

                            'raw' =>
                                json_encode(
                                    $row,
                                    JSON_UNESCAPED_UNICODE
                                ),
                        ]);


                        $totalNuevas++;

                        $this->sendEvent('log', [
                            'type' => 'success',
                            'message' =>
                                "Marcación guardada: " .
                                "{$employee->name} " .
                                "(USERID: {$userid}, " .
                                "UID: {$employee->uid})"
                        ]);


                    } catch (\Throwable $e) {

                        $totalErrores++;

                        $this->sendEvent('log', [
                            'type' => 'error',
                            'message' =>
                                "Error procesando UID {$userid}: " .
                                $e->getMessage()
                        ]);
                    }
                }


            } catch (\Throwable $e) {

                $totalErrores++;

                $this->sendEvent('log', [
                    'type' => 'error',
                    'message' =>
                        $e->getMessage()
                ]);

            } finally {

                /*
                 * El huellero admite UNA sola sesión a la vez. Si se sale de
                 * aquí sin cerrarla —excepción, error de BD, o el navegador
                 * que corta el SSE a mitad— el aparato la deja abierta y
                 * rechaza las descargas siguientes hasta que vence su
                 * temporizador interno o se reinicia.
                 *
                 * Por eso el cierre va en finally y se guía por $conectado:
                 * cerrar es obligatorio por cualquier camino de salida, pero
                 * solo si la sesión llegó a abrirse.
                 */
                if ($conectado) {
                    try {
                        $zk->disconnect();
                    } catch (\Throwable $errorCierre) {
                        // El huellero ya no responde: nada más que hacer.
                    }
                }
            }


            // =================================================
            // RESUMEN
            // =================================================

            $this->sendEvent('log', [
                'type' => 'success',
                'message' =>
                    "Sincronización de {$device->name} finalizada."
            ]);

            $this->sendEvent('log', [
                'type' => 'info',
                'message' =>
                    "Empleados nuevos: " .
                    $totalEmpleadosNuevos
            ]);

            $this->sendEvent('log', [
                'type' => 'info',
                'message' =>
                    "Marcaciones nuevas: " .
                    $totalNuevas
            ]);

            if ($totalErrores > 0) {
                $this->sendEvent('log', [
                    'type' => 'error',
                    'message' => "Errores: {$totalErrores}",
                ]);
            }


            $this->sendEvent('end', [
                'done' => true,
                'global' => false,
                'device_id' => $device->id,

                'empleados_nuevos' =>
                    $totalEmpleadosNuevos,

                'empleados_actualizados' =>
                    $totalEmpleadosActualizados,

                'nuevas' =>
                    $totalNuevas,

                'duplicadas' =>
                    $totalDuplicadas,

                'ignoradas' =>
                    $totalIgnoradas,

                'errores' =>
                    $totalErrores,
            ]);

        }, 200, [
            'Content-Type' => 'text/event-stream',
            'Cache-Control' => 'no-cache',
            'Connection' => 'keep-alive',
            'X-Accel-Buffering' => 'no',
        ]);
    }


    /**
     * ============================================================
     * ENVIAR EVENTOS SSE
     * ============================================================
     */
    /**
     * Comentario SSE (línea que empieza por ':'). El navegador lo ignora,
     * pero mantiene viva la conexión durante operaciones lentas y evita que
     * el servidor web la corte por inactividad.
     */
    private function sendHeartbeat(): void
    {
        echo ": ping\n\n";

        if (ob_get_level() > 0) {
            ob_flush();
        }

        flush();
    }

    private function sendEvent(
        string $event,
        array $data
    ): void {

        echo "event: {$event}\n";

        echo "data: " .
            json_encode(
                $data,
                JSON_UNESCAPED_UNICODE
            ) .
            "\n\n";

        if (ob_get_level() > 0) {
            ob_flush();
        }

        flush();
    }
}