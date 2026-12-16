import MainLayout from '@/Layouts/MainLayout';
import axios from 'axios';
import { Download, Search } from 'lucide-react';
import React from 'react';

type Marcacion = {
    id: number;
    cedula: string;
    empleado: string;
    area: string;
    fecha: string;
    hora: string;
    lector: string;
    ip: string | null;
};

type Area = { id: number; nombre: string };

/**
 * Consulta de marcaciones por cédula. Muestra la hora real registrada por el
 * huellero y en qué lector se marcó.
 */
export default function PorCedula({ areas = [] }: { areas?: Area[] }) {
    /*
     * Los filtros pueden venir en la URL: así el dashboard enlaza directamente
     * a "las marcaciones de hoy" (?desde=…&hasta=…) y la pantalla se abre ya
     * con el resultado, sin que haya que repetir el filtro a mano.
     */
    const paramsIniciales = React.useMemo(
        () => new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search),
        [],
    );

    const [cedula, setCedula] = React.useState(paramsIniciales.get('cedula') ?? '');
    const [areaId, setAreaId] = React.useState(paramsIniciales.get('area_id') ?? '');
    const [desde, setDesde] = React.useState(paramsIniciales.get('desde') ?? '');
    const [hasta, setHasta] = React.useState(paramsIniciales.get('hasta') ?? '');
    const [titulo, setTitulo] = React.useState<string | null>(null);
    const [marcaciones, setMarcaciones] = React.useState<Marcacion[]>([]);
    const [error, setError] = React.useState<string | null>(null);
    const [buscando, setBuscando] = React.useState(false);

    // Basta con un filtro cualquiera: cédula, área o un rango de fechas.
    const sinFiltro = !cedula.trim() && !areaId && !desde && !hasta;

    const buscar = async (e?: React.FormEvent) => {
        e?.preventDefault();
        if (sinFiltro) return;

        setBuscando(true);
        setError(null);
        setTitulo(null);
        setMarcaciones([]);

        try {
            const res = await axios.get('/marcaciones-por-cedula/buscar', {
                params: {
                    cedula: cedula.trim() || null,
                    area_id: areaId || null,
                    desde: desde || null,
                    hasta: hasta || null,
                },
            });
            setTitulo(res.data.titulo);
            setMarcaciones(res.data.marcaciones);
        } catch (err: any) {
            setError(err?.response?.data?.message ?? 'No se pudo realizar la búsqueda.');
        } finally {
            setBuscando(false);
        }
    };

    /*
     * Si la pantalla se abrió desde un enlace con filtros, se busca sola una
     * vez. Las dependencias se dejan vacías a propósito: esto es para la carga
     * inicial, no para cada cambio de filtro (de eso se encarga el botón).
     */
    const yaBuscoAlEntrar = React.useRef(false);

    React.useEffect(() => {
        if (yaBuscoAlEntrar.current) return;
        if (![...paramsIniciales.keys()].some((k) => ['cedula', 'area_id', 'desde', 'hasta'].includes(k))) return;

        yaBuscoAlEntrar.current = true;
        buscar();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // La descarga va por navegación directa para que el navegador reciba el
    // archivo en lugar de un blob en memoria.
    const exportar = () => {
        const params = new URLSearchParams();
        if (cedula.trim()) params.append('cedula', cedula.trim());
        if (areaId) params.append('area_id', areaId);
        if (desde) params.append('desde', desde);
        if (hasta) params.append('hasta', hasta);
        window.location.href = `/marcaciones-por-cedula/exportar?${params.toString()}`;
    };

    return (
        <div className="p-6">
            <h2 className="text-lg font-bold">Marcaciones por cédula</h2>
            <p className="mb-4 text-sm text-gray-600">
                Busque por cédula, por área o por rango de fechas para ver las marcaciones y el lector donde se registraron.
            </p>

            <form onSubmit={buscar} className="mb-4 flex flex-wrap items-end gap-3">
                <div>
                    <label className="block text-sm">Cédula</label>
                    <input
                        value={cedula}
                        onChange={(e) => setCedula(e.target.value)}
                        placeholder="Número de documento"
                        className="rounded border p-2"
                    />
                </div>

                <div>
                    <label className="block text-sm">Área</label>
                    <select value={areaId} onChange={(e) => setAreaId(e.target.value)} className="rounded border p-2">
                        <option value="">— Todas / ninguna —</option>
                        {areas.map((a) => (
                            <option key={a.id} value={a.id}>
                                {a.nombre}
                            </option>
                        ))}
                    </select>
                </div>

                <div>
                    <label className="block text-sm">Desde</label>
                    <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} className="rounded border p-2" />
                </div>

                <div>
                    <label className="block text-sm">Hasta</label>
                    <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} className="rounded border p-2" />
                </div>

                <button
                    type="submit"
                    disabled={sinFiltro || buscando}
                    className="flex items-center gap-2 rounded bg-[#a81c24] px-4 py-2 text-white disabled:opacity-50"
                >
                    <Search size={18} />
                    {buscando ? 'Buscando...' : 'Buscar'}
                </button>

                <button
                    type="button"
                    onClick={exportar}
                    disabled={marcaciones.length === 0}
                    className="flex items-center gap-2 rounded bg-[#95c020] px-4 py-2 text-white disabled:opacity-50"
                >
                    <Download size={18} />
                    Descargar Excel
                </button>
            </form>

            {error && <div className="mb-4 rounded bg-red-50 p-3 text-red-700">{error}</div>}

            {titulo && (
                <div className="mb-3 rounded bg-gray-50 p-3">
                    <strong>{titulo}</strong> · {marcaciones.length} marcación(es)
                </div>
            )}

            {marcaciones.length > 0 && (
                <table className="w-full text-sm">
                    <thead>
                        <tr className="border-b text-left">
                            <th className="p-2">CÉDULA</th>
                            <th className="p-2">EMPLEADO</th>
                            <th className="p-2">ÁREA</th>
                            <th className="p-2">FECHA</th>
                            <th className="p-2">HORA MARCACIÓN</th>
                            <th className="p-2">LECTOR</th>
                            <th className="p-2">IP</th>
                        </tr>
                    </thead>
                    <tbody>
                        {marcaciones.map((m) => (
                            <tr key={m.id} className="border-b">
                                <td className="p-2 font-mono">{m.cedula}</td>
                                <td className="p-2">{m.empleado}</td>
                                <td className="p-2 text-gray-600">{m.area}</td>
                                <td className="p-2">{m.fecha}</td>
                                <td className="p-2 font-mono">{m.hora}</td>
                                <td className="p-2">{m.lector}</td>
                                <td className="p-2 text-gray-500">{m.ip ?? '-'}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}

            {titulo && marcaciones.length === 0 && !error && (
                <p className="text-gray-500">Sin marcaciones en el rango seleccionado.</p>
            )}
        </div>
    );
}

PorCedula.layout = (page: React.ReactNode) => (
    <MainLayout RouteNavbar={(page as any).props.currentRouteName}>{page}</MainLayout>
);
