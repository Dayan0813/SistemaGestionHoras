import MainLayout from '@/Layouts/MainLayout';
import { ChevronLeft, ChevronRight, Loader2, X } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';

// ── tipos ─────────────────────────────────────────────────────────────────────

interface Empleado {
    uid: string;
    nombres: string;
    apellidos: string;
    name?: string;
    area_id?: number | null;
    contrato?: { id: number; name: string } | null;
}

interface Area {
    id: number;
    nombre: string;
}

interface Turno {
    entrada: string;
    salida: string;
    shift_type: 'D' | 'N';
}

interface Sesion {
    entrada: string;
    salida: string;
}

interface DiaCalendario {
    fecha: string;
    dia_semana: number;
    turno: Turno | null;
    marcaciones: string[];
    sesiones: Sesion[];
    estado: 'Sin programación' | 'Marcación sin turno' | 'Ausente' | 'Incompleto' | 'Cumplido';
}

interface SwapInfo {
    fecha: string;
    tipo: 'cedido' | 'cubierto';
    con: string;
    notes: string | null;
}

interface Props {
    employees: Empleado[];
    areas: Area[];
}

// ── colores por estado ────────────────────────────────────────────────────────

const ESTADO_STYLE: Record<string, string> = {
    'Cumplido':           'bg-green-100 text-green-800 border-green-200',
    'Incompleto':         'bg-yellow-100 text-yellow-800 border-yellow-200',
    'Ausente':            'bg-red-100 text-red-800 border-red-200',
    'Marcación sin turno':'bg-blue-100 text-blue-800 border-blue-200',
    'Sin programación':   'bg-gray-100 text-gray-500 border-gray-200',
};

const DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

// ── helpers ───────────────────────────────────────────────────────────────────

function mesActual() {
    const hoy = new Date();
    return {
        desde: `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-01`,
        hasta: new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0)
            .toISOString()
            .slice(0, 10),
    };
}

function labelMes(desde: string) {
    const [y, m] = desde.split('-');
    return new Date(Number(y), Number(m) - 1, 1).toLocaleDateString('es-CO', {
        month: 'long',
        year: 'numeric',
    });
}

function desplazarMes(desde: string, delta: number) {
    const [y, m] = desde.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    const fin = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    return {
        desde: d.toISOString().slice(0, 10),
        hasta: fin.toISOString().slice(0, 10),
    };
}

// ── componente ────────────────────────────────────────────────────────────────

function esTemporal(e: Empleado) {
    return e.contrato?.name?.toLowerCase().includes('temporal') ?? false;
}

