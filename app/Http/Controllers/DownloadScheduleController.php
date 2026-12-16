<?php

namespace App\Http\Controllers;

use App\Models\Device;
use App\Models\DownloadSchedule;
use App\Services\ZktecoAttendanceService;
use App\Support\DeviceReachability;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class DownloadScheduleController extends Controller
{
    public function index()
    {
        return response()->json(
            DownloadSchedule::with('device:id,name')->orderBy('hora')->get()
        );
    }

    public function store(Request $request)
    {
        $validated = $this->validar($request);

        DownloadSchedule::create($validated);

        return back()->with('success', 'Hora de descarga agregada.');
    }

    public function update(Request $request, DownloadSchedule $schedule)
    {
        $validated = $this->validar($request, $schedule->id);

        $schedule->update($validated);

        return back()->with('success', 'Hora de descarga actualizada.');
    }

    /**
     * Descarga manual, independiente de las horas programadas: se dispara
     * desde su propia pantalla y no altera el calendario.
     *
     * device_id nulo o ausente = todos los huelleros activos.
     */
    public function ejecutarManual(Request $request, ZktecoAttendanceService $service)
    {
        $validated = $request->validate([
            'device_id' => ['nullable', 'exists:devices,id'],
        ]);

        $devices = filled($validated['device_id'] ?? null)
            ? Device::where('id', $validated['device_id'])->get()
            : Device::where('State', true)->get();

        if ($devices->isEmpty()) {
            return response()->json([
                'message' => 'No hay huelleros activos para descargar.',
                'detalle' => [],
                'total' => 0,
            ], 422);
        }

        [$total, $detalle] = $this->descargar($devices, $service);

        $fallidos = collect($detalle)->where('ok', false)->pluck('device');

        return response()->json([
            'message' => "{$total} marcación(es) nueva(s)"
                . ($fallidos->isNotEmpty() ? '; sin respuesta: ' . $fallidos->implode(', ') : ''),
            'detalle' => $detalle,
            'total' => $total,
        ]);
    }

    /**
     * Descarga de los huelleros indicados. Devuelve [total, detalle].
     */
    private function descargar($devices, ZktecoAttendanceService $service): array
    {

        $total = 0;
        $detalle = [];

        foreach ($devices as $device) {
            // Sondeo corto: un huellero apagado no debe bloquear la petición.
            if (! DeviceReachability::alcanzable($device)) {
                $detalle[] = ['device' => $device->name, 'ok' => false,
                    'message' => 'Sin respuesta'];
                continue;
            }

            try {
                $nuevas = $service->sync($device);
                $total += $nuevas;
                $detalle[] = ['device' => $device->name, 'ok' => true,
                    'message' => "{$nuevas} nueva(s)"];
            } catch (\Throwable $e) {
                $detalle[] = ['device' => $device->name, 'ok' => false,
                    'message' => $e->getMessage()];
            }
        }

        return [$total, $detalle];
    }

    public function destroy(DownloadSchedule $schedule)
    {
        $schedule->delete();

        return back()->with('success', 'Hora de descarga eliminada.');
    }

    private function validar(Request $request, ?int $ignorar = null): array
    {
        return $request->validate([
            // H:i — los segundos no aportan: el planificador tiene
            // resolución de un minuto.
            'hora' => [
                'required',
                'date_format:H:i',
                Rule::unique('download_schedules')
                    ->where(fn ($q) => $q->where('device_id', $request->input('device_id')))
                    ->ignore($ignorar),
            ],
            'device_id' => ['nullable', 'exists:devices,id'],
            'activo' => ['nullable', 'boolean'],
        ]);
    }
}
