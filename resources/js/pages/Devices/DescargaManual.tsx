import axios from 'axios';
import { CloudDownload } from 'lucide-react';
import React from 'react';

type Device = { id: number; name: string };

type Resultado = { device: string; ok: boolean; message: string };

/**
 * Descarga manual: independiente del calendario de horas programadas.
 * Sirve para traer las marcaciones en el momento, sin tocar ni alterar
 * las horas configuradas.
 */
export default function DescargaManual({ devices }: { devices: Device[] }) {
    const [deviceId, setDeviceId] = React.useState('');
    const [descargando, setDescargando] = React.useState(false);
    const [resumen, setResumen] = React.useState<string | null>(null);
    const [detalle, setDetalle] = React.useState<Resultado[]>([]);
    const [error, setError] = React.useState<string | null>(null);

    const descargar = async () => {
        setDescargando(true);
        setError(null);
        setResumen(null);
        setDetalle([]);

        try {
            const res = await axios.post('/descarga-manual', {
                device_id: deviceId === '' ? null : Number(deviceId),
            });
            setResumen(res.data.message);
            setDetalle(res.data.detalle ?? []);
        } catch (e: any) {
            setError(e?.response?.data?.message ?? 'No se pudo completar la descarga.');
            setDetalle(e?.response?.data?.detalle ?? []);
        } finally {
            setDescargando(false);
        }
    };

    return (
        <div className="space-y-3 rounded border border-gray-200 p-4">
            <div>
                <h3 className="font-bold">Descarga manual</h3>
                <p className="text-sm text-gray-600">
                    Trae las marcaciones ahora mismo, sin esperar a las horas programadas.
                </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
                <select
                    value={deviceId}
                    onChange={(e) => setDeviceId(e.target.value)}
                    className="rounded border p-2"
                >
                    <option value="">Todos los huelleros activos</option>
                    {devices.map((d) => (
                        <option key={d.id} value={d.id}>
                            {d.name}
                        </option>
                    ))}
                </select>

                <button
                    onClick={descargar}
                    disabled={descargando}
                    className="flex items-center gap-2 rounded bg-[#a81c24] px-4 py-2 font-bold text-white disabled:opacity-50"
                >
                    <CloudDownload size={18} />
                    {descargando ? 'Descargando...' : 'Descargar ahora'}
                </button>
            </div>

            {error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{error}</p>}
            {resumen && <p className="rounded bg-green-50 p-2 text-sm text-green-700">{resumen}</p>}

            {detalle.length > 0 && (
                <ul className="space-y-1 text-sm">
                    {detalle.map((d, i) => (
                        <li key={i} className={d.ok ? 'text-green-700' : 'text-red-600'}>
                            {d.ok ? '✓' : '✕'} {d.device}: {d.message}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
