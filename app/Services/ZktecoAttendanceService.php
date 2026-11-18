<?php

namespace App\Services;

use App\Models\Device;
use App\Models\Employee;
use App\Models\MarkingLog;
use Carbon\Carbon;
use Illuminate\Support\Facades\Log;
use Jmrashed\Zkteco\Lib\ZKTeco;

class ZktecoAttendanceService
{
    public function sync(Device $device): int
    {
        $zk = new ZKTeco($device->ip, $device->port);

        try {

            if (!$zk->connect()) {
                throw new \Exception(
                    "No se pudo conectar al huellero {$device->ip}:{$device->port}"
                );
            }

            // Sincronizar empleados antes de marcaciones
            $this->syncEmployees($zk, $device);

            $attendance = $zk->getAttendance();

            $saved = 0;

            foreach ($attendance as $mark) {

                if (empty($mark['id']) || empty($mark['timestamp'])) {
                    continue;
                }

                // ID del empleado que entrega el huellero
                $userid = (string) $mark['id'];

                // Buscar únicamente empleados existentes
                $employee = Employee::where('userid', $userid)->first();

                // Si el empleado NO existe, ignorar la marcación
                if (!$employee) {
                    Log::info(
                        "Marcación ignorada. Empleado no registrado: {$userid}"
                    );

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

            $zk->disconnect();

            return $saved;

        } catch (\Throwable $e) {

            try {
                $zk->disconnect();
            } catch (\Throwable $disconnectError) {
                // Ignorar error de desconexión
            }

            Log::error('Error sincronizando huellero', [
                'device_id' => $device->id,
                'ip' => $device->ip,
                'error' => $e->getMessage(),
            ]);

            throw $e;
        }
    }

    private function syncEmployees(ZKTeco $zk, Device $device): void
    {
        $users = $zk->getUser();

        foreach ($users as $user) {

            try {

                $deviceUid = $user['uid'] ?? null;
                $userid = isset($user['userid']) ? trim((string) $user['userid']) : '';
                $name = isset($user['name']) ? trim((string) $user['name']) : '';
                $cardno = isset($user['cardno']) ? trim((string) $user['cardno']) : null;

                if ($deviceUid === null || $userid === '') {
                    continue;
                }

                if ($name === '') {
                    $name = 'Empleado ' . $userid;
                }

                $employee = Employee::where('userid', $userid)->first();

                if (!$employee) {

                    $employeeByUid = Employee::where('uid', $deviceUid)->first();

                    if ($employeeByUid) {
                        $employeeByUid->update([
                            'userid' => $userid,
                            'name' => $name,
                            'cardno' => $cardno,
                            'dispositivo' => $device->id,
                        ]);
                    } else {
                        Employee::create([
                            'uid' => $deviceUid,
                            'userid' => $userid,
                            'name' => $name,
                            'cardno' => $cardno,
                            'estado' => 'Activo',
                            'dispositivo' => $device->id,
                            'documentos' => null,
                            'horario' => null,
                            'empresa' => null,
                            'cargo_id' => null,
                            'dependencia' => null,
                            'centrocosto' => null,
                            'area_id' => null,
                            'contrato_id' => null,
                        ]);
                    }

                } else {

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
                    }
                }

            } catch (\Throwable $e) {
                Log::warning('Error sincronizando empleado desde huellero', [
                    'device_id' => $device->id,
                    'error' => $e->getMessage(),
                ]);
            }
        }
    }
}