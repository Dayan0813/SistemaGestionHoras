import { Link } from '@inertiajs/react';
import axios from 'axios';
import { FileSpreadsheet, Copy, Fingerprint, Loader2, Logs, RadioReceiver, RefreshCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

interface Device {
    id: number;
    name: string;
}

interface ActivityLog {
    type: 'success' | 'error' | 'warning' | 'info';
    message: string;
    time: string;
}

export default function MarkingsRecords({ devices }: { devices: Device[] }) {
    const [logs, setLogs] = useState<ActivityLog[]>([]);
    const [deviceId, setDeviceId] = useState<number | null>(null);

    // Gestión de huellas: registrar fichas y copiar huellas entre huelleros.
    // Van aquí porque son operaciones sobre los dispositivos, no sobre la
    // ficha administrativa del empleado.
    const [bulkLoading, setBulkLoading] = useState<'push' | 'propagar' | null>(null);

    const pushLog = (type: ActivityLog['type'], message: string) => {
        setLogs((prev) => [
            ...prev,
            { type, message, time: new Date().toLocaleTimeString() },
        ]);
    };

    const runBulk = async (accion: 'push' | 'propagar') => {
        setBulkLoading(accion);

        const ruta = accion === 'push'
            ? '/empleados/sync-huellero-todos'
            : '/empleados/propagar-huellas-todos';

        pushLog('info', accion === 'push'
            ? 'Registrando empleados en los huelleros...'
            : 'Sincronizando huellas entre huelleros...');

        try {
            const res = await axios.post(ruta);

            pushLog(res.data.success ? 'success' : 'warning', res.data.message);

            // Detallar sólo lo que requiere atención.
            (res.data.detalle ?? []).forEach((d: any) => {
                if (d.estado === 'error' || d.success === false) {
                    pushLog('error', `${d.empleado}: ${d.message}`);
                } else if (d.estado === 'sin_enrolar') {
                    pushLog('warning', `${d.empleado}: pendiente de enrolar el dedo`);
                }
            });
        } catch (e: any) {
            pushLog('error', e.response?.data?.message ?? 'Error al ejecutar la acción');
        } finally {
            setBulkLoading(null);
        }
    };
    const eventSourceRef = useRef<EventSource | null>(null);

    // Cierra el stream si el usuario sale de la página con una sincronización
    // en curso — antes la conexión quedaba abierta indefinidamente.
    useEffect(() => {
        return () => {
            eventSourceRef.current?.close();
        };
    }, []);

    const startStream = (url: string) => {
        setLogs([]);

        eventSourceRef.current?.close();
        const source = new EventSource(url);
        eventSourceRef.current = source;

        source.addEventListener('log', (e: any) => {
            const data = JSON.parse(e.data);

            setLogs((prev) => [
                {
                    type: data.type,
                    message: data.message,
                    time: new Date().toLocaleTimeString(),
                },
                ...prev,
            ]);
        });

        source.addEventListener('end', () => {
            source.close();
        });

        source.onerror = () => {
            setLogs((prev) => [
                {
                    type: 'error',
                    message: 'Se perdió la conexión con el servidor de sincronización.',
                    time: new Date().toLocaleTimeString(),
                },
                ...prev,
            ]);
            source.close();
        };
    };

    return (
        <div className="space-y-4">
            <div className='flex gap-2 items-center'>
            <Logs/>
            <h2 className="font-bold text-lg">Registro de Actividad ZKTECO</h2>
            </div>
            <p className='-mt-5'>Aqui se muestra el registro de actividad a la hora de la sincronizacion de marcaciones</p>

            {/* LOGS */}
            <div className="h-72 space-y-2 overflow-y-auto rounded border border-[#a81c24] p-3">
                {logs.map((log, i) => (
                    <div
                        key={i}
                        className={`flex justify-between rounded p-3 ${
                            log.type === 'success'
                                ? 'bg-green-50 text-green-700'
                                : log.type === 'error'
                                  ? 'bg-red-50 text-red-700'
                                  : log.type === 'warning'
                                    ? 'bg-yellow-50 text-yellow-700'
                                    : 'bg-gray-50 text-gray-700'
                        }`}
                    >
                        <span>{log.message}</span>
                        {/* Hora en que se recibió el mensaje, NO la hora de la
                            marcación: esa va dentro del propio mensaje. */}
                        <span className="text-xs whitespace-nowrap opacity-60" title="Hora de este registro de actividad">
                            registrado {log.time}
                        </span>
                    </div>
                ))}
            </div>

            {/* ACCESO A LA CONSULTA POR CÉDULA */}
            <Link
                href="/marcaciones-por-cedula"
                className="flex w-full items-center justify-center gap-2 rounded border border-[#95c020] py-3 font-bold text-[#95c020] hover:bg-[#f4f9e8]"
            >
                <FileSpreadsheet />
                <span>Buscar marcaciones por cédula y descargar Excel</span>
            </Link>

            {/* BOTÓN GLOBAL */}
            <button
                onClick={() => startStream('/marking')}
                className="flex w-full items-center justify-center gap-2 rounded bg-[#a81c24] py-3 text-white font-bold border border-[#a81c24] hover:bg-[#de242f] cursor-pointer"
            >
                <RefreshCcw />
                <span>Sincronizacion Global</span>
            </button>

            <div className='grid grid-cols-1 md:grid-cols-2 gap-4'>
                {/* SELECT */}
                <select className="w-full rounded border p-2" onChange={(e) => setDeviceId(Number(e.target.value))} defaultValue="">
                    <option value="" disabled>
                        Seleccionar dispositivo
                    </option>
                    {devices.map((device) => (
                        <option key={device.id} value={device.id}>
                            {device.name}
                        </option>
                    ))}
                </select>

                {/* BOTÓN INDIVIDUAL */}
                <button
                    disabled={!deviceId}
                    onClick={() => startStream(`/marking/only/${deviceId}`)}
                    className="flex w-full items-center justify-center gap-2 rounded border py-3 bg-[#95c020] text-white"
                >
                    <RadioReceiver />
                    <span>Sincronización Unica</span>
                </button>
            </div>

            {/* GESTIÓN DE HUELLAS */}
            <div className="space-y-3 rounded border border-gray-200 p-4">
                <div className="flex items-center gap-2">
                    <Fingerprint size={20} />
                    <h2 className="text-lg font-bold">Gestión de huellas</h2>
                </div>
                <p className="-mt-1 text-sm text-gray-600">
                    Registra a los empleados en los huelleros y copia las huellas ya
                    enroladas al resto de dispositivos, para que puedan marcar en cualquiera.
                </p>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <button
                        onClick={() => runBulk('push')}
                        disabled={bulkLoading !== null}
                        title="Envía al huellero la ficha de todos los empleados que aún no la tienen"
                        className="flex w-full items-center justify-center gap-2 rounded border border-purple-600 py-3 font-bold text-purple-600 hover:bg-purple-600 hover:text-white disabled:opacity-50"
                    >
                        {bulkLoading === 'push'
                            ? <Loader2 className="animate-spin" />
                            : <Fingerprint />}
                        <span>Registrar todos en huellero</span>
                    </button>

                    <button
                        onClick={() => runBulk('propagar')}
                        disabled={bulkLoading !== null}
                        title="Copia a los demás huelleros las huellas de quienes ya enrolaron su dedo"
                        className="flex w-full items-center justify-center gap-2 rounded border border-amber-600 py-3 font-bold text-amber-600 hover:bg-amber-600 hover:text-white disabled:opacity-50"
                    >
                        {bulkLoading === 'propagar'
                            ? <Loader2 className="animate-spin" />
                            : <Copy />}
                        <span>Sincronizar huellas</span>
                    </button>
                </div>
            </div>
        </div>
    );
}
