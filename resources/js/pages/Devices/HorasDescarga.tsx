import { router } from '@inertiajs/react';
import axios from 'axios';
import { Plus, Trash2 } from 'lucide-react';
import React from 'react';

type Device = { id: number; name: string };

type Horario = {
    id: number;
    hora: string;
    activo: boolean;
    device_id: number | null;
    device?: { id: number; name: string } | null;
    ultima_ejecucion: string | null;
    ultimo_resultado: string | null;
};

/**
 * Programación de descarga: horas concretas a las que el sistema baja las
 * marcaciones por su cuenta, en lugar de depender de un intervalo fijo.
 */
export default function HorasDescarga({ devices }: { devices: Device[] }) {
    const [horarios, setHorarios] = React.useState<Horario[]>([]);
    const [hora, setHora] = React.useState('');
    const [deviceId, setDeviceId] = React.useState<string>('');
    const [error, setError] = React.useState<string | null>(null);
    const [cargando, setCargando] = React.useState(false);

    const cargar = React.useCallback(async () => {
        const res = await axios.get('/horas-descarga');
        setHorarios(res.data);
    }, []);

    React.useEffect(() => {
        cargar();
    }, [cargar]);

    const agregar = async () => {
        if (!hora) return;
        setCargando(true);
        setError(null);

        try {
            await axios.post('/horas-descarga', {
                hora,
                device_id: deviceId === '' ? null : Number(deviceId),
                activo: true,
            });
            setHora('');
            await cargar();
            router.reload({ only: ['devices'] });
        } catch (e: any) {
            const errores = e?.response?.data?.errors;
            setError(errores?.hora?.[0] ?? 'No se pudo agregar la hora.');
        } finally {
            setCargando(false);
        }
    };

    const alternarActivo = async (h: Horario) => {
        await axios.put(`/horas-descarga/${h.id}`, {
            hora: h.hora.slice(0, 5),
            device_id: h.device_id,
            activo: !h.activo,
        });
        await cargar();
    };

    const eliminar = async (h: Horario) => {
        if (!window.confirm(`¿Eliminar la descarga de las ${h.hora.slice(0, 5)}?`)) return;
        await axios.delete(`/horas-descarga/${h.id}`);
        await cargar();
    };

    return (
        <div className="space-y-3 rounded border border-gray-200 p-4">
            <div>
                <h3 className="font-bold">Programación de Descarga</h3>
                <p className="text-sm text-gray-600">
                    A estas horas el sistema descarga las marcaciones automáticamente.
                </p>
            </div>

            {/* ALTA */}
            <div className="flex flex-wrap items-center gap-2">
                <input
                    type="time"
                    value={hora}
                    onChange={(e) => setHora(e.target.value)}
                    className="rounded border p-2"
                />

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
                    onClick={agregar}
                    disabled={!hora || cargando}
                    className="flex items-center gap-2 rounded bg-[#95c020] px-4 py-2 text-white disabled:opacity-50"
                >
                    <Plus size={18} />
                    Agregar
                </button>
            </div>

            {error && <p className="text-sm text-red-600">{error}</p>}

            {/* TABLA */}
            <table className="w-full text-sm">
                <thead>
                    <tr className="border-b text-left">
                        <th className="p-2">COD</th>
                        <th className="p-2">HORA DESCARGA</th>
                        <th className="p-2">HUELLERO</th>
                        <th className="p-2">ÚLTIMA EJECUCIÓN</th>
                        <th className="p-2">ESTADO</th>
                        <th className="p-2"></th>
                    </tr>
                </thead>
                <tbody>
                    {horarios.map((h) => (
                        <tr key={h.id} className="border-b">
                            <td className="p-2">{h.id}</td>
                            <td className="p-2 font-mono">{h.hora.slice(0, 5)}</td>
                            <td className="p-2">{h.device?.name ?? 'Todos'}</td>
                            <td className="p-2 text-gray-600">
                                {h.ultima_ejecucion
                                    ? `${new Date(h.ultima_ejecucion).toLocaleString()} — ${h.ultimo_resultado ?? ''}`
                                    : 'Nunca'}
                            </td>
                            <td className="p-2">
                                <button
                                    onClick={() => alternarActivo(h)}
                                    className={h.activo ? 'text-green-700' : 'text-gray-400'}
                                >
                                    {h.activo ? 'Activa' : 'Inactiva'}
                                </button>
                            </td>
                            <td className="p-2">
                                <button onClick={() => eliminar(h)} className="text-red-600">
                                    <Trash2 size={16} />
                                </button>
                            </td>
                        </tr>
                    ))}

                    {horarios.length === 0 && (
                        <tr>
                            <td colSpan={6} className="p-3 text-center text-gray-500">
                                Sin horas programadas.
                            </td>
                        </tr>
                    )}
                </tbody>
            </table>
        </div>
    );
}
