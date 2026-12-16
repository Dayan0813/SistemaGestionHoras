import EmployeeProfileModal from '@/Components/EmployeeProfileModal';
import MainLayout from '@/Layouts/MainLayout';
import { AlertTriangle, Bell, Calendar, Clock, Users } from 'lucide-react';
import React, { useState } from 'react';

type TipoAlerta = 'ausente' | 'fuera_de_horario' | 'dias_seguidos' | 'sobrecupo' | 'cambio_ultima_hora' | 'marcacion_sin_programacion' | 'sin_marcacion_salida';
type Severidad  = 'alta' | 'media' | 'info';

interface Alerta {
    tipo:      TipoAlerta;
    severidad: Severidad;
    fecha:     string;
    empleado:  { userid: string; name: string } | null;
    area:      string | null;
    detalle:   string;
}

const TIPO_CONFIG: Record<TipoAlerta, { label: string; icon: React.ReactNode }> = {
    ausente:            { label: 'Ausente',            icon: <Users size={14} /> },
    fuera_de_horario:   { label: 'Fuera de horario',   icon: <Clock size={14} /> },
    dias_seguidos:      { label: 'Días sin marcar',    icon: <Calendar size={14} /> },
    sobrecupo:          { label: 'Sobrecupo',          icon: <AlertTriangle size={14} /> },
    cambio_ultima_hora:          { label: 'Cambio última hora',        icon: <Bell size={14} /> },
    marcacion_sin_programacion:  { label: 'Marcación sin programación', icon: <AlertTriangle size={14} /> },
    sin_marcacion_salida:        { label: 'Sin marcación de salida',    icon: <Clock size={14} /> },
};

const SEVERIDAD_STYLE: Record<Severidad, string> = {
    alta:  'border-l-red-500 bg-red-50',
    media: 'border-l-yellow-500 bg-yellow-50',
    info:  'border-l-blue-500 bg-blue-50',
};

const SEVERIDAD_BADGE: Record<Severidad, string> = {
    alta:  'bg-red-100 text-red-700',
    media: 'bg-yellow-100 text-yellow-700',
    info:  'bg-blue-100 text-blue-700',
};

function semanaActual() {
    const hoy    = new Date();
    const lunes  = new Date(hoy);
    lunes.setDate(hoy.getDate() - ((hoy.getDay() + 6) % 7));
    const domingo = new Date(lunes);
    domingo.setDate(lunes.getDate() + 6);
    return {
        desde: lunes.toISOString().slice(0, 10),
        hasta: domingo.toISOString().slice(0, 10),
    };
}

