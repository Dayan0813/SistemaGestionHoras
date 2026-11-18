<?php

namespace App\Http\Controllers;

use App\Models\Device;
use App\Models\Employee;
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

            $usadosUids     = [];
            $usadosUserids  = [];
            try {
                $users = $zk->getUser();
                foreach ($users as $user) {
                    if (!empty($user['uid']))    $usadosUids[]    = (int) $user['uid'];
                    if (!empty($user['userid'])) $usadosUserids[] = (int) $user['userid'];
                }
            } catch (\Throwable $e) {
                // continuar sin datos del dispositivo
            }

            if ($uidFinal === null) {
                // El uid (slot de memoria) y el userid deben ser ambos únicos en el dispositivo
                $ocupadosUids    = array_unique(array_merge($usadosBd, $usadosUids));
                $ocupadosUserids = array_unique($usadosUserids);

                $uid = 1;
                while (in_array($uid, $ocupadosUids) || in_array($uid, $ocupadosUserids)) {
                    $uid++;
                }
                $uidFinal = $uid;
                $employee->update(['zk_uid' => $uidFinal]);
                $employee->refresh();
            }

            $uid    = $uidFinal;
            $userid = (string) $uid;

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
}