export default function CalendarioVsMarcaciones({ employees, areas }: Props) {
    const { desde: desdeInicial, hasta: hastaInicial } = mesActual();

    const [areaFiltro, setAreaFiltro]       = useState('');
    const [tipoEmpleado, setTipoEmpleado]   = useState<'todos' | 'fijos' | 'temporales'>('todos');
    const [empleadoUid, setEmpleadoUid]     = useState('');
    const [desde, setDesde]                 = useState(desdeInicial);
    const [hasta, setHasta]                 = useState(hastaInicial);

    // búsqueda de empleado
    const [busqueda, setBusqueda]           = useState('');
    const [mostrarSugerencias, setMostrarSugerencias] = useState(false);
    const busquedaRef                       = useRef<HTMLDivElement>(null);

    const empleadosFiltrados = employees
        .filter(e => !areaFiltro || String(e.area_id) === areaFiltro)
        .filter(e => {
            if (tipoEmpleado === 'fijos') return !esTemporal(e);
            if (tipoEmpleado === 'temporales') return esTemporal(e);
            return true;
        });

    // Mostrar sugerencias cuando no hay empleado seleccionado
    // Si hay texto filtra por nombre/uid, si no hay texto muestra todos
    const sugerencias = !empleadoUid && mostrarSugerencias
        ? empleadosFiltrados.filter(e => {
            if (!busqueda.trim()) return true;
            const nombre = `${e.nombres ?? ''} ${e.apellidos ?? ''}`.toLowerCase();
            const uid = (e.uid ?? '').toLowerCase();
            const q = busqueda.toLowerCase();
            return nombre.includes(q) || uid.includes(q);
          }).slice(0, 15)
        : [];

    function seleccionarEmpleado(emp: Empleado) {
        const nombre = `${emp.nombres ?? ''} ${emp.apellidos ?? ''}`.trim();
        setEmpleadoUid(emp.uid);
        setBusqueda(nombre);
        setMostrarSugerencias(false);
    }

    function limpiarEmpleado() {
        setEmpleadoUid('');
        setBusqueda('');
        setMostrarSugerencias(false);
    }

    // cerrar sugerencias al hacer clic fuera
    useEffect(() => {
        function handler(ev: MouseEvent) {
            if (busquedaRef.current && !busquedaRef.current.contains(ev.target as Node)) {
                setMostrarSugerencias(false);
            }
        }
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, []);
    const [dias, setDias]               = useState<DiaCalendario[]>([]);
    const [swaps, setSwaps]             = useState<SwapInfo[]>([]);
    const [cargando, setCargando]       = useState(false);
    const [error, setError]             = useState('');

    useEffect(() => {
        if (!empleadoUid) return;
        cargar();
    }, [empleadoUid, desde]);

    async function cargar() {
        setCargando(true);
        setError('');
        try {
            const params = new URLSearchParams({ empleado_uid: empleadoUid, desde, hasta });
            const [resDias, resSwaps] = await Promise.all([
                fetch(`/calendario-marcaciones/data?${params}`, {
                    headers: { 'X-Requested-With': 'XMLHttpRequest' },
                }),
                fetch(`/calendario-marcaciones/swaps?uid=${encodeURIComponent(empleadoUid)}&desde=${desde}&hasta=${hasta}`, {
                    headers: { 'X-Requested-With': 'XMLHttpRequest' },
                }),
            ]);
            if (!resDias.ok) throw new Error(`Error ${resDias.status}`);
            const jsonDias  = await resDias.json();
            const jsonSwaps = resSwaps.ok ? await resSwaps.json() : { swaps: [] };
            setDias(jsonDias.dias ?? []);
            setSwaps(jsonSwaps.swaps ?? []);
        } catch (e: any) {
            setError(e.message ?? 'Error al cargar datos');
        } finally {
            setCargando(false);
        }
    }

    function cambiarMes(delta: number) {
        const { desde: d, hasta: h } = desplazarMes(desde, delta);
        setDesde(d);
        setHasta(h);
    }

    // agrupar días en semanas (filas de 7)
    const semanas: (DiaCalendario | null)[][] = [];
    if (dias.length) {
        const primerDia = dias[0].dia_semana; // 1=Lun
        const fila: (DiaCalendario | null)[] = Array(primerDia - 1).fill(null);
        dias.forEach((d) => {
            fila.push(d);
            if (fila.length === 7) {
                semanas.push([...fila]);
                fila.length = 0;
            }
        });
        if (fila.length) {
            while (fila.length < 7) fila.push(null);
            semanas.push(fila);
        }
    }

    return (
        <div className="mx-auto max-w-5xl space-y-6 px-4 py-8">
            {/* encabezado */}
            <header>
                <p className="mb-1 text-xs font-bold tracking-widest text-[#5e7a15] uppercase">
                    Comparación de asistencia
                </p>
                <h1 className="text-2xl font-semibold text-[#a81c24]">Calendario vs. Marcaciones</h1>
                <p className="mt-1 text-sm text-gray-600">
                    Compara el turno programado de un empleado contra lo que realmente marcó.
                </p>
            </header>

            {/* controles */}
            <div className="flex flex-wrap items-end gap-4">
                <div className="min-w-[200px]">
                    <label className="mb-1 block text-xs font-medium text-gray-700">Área</label>
                    <select
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#a81c24]"
                        value={areaFiltro}
                        onChange={(e) => {
                            setAreaFiltro(e.target.value);
                            setEmpleadoUid('');
                        }}
                    >
                        <option value="">Todas las áreas</option>
                        {areas.map((a) => (
                            <option key={a.id} value={String(a.id)}>{a.nombre}</option>
                        ))}
                    </select>
                </div>

                <div className="min-w-[180px]">
                    <label className="mb-1 block text-xs font-medium text-gray-700">Tipo de empleado</label>
                    <select
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#a81c24]"
                        value={tipoEmpleado}
                        onChange={(e) => {
                            setTipoEmpleado(e.target.value as 'todos' | 'fijos' | 'temporales');
                            setEmpleadoUid('');
                        }}
                    >
                        <option value="todos">Todos</option>
                        <option value="fijos">Solo fijos</option>
                        <option value="temporales">Solo temporales</option>
                    </select>
                </div>

                <div className="flex-1 min-w-[220px] relative" ref={busquedaRef}>
                    <label className="mb-1 block text-xs font-medium text-gray-700">Empleado</label>
                    <div className="relative">
                        <input
                            type="text"
                            className="w-full rounded-lg border border-gray-300 px-3 py-2 pr-8 text-sm focus:outline-none focus:ring-2 focus:ring-[#a81c24]"
                            placeholder="Buscar por nombre o UID…"
                            value={busqueda}
                            onChange={(e) => {
                                const val = e.target.value;
                                setBusqueda(val);
                                if (empleadoUid) setEmpleadoUid('');
                                setMostrarSugerencias(true);
                            }}
                            onFocus={() => setMostrarSugerencias(true)}
                            autoComplete="off"
                        />
                        {busqueda && (
                            <button
                                onClick={limpiarEmpleado}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                            >
                                <X size={14} />
                            </button>
                        )}
                    </div>

                    {mostrarSugerencias && sugerencias.length > 0 && (
                        <ul className="absolute z-20 mt-1 w-full rounded-lg border border-gray-200 bg-white shadow-lg max-h-56 overflow-y-auto">
                            {sugerencias.map((e) => (
                                <li
                                    key={e.uid}
                                    onMouseDown={() => seleccionarEmpleado(e)}
                                    className="cursor-pointer px-3 py-2 text-sm hover:bg-[#a81c24] hover:text-white"
                                >
                                    <span className="font-medium">{`${e.nombres ?? ''} ${e.apellidos ?? ''}`.trim()}</span>
                                    <span className="ml-2 text-xs opacity-60">{e.uid}</span>
                                </li>
                            ))}
                        </ul>
                    )}

                    {mostrarSugerencias && !empleadoUid && busqueda.trim().length >= 1 && sugerencias.length === 0 && (
                        <div className="absolute z-20 mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-500 shadow-lg">
                            Sin resultados
                        </div>
                    )}
                </div>

                {/* navegación de mes */}
                <div className="flex items-center gap-2">
                    <button
                        onClick={() => cambiarMes(-1)}
                        className="rounded-lg border border-gray-300 p-2 hover:bg-gray-100"
                    >
                        <ChevronLeft size={16} />
                    </button>
                    <span className="min-w-[140px] text-center text-sm font-medium capitalize">
                        {labelMes(desde)}
                    </span>
                    <button
                        onClick={() => cambiarMes(1)}
                        className="rounded-lg border border-gray-300 p-2 hover:bg-gray-100"
                    >
                        <ChevronRight size={16} />
                    </button>
                </div>
            </div>

            {/* leyenda */}
            <div className="flex flex-wrap gap-2 text-xs">
                {Object.entries(ESTADO_STYLE).map(([estado, cls]) => (
                    <span key={estado} className={`rounded-full border px-2 py-0.5 ${cls}`}>
                        {estado}
                    </span>
                ))}
                <span className="rounded-full border border-orange-300 bg-orange-100 px-2 py-0.5 text-orange-700">
                    ↔ Cedió turno
                </span>
                <span className="rounded-full border border-purple-300 bg-purple-100 px-2 py-0.5 text-purple-700">
                    ↔ Cubrió turno
                </span>
            </div>

            {/* contenido */}
            {!empleadoUid && (
                <p className="rounded-xl border border-dashed border-gray-300 bg-gray-50 py-16 text-center text-sm text-gray-500">
                    Selecciona un empleado para ver su calendario.
                </p>
            )}

            {empleadoUid && cargando && (
                <div className="flex justify-center py-16">
                    <Loader2 className="animate-spin text-[#a81c24]" size={32} />
                </div>
            )}

            {empleadoUid && !cargando && error && (
                <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
            )}

            {empleadoUid && !cargando && !error && dias.length > 0 && (
                <div className="overflow-x-auto rounded-xl border border-gray-200">
                    <table className="w-full text-sm">
                        <thead>
                            <tr className="bg-gray-50">
                                {DIAS.map((d) => (
                                    <th key={d} className="px-2 py-2 text-center text-xs font-semibold text-gray-500">
                                        {d}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {semanas.map((semana, si) => (
                                <tr key={si} className="border-t border-gray-100">
                                    {semana.map((dia, di) => (
                                        <td
                                            key={di}
                                            className="align-top p-1"
                                            style={{ minWidth: 110, verticalAlign: 'top' }}
                                        >
                                            {dia ? (() => {
                                                const swap = swaps.find(s => s.fecha === dia.fecha);
                                                return (
                                                <div
                                                    className={`rounded-lg border p-2 h-full ${ESTADO_STYLE[dia.estado]}`}
                                                >
                                                    <p className="font-semibold text-xs mb-1">
                                                        {dia.fecha.slice(8)}
                                                    </p>

                                                    {dia.turno && (
                                                        <p className="text-[10px] opacity-75">
                                                            {dia.turno.entrada} – {dia.turno.salida}
                                                            <span className="ml-1 font-bold">{dia.turno.shift_type}</span>
                                                        </p>
                                                    )}

                                                    {dia.marcaciones.length > 0 && (
                                                        <ul className="mt-1 space-y-0.5">
                                                            {dia.marcaciones.map((m, i) => (
                                                                <li key={i} className="text-[10px] font-mono">
                                                                    {m.slice(0, 5)}
                                                                </li>
                                                            ))}
                                                        </ul>
                                                    )}

                                                    <p className="mt-1 text-[10px] font-semibold">{dia.estado}</p>

                                                    {swap && (
                                                        <div
                                                            title={swap.notes ?? undefined}
                                                            className={`mt-1 rounded px-1 py-0.5 text-[9px] font-semibold leading-tight ${
                                                                swap.tipo === 'cedido'
                                                                    ? 'bg-orange-100 text-orange-700 border border-orange-300'
                                                                    : 'bg-purple-100 text-purple-700 border border-purple-300'
                                                            }`}
                                                        >
                                                            {swap.tipo === 'cedido' ? '↔ Cedió turno' : '↔ Cubrió turno'}
                                                            <span className="block opacity-75 truncate">{swap.con}</span>
                                                        </div>
                                                    )}
                                                </div>
                                                );
                                            })() : (
                                                <div className="h-full" />
                                            )}
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {empleadoUid && !cargando && !error && dias.length === 0 && (
                <p className="rounded-xl border border-dashed border-gray-300 bg-gray-50 py-16 text-center text-sm text-gray-500">
                    No hay datos para este período.
                </p>
            )}
        </div>
    );
}

CalendarioVsMarcaciones.layout = (page: React.ReactNode) => (
    <MainLayout RouteNavbar="calendario-marcaciones">{page}</MainLayout>
);