export default function Alertas() {
    const { desde: desdeInicial, hasta: hastaInicial } = semanaActual();

    const [desde,    setDesde]    = useState(desdeInicial);
    const [hasta,    setHasta]    = useState(hastaInicial);
    const [areaId,   setAreaId]   = useState('');
    const [alertas,  setAlertas]  = useState<Alerta[]>([]);
    const [cargando, setCargando] = useState(false);
    const [error,    setError]    = useState('');
    const [buscado,  setBuscado]  = useState(false);
    const [filtroTipo, setFiltroTipo] = useState<TipoAlerta | ''>('');
    // uid del empleado cuya ficha se muestra; null = modal cerrado.
    const [profileUid, setProfileUid] = useState<string | null>(null);

    async function buscar() {
        setCargando(true);
        setError('');
        setBuscado(true);
        try {
            const params = new URLSearchParams({ fecha_desde: desde, fecha_hasta: hasta });
            if (areaId) params.append('area_id', areaId);
            const res = await fetch(`/alertas/data?${params}`, {
                headers: { 'X-Requested-With': 'XMLHttpRequest' },
            });
            if (!res.ok) throw new Error(`Error ${res.status}`);
            const json = await res.json();
            setAlertas(json.alertas ?? []);
        } catch (e: any) {
            setError(e.message ?? 'Error al cargar alertas');
        } finally {
            setCargando(false);
        }
    }

    const alertasFiltradas = filtroTipo
        ? alertas.filter(a => a.tipo === filtroTipo)
        : alertas;

    const contadores = alertas.reduce((acc, a) => {
        acc[a.tipo] = (acc[a.tipo] ?? 0) + 1;
        return acc;
    }, {} as Record<string, number>);

    return (
        <div className="mx-auto max-w-4xl space-y-6 px-4 py-8">

            {/* encabezado */}
            <header>
                <p className="mb-1 text-xs font-bold tracking-widest text-[#5e7a15] uppercase">
                    Seguimiento de asistencia
                </p>
                <h1 className="text-2xl font-semibold text-[#a81c24]">Alertas</h1>
                <p className="mt-1 text-sm text-gray-600">
                    Novedades que requieren atención del coordinador.
                </p>
            </header>

            {/* filtros */}
            <div className="flex flex-wrap items-end gap-3 rounded-xl border border-gray-200 bg-gray-50 p-4">
                <div>
                    <label className="mb-1 block text-xs font-medium text-gray-600">Desde</label>
                    <input
                        type="date"
                        value={desde}
                        onChange={e => setDesde(e.target.value)}
                        className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#a81c24]"
                    />
                </div>
                <div>
                    <label className="mb-1 block text-xs font-medium text-gray-600">Hasta</label>
                    <input
                        type="date"
                        value={hasta}
                        onChange={e => setHasta(e.target.value)}
                        className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#a81c24]"
                    />
                </div>
                <button
                    onClick={buscar}
                    disabled={cargando}
                    className="rounded-lg bg-[#a81c24] px-5 py-2 text-sm font-medium text-white hover:bg-[#8a1720] disabled:opacity-50"
                >
                    {cargando ? 'Buscando…' : 'Buscar alertas'}
                </button>
            </div>

            {/* error */}
            {error && (
                <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
            )}

            {/* contadores por tipo */}
            {alertas.length > 0 && (
                <div className="flex flex-wrap gap-2">
                    <button
                        onClick={() => setFiltroTipo('')}
                        className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                            filtroTipo === ''
                                ? 'border-gray-800 bg-gray-800 text-white'
                                : 'border-gray-300 text-gray-600 hover:bg-gray-100'
                        }`}
                    >
                        Todos ({alertas.length})
                    </button>
                    {(Object.keys(contadores) as TipoAlerta[]).map(tipo => (
                        <button
                            key={tipo}
                            onClick={() => setFiltroTipo(tipo === filtroTipo ? '' : tipo)}
                            className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                                filtroTipo === tipo
                                    ? 'border-[#a81c24] bg-[#a81c24] text-white'
                                    : 'border-gray-300 text-gray-600 hover:bg-gray-100'
                            }`}
                        >
                            {TIPO_CONFIG[tipo]?.icon}
                            <span className="ml-1">{TIPO_CONFIG[tipo]?.label} ({contadores[tipo]})</span>
                        </button>
                    ))}
                </div>
            )}

            {/* lista de alertas */}
            {buscado && !cargando && alertasFiltradas.length === 0 && (
                <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50 py-16 text-center">
                    <p className="text-sm text-gray-500">No se encontraron alertas para el período seleccionado.</p>
                </div>
            )}

            {alertasFiltradas.length > 0 && (
                <div className="space-y-2">
                    {alertasFiltradas.map((alerta, i) => (
                        <div
                            key={i}
                            className={`rounded-xl border border-l-4 p-4 ${SEVERIDAD_STYLE[alerta.severidad]}`}
                        >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="flex items-center gap-2">
                                    <span className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${SEVERIDAD_BADGE[alerta.severidad]}`}>
                                        {alerta.severidad.toUpperCase()}
                                    </span>
                                    <span className="flex items-center gap-1 text-xs font-medium text-gray-700">
                                        {TIPO_CONFIG[alerta.tipo]?.icon}
                                        <span className="ml-1">{TIPO_CONFIG[alerta.tipo]?.label}</span>
                                    </span>
                                </div>
                                <span className="text-xs text-gray-500">{alerta.fecha}</span>
                            </div>

                            <div className="mt-2 space-y-0.5">
                                {alerta.empleado && (
                                    <button
                                        type="button"
                                        onClick={() => setProfileUid(alerta.empleado!.userid)}
                                        title="Ver perfil del empleado"
                                        className="text-left text-sm font-semibold text-gray-800 underline decoration-dotted underline-offset-2 hover:text-[#a81c24]"
                                    >
                                        {alerta.empleado.name}
                                    </button>
                                )}
                                {alerta.area && (
                                    <p className="text-xs text-gray-500">Área: {alerta.area}</p>
                                )}
                                <p className="text-xs text-gray-700">{alerta.detalle}</p>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {/* estado inicial */}
            {!buscado && (
                <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-gray-300 bg-gray-50 py-16 text-center">
                    <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#a81c24]/10 text-[#a81c24]">
                        <Bell size={22} />
                    </span>
                    <p className="text-sm text-gray-500">
                        Selecciona un rango de fechas y pulsa <strong>Buscar alertas</strong>.
                    </p>
                </div>
            )}

            <EmployeeProfileModal uid={profileUid} onClose={() => setProfileUid(null)} />

        </div>
    );
}

Alertas.layout = (page: React.ReactNode) => <MainLayout RouteNavbar="alertas">{page}</MainLayout>;
