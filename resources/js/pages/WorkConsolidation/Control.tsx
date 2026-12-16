import MainLayout from '@/Layouts/MainLayout';
import { usePage } from '@inertiajs/react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Filter, Search, X } from 'lucide-react';
import axios from 'axios';
import { useEffect, useMemo, useState } from 'react';

// ─── Constante configurable ───────────────────────────────────────────────────
const LIMITE_HORAS_SEMANAL = 42;

// ─── Tipos ───────────────────────────────────────────────────────────────────

type Estado = 'trabajo' | 'trabajo_sin_prog' | 'ausente' | 'novedad' | 'descanso' | 'incompleto';

interface DayBreakdown {
    scheduled: {
        scheduled_start?: string;
        scheduled_end?: string;
        calendar?: { hora_entrada?: string; hora_salida?: string };
    } | null;
    scheduled_hours: number;
    sessions: { worked_start: string; worked_end: string }[];
    hours: Record<string, number>;
    absent?: boolean | number;
}

interface Consolidado {
    id: number;
    employee_uid: string;
    employee_name: string;
    employee_area_id: number | null;
    subareas: string[];
    es_temporal: boolean;
    week_start: string;
    week_end: string;
    scheduled_hours: number;
    hours: Record<string, number>;
    extra_hours: number;
    total_hours: number;
    payload: Record<string, DayBreakdown> | null;
}

interface Area { id: number; nombre: string; grupo: string; }

type OrdenKey = 'nombre' | 'mas_horas' | 'menos_horas' | 'mas_extras' | 'menos_extras';

// ─── Helpers ─────────────────────────────────────────────────────────────────

const DIAS_LARGO  = ['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'];
const DIAS_CORTO  = ['dom','lun','mar','mié','jue','vie','sáb'];
const MESES_CORTO = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];

const fmtHora  = (iso?: string) => iso ? iso.slice(11, 16) : '—';
const fmtChip  = (fecha: string) => {
    const d = new Date(`${fecha}T00:00:00`);
    return `${DIAS_CORTO[d.getDay()]} ${d.getDate()}`;
};
const fmtFechaCorta = (s: string) => {
    const p = s.split('T')[0].split('-');
    return `${p[2]}/${p[1]}/${p[0]}`;
};

function totalHorasDay(d: DayBreakdown) {
    return Object.values(d.hours ?? {}).reduce((s, v) => s + v, 0);
}

function clasificar(d: DayBreakdown): Estado {
    const tieneSesiones = (d.sessions ?? []).length > 0;
    const totalH = totalHorasDay(d);
    if (d.absent)                                                 return 'novedad';
    if (!d.scheduled && tieneSesiones)                           return 'trabajo_sin_prog';
    if (!d.scheduled)                                            return 'descanso';
    if (d.scheduled && !tieneSesiones && d.scheduled_hours > 0)  return 'ausente';
    if (d.scheduled && tieneSesiones && totalH > 0)              return 'trabajo';
    if (d.scheduled && tieneSesiones && totalH === 0)            return 'incompleto';
    return 'descanso';
}

// Colores usando la paleta del sistema (modo claro)
const CFG: Record<Estado, {
    label: string;
    chipBg: string; chipText: string;
    cardBg: string; cardBorder: string; cardText: string;
    dot: string;
}> = {
    trabajo:         { label: 'Trabajó',                      chipBg: 'bg-[#eaf3d3]',  chipText: 'text-[#5e7a15]',  cardBg: 'bg-[#f7fbf0]', cardBorder: 'border-[#c8e08a]', cardText: 'text-[#5e7a15]',  dot: 'bg-[#95c020]'  },
    trabajo_sin_prog:{ label: 'Sin programar ⚠',              chipBg: 'bg-orange-100', chipText: 'text-orange-700', cardBg: 'bg-orange-50', cardBorder: 'border-orange-200', cardText: 'text-orange-700', dot: 'bg-orange-400' },
    ausente:         { label: 'Ausente sin justificar',        chipBg: 'bg-red-100',    chipText: 'text-[#a81c24]',  cardBg: 'bg-red-50',    cardBorder: 'border-red-200',    cardText: 'text-[#a81c24]',  dot: 'bg-[#a81c24]'  },
    novedad:         { label: 'Incapacidad / Vacaciones',      chipBg: 'bg-blue-100',   chipText: 'text-blue-700',   cardBg: 'bg-blue-50',   cardBorder: 'border-blue-200',   cardText: 'text-blue-700',   dot: 'bg-blue-500'   },
    descanso:        { label: 'Descanso',                      chipBg: 'bg-gray-100',   chipText: 'text-gray-400',   cardBg: 'bg-white',     cardBorder: 'border-dashed border-gray-200', cardText: 'text-gray-300',   dot: 'bg-gray-300'   },
    incompleto:      { label: 'Marcación incompleta',          chipBg: 'bg-amber-100',  chipText: 'text-amber-700',  cardBg: 'bg-amber-50',  cardBorder: 'border-amber-200',  cardText: 'text-amber-700',  dot: 'bg-amber-400'  },
};

function desglosarHoras(h: Record<string, number>): string {
    return ([
        ['ordinary_day',           'ord. día'],
        ['ordinary_night',         'ord. noche'],
        ['ordinary_festive_day',   'fest. día'],
        ['ordinary_festive_night', 'fest. noche'],
        ['extra_day',              'extra día'],
        ['extra_night',            'extra noche'],
        ['extra_festive_day',      'extra fest. día'],
        ['extra_festive_night',    'extra fest. noche'],
        ['unplanned',              'no prog.'],
    ] as [string,string][])
        .filter(([k]) => (h[k] ?? 0) > 0)
        .map(([k, l]) => `${+(h[k]).toFixed(1)}h ${l}`)
        .join(' · ');
}

// ─── Panel de detalle expandido ───────────────────────────────────────────────

function PanelDetalle({ items, initialIdx = 0, onWeekHours }: { items: Consolidado[]; initialIdx?: number; onWeekHours?: (h: number) => void }) {
    // Aplanar todos los días de todos los items ordenados por fecha
    const todosLosDias = useMemo(() => {
        const all: { fecha: string; estado: ReturnType<typeof clasificar>; d: DayBreakdown; dow: number; totalH: number }[] = [];
        for (const it of items) {
            if (!it.payload) continue;
            for (const [fecha, d] of Object.entries(it.payload)) {
                all.push({ fecha, estado: clasificar(d), d, dow: new Date(`${fecha}T00:00:00`).getDay(), totalH: totalHorasDay(d) });
            }
        }
        return all.sort((a, b) => a.fecha.localeCompare(b.fecha));
    }, [items]);

    // Agrupar en semanas lun→dom
    const semanas = useMemo(() => {
        const groups: (typeof todosLosDias)[] = [];
        let cur: typeof todosLosDias = [];
        for (const dia of todosLosDias) {
            if (dia.dow === 1 && cur.length) { groups.push(cur); cur = []; }
            cur.push(dia);
        }
        if (cur.length) groups.push(cur);
        return groups;
    }, [todosLosDias]);

    // Calcular el índice inicial según el item expandido
    const startIdx = useMemo(() => {
        if (!items[initialIdx]?.payload) return 0;
        const primeraFecha = Object.keys(items[initialIdx].payload!).sort()[0];
        const idx = semanas.findIndex(s => s.some(d => d.fecha === primeraFecha));
        return idx >= 0 ? idx : 0;
    }, [items, initialIdx, semanas]);

    const [semanaIdx, setSemanaIdx] = useState(startIdx);
    const semIdx = Math.min(semanaIdx, Math.max(0, semanas.length - 1));
    const semana = semanas[semIdx] ?? [];
    const payload = items[0]?.payload ?? null; // solo para el guard de abajo

    const horasSemana = semana.reduce((s, d) => s + d.totalH, 0);
    const over        = Math.max(0, horasSemana - LIMITE_HORAS_SEMANAL);

    useEffect(() => { onWeekHours?.(horasSemana); }, [horasSemana, onWeekHours]);
    const pct         = Math.min(100, (horasSemana / LIMITE_HORAS_SEMANAL) * 100);

    const cuentas = { trabajo:0, ausente:0, descanso:0, novedad:0, trabajo_sin_prog:0, incompleto:0 } as Record<Estado,number>;
    for (const d of semana) cuentas[d.estado]++;

    const fechasPorEstado = useMemo(() => {
        const m: Partial<Record<Estado, string[]>> = {};
        for (const it of items) {
            if (!it.payload) continue;
            for (const [fecha, d] of Object.entries(it.payload)) {
                const est = clasificar(d);
                if (!m[est]) m[est] = [];
                m[est]!.push(fecha);
            }
        }
        return m;
    }, [items]);

    const semanaLabel = (() => {
        if (!semana.length) return '';
        const ini = new Date(`${semana[0].fecha}T00:00:00`);
        const fin = new Date(`${semana[semana.length - 1].fecha}T00:00:00`);
        return `${ini.getDate()} al ${fin.getDate()} ${MESES_CORTO[fin.getMonth()]}`;
    })();

    if (!todosLosDias.length) return <p className="px-6 py-4 text-sm text-gray-400">Sin detalle disponible.</p>;

    return (
        <div className="border-t border-gray-100 bg-gray-50 px-6 py-6 space-y-6">

            {/* ── Sección 2: Tarjetas semanales (primero) ───────────── */}
            <div className="rounded-xl border border-gray-200 bg-white p-5">
                {/* Navegación de semanas */}
                <div className="mb-4 flex items-center justify-between">
                    <p className="text-sm font-bold text-gray-900">Vista semanal</p>
                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => setSemanaIdx(i => Math.max(0, i - 1))}
                            disabled={semIdx === 0}
                            className="flex h-8 w-8 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 disabled:opacity-30 transition"
                        >
                            <ChevronLeft className="h-4 w-4" />
                        </button>
                        <span className="text-sm font-semibold text-gray-700 min-w-[160px] text-center">
                            Semana {semIdx + 1} · {semanaLabel}
                        </span>
                        <button
                            onClick={() => setSemanaIdx(i => Math.min(semanas.length - 1, i + 1))}
                            disabled={semIdx >= semanas.length - 1}
                            className="flex h-8 w-8 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 disabled:opacity-30 transition"
                        >
                            <ChevronRight className="h-4 w-4" />
                        </button>
                    </div>
                </div>

                {/* Tarjetas de días */}
                <div className="grid grid-cols-7 gap-2 mb-4">
                    {Array.from({ length: semana[0]?.dow === 0 ? 6 : Math.max(0, (semana[0]?.dow ?? 1) - 1) }).map((_, i) => (
                        <div key={`empty-${i}`} />
                    ))}
                    {semana.map(({ fecha, estado, d, dow, totalH }) => {
                        const cfg      = CFG[estado];
                        const isFest   = dow === 0;
                        const entrada  = d.sessions?.[0]?.worked_start;
                        const salida   = d.sessions?.[d.sessions.length - 1]?.worked_end;
                        const desg     = desglosarHoras(d.hours ?? {});
                        const horaProg = d.scheduled?.calendar
                            ? `${d.scheduled.calendar.hora_entrada?.slice(0,5) ?? ''}–${d.scheduled.calendar.hora_salida?.slice(0,5) ?? ''}`
                            : null;

                        return (
                            <div
                                key={fecha}
                                className={`rounded-xl border p-3 flex flex-col gap-1 min-h-[140px] ${cfg.cardBg} ${cfg.cardBorder}`}
                            >
                                {/* Día + número — pequeño, arriba */}
                                <div className="flex items-center justify-between">
                                    <p className={`text-[11px] font-semibold ${isFest ? 'text-[#a81c24]' : estado === 'descanso' ? 'text-gray-300' : 'text-gray-500'}`}>
                                        {DIAS_LARGO[dow].slice(0, 3)} {new Date(`${fecha}T00:00:00`).getDate()}
                                    </p>
                                    {isFest && (
                                        <span className="text-[9px] font-bold uppercase tracking-wide text-[#a81c24]">fest.</span>
                                    )}
                                </div>

                                {/* HORAS — protagonistas */}
                                <p className={`text-2xl font-black leading-none mt-1 ${totalH > 0 ? 'text-gray-900' : estado === 'descanso' ? 'text-gray-200' : 'text-gray-400'}`}>
                                    {totalH > 0 ? `${+totalH.toFixed(1)}` : estado === 'descanso' ? '—' : '0'}
                                    <span className={`text-sm font-semibold ml-0.5 ${totalH > 0 ? 'text-gray-500' : 'text-gray-300'}`}>h</span>
                                </p>

                                {/* Entrada/salida */}
                                {entrada && (
                                    <p className="text-[10px] text-gray-500">
                                        {fmtHora(entrada)} – {fmtHora(salida)}
                                    </p>
                                )}

                                {/* Desglose de horas */}
                                {desg && (
                                    <p className="text-[10px] text-gray-400 leading-tight">{desg}</p>
                                )}

                                {/* Estado — abajo como etiqueta */}
                                <div className="mt-auto pt-1">
                                    <span className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-semibold ${cfg.chipBg} ${cfg.chipText}`}>
                                        {estado === 'descanso' ? 'Descanso' : cfg.label}
                                    </span>
                                    {/* Horario programado */}
                                    {horaProg && estado !== 'descanso' && (
                                        <p className="text-[10px] text-gray-400 mt-0.5">{horaProg}</p>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>

                {/* Barra de resumen semanal */}
                <div className="rounded-xl border border-gray-200 bg-gray-50 p-4">
                    <div className="mb-2 flex items-start justify-between">
                        <div>
                            <p className="text-xs text-gray-500">Horas trabajadas en la semana</p>
                            <p className="text-2xl font-black text-gray-900">{+horasSemana.toFixed(1)} h</p>
                        </div>
                        <span className={`mt-1 text-xs font-semibold ${horasSemana <= LIMITE_HORAS_SEMANAL ? 'text-[#5e7a15]' : 'text-[#a81c24]'}`}>
                            {horasSemana <= LIMITE_HORAS_SEMANAL
                                ? `Dentro del límite de ${LIMITE_HORAS_SEMANAL} h`
                                : `${+over.toFixed(1)} h sobre el límite`}
                        </span>
                    </div>

                    {/* Barra */}
                    <div className="relative h-2 w-full overflow-hidden rounded-full bg-gray-200 my-3">
                        <div
                            className={`h-full rounded-full transition-all ${horasSemana > LIMITE_HORAS_SEMANAL ? 'bg-[#a81c24]' : 'bg-[#95c020]'}`}
                            style={{ width: `${pct}%` }}
                        />
                        <div className="absolute right-0 top-0 h-full w-0.5 bg-gray-400/50" />
                    </div>

                    {/* Resumen textual */}
                    <p className="text-xs text-gray-500">
                        {[
                            over > 0 ? `${+over.toFixed(1)} h son extra.` : '',
                            cuentas.trabajo > 0        ? `Trabajó ${cuentas.trabajo}` : '',
                            cuentas.descanso > 0       ? `Descanso ${cuentas.descanso}` : '',
                            cuentas.novedad > 0        ? `Novedad ${cuentas.novedad}` : '',
                            cuentas.ausente > 0        ? `Ausente ${cuentas.ausente}` : '',
                            cuentas.trabajo_sin_prog > 0 ? `Sin prog. ${cuentas.trabajo_sin_prog}` : '',
                            cuentas.incompleto > 0     ? `Incompleto ${cuentas.incompleto}` : '',
                        ].filter(Boolean).join(' · ')}
                    </p>
                </div>
            </div>

            {/* ── Sección 1: Fechas por tipo (segundo) ──────────────── */}
            <div className="rounded-xl border border-gray-200 bg-white p-5">
                <p className="mb-0.5 text-sm font-bold text-gray-900">
                    Fechas del período por tipo
                </p>
                <p className="mb-4 text-xs text-gray-500">Qué días fueron descanso, incapacidad, vacaciones y demás</p>

                <div className="space-y-2.5">
                    {(
                        [
                            ['descanso',         'Descanso'],
                            ['trabajo',          'Trabajó'],
                            ['ausente',          'Ausente sin justificar'],
                            ['novedad',          'Incapacidad / Vacaciones'],
                            ['trabajo_sin_prog', 'Trabajó sin estar programado'],
                            ['incompleto',       'Marcación incompleta'],
                        ] as [Estado, string][]
                    ).map(([est, lbl]) => {
                        const fechas = fechasPorEstado[est] ?? [];
                        const cfg    = CFG[est];
                        return (
                            <div key={est} className="flex items-start gap-4 border-b border-gray-100 pb-2.5 last:border-0 last:pb-0">
                                <div className="flex w-56 shrink-0 items-center gap-2 pt-0.5">
                                    <span className={`h-2 w-2 rounded-full shrink-0 ${cfg.dot}`} />
                                    <span className="text-sm font-semibold text-gray-700">{lbl}</span>
                                    <span className="text-xs text-gray-400">· {fechas.length}</span>
                                </div>
                                {fechas.length === 0 ? (
                                    <span className="pt-0.5 text-xs text-gray-400">—</span>
                                ) : (
                                    <div className="flex flex-wrap gap-1.5">
                                        {fechas.map(f => (
                                            <span key={f} className={`rounded-md px-2.5 py-1 text-xs font-semibold ${cfg.chipBg} ${cfg.chipText}`}>
                                                {fmtChip(f)}
                                            </span>
                                        ))}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            </div>

        </div>
    );
}

// ─── Componente principal ─────────────────────────────────────────────────────

export default function Control() {
    const { consolidados, areas } = usePage().props as any;

    const [search,    setSearch]    = useState('');
    const [grupoFil,  setGrupoFil]  = useState('');
    const [areaFil,   setAreaFil]   = useState('');
    const [tipoFil,   setTipoFil]   = useState('');
    const [orden,     setOrden]     = useState<OrdenKey>('nombre');
    const [expandido, setExpandido] = useState<Set<number>>(new Set());
    const [showFiltros, setShowFiltros] = useState(false);
    // uid → horas de la semana actualmente visible en su PanelDetalle
    const [horasSemanaPorPersona, setHorasSemanaPorPersona] = useState<Record<string, number>>({});

    // Mes seleccionado — por defecto el mes actual
    const [mesFil, setMesFil] = useState(() => {
        const hoy = new Date();
        return `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
    });

    // Datos en vivo para empleados sin consolidado guardado
    const [liveData, setLiveData] = useState<Consolidado[]>([]);
    const [loadingLive, setLoadingLive] = useState(false);

    useEffect(() => {
        const [year, month] = mesFil.split('-');
        setLiveData([]);
        setLoadingLive(true);
        axios.get(route('consolidations.liveByMonth'), {
            params: { year, month },
            validateStatus: (s) => s < 600,
        }).then(res => {
            if (res.data?.consolidados) setLiveData(res.data.consolidados);
        }).finally(() => setLoadingLive(false));
    }, [mesFil]);

    // Meses disponibles: los que tienen consolidados guardados + meses con marcaciones
    // (estos últimos se descubren al cargar; por ahora mostramos los 12 meses del año actual
    // y el año anterior para que el usuario pueda navegar libremente)
    const mesesDisponibles = useMemo(() => {
        const set = new Set<string>();
        // Meses con consolidados guardados
        for (const c of (consolidados ?? []) as Consolidado[]) {
            const ym = (c.week_start ?? '').slice(0, 7);
            if (ym) set.add(ym);
        }
        // Agregar los 12 meses del año actual y los 12 del anterior
        const hoy = new Date();
        for (let y = hoy.getFullYear() - 1; y <= hoy.getFullYear(); y++) {
            for (let m = 1; m <= 12; m++) {
                set.add(`${y}-${String(m).padStart(2, '0')}`);
            }
        }
        return [...set].sort();
    }, [consolidados]);

    const toggleExpand = (id: number) =>
        setExpandido(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });

    // Filtrar consolidados guardados por mes + agregar datos en vivo
    const lista: Consolidado[] = useMemo(() => {
        const guardados = ((consolidados ?? []) as Consolidado[]).filter(c => (c.week_start ?? '').slice(0, 7) === mesFil);
        return [...guardados, ...liveData];
    }, [consolidados, mesFil, liveData]);
    const areasList: Area[]    = areas ?? [];

    // Grupos únicos
    const grupos = useMemo(() =>
        [...new Set(areasList.map(a => a.grupo).filter(Boolean))].sort()
    , [areasList]);

    // Áreas filtradas por grupo
    const areasFiltradas = useMemo(() =>
        grupoFil ? areasList.filter(a => a.grupo === grupoFil) : areasList
    , [areasList, grupoFil]);

    // IDs de áreas del grupo seleccionado
    const areaIdsDeGrupo = useMemo(() =>
        new Set(areasFiltradas.map(a => String(a.id)))
    , [areasFiltradas]);

    const filtrados = useMemo(() => {
        const q = search.trim().toLowerCase();
        let r = lista;

        if (q) r = r.filter(c =>
            c.employee_name.toLowerCase().includes(q) ||
            String(c.employee_uid).includes(q)
        );
        if (areaFil)       r = r.filter(c => String(c.employee_area_id) === areaFil);
        else if (grupoFil) r = r.filter(c => areaIdsDeGrupo.has(String(c.employee_area_id)));
        if (tipoFil === 'temporal') r = r.filter(c => c.es_temporal);
        if (tipoFil === 'fijo')     r = r.filter(c => !c.es_temporal);

        // Ordenamiento
        r = [...r].sort((a, b) => {
            if (orden === 'nombre')       return a.employee_name.localeCompare(b.employee_name);
            if (orden === 'mas_horas')    return b.total_hours - a.total_hours;
            if (orden === 'menos_horas')  return a.total_hours - b.total_hours;
            if (orden === 'mas_extras')   return b.extra_hours - a.extra_hours;
            if (orden === 'menos_extras') return a.extra_hours - b.extra_hours;
            return 0;
        });

        return r;
    }, [lista, search, grupoFil, areaFil, areaIdsDeGrupo, tipoFil, orden]);

    const hayFiltros = grupoFil || areaFil || tipoFil || orden !== 'nombre';

    const limpiarFiltros = () => {
        setGrupoFil(''); setAreaFil(''); setTipoFil(''); setOrden('nombre');
    };

    return (
        <div className="m-8 space-y-6">
            {/* Header */}
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-2xl font-bold text-gray-900">Control de Consolidados</h1>
                    <p className="mt-0.5 text-sm text-gray-500">
                        Detalle por persona — fechas por tipo y vista semanal
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    {hayFiltros && (
                        <button onClick={limpiarFiltros} className="flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-500 hover:bg-gray-50 transition">
                            <X className="h-3 w-3" /> Limpiar filtros
                        </button>
                    )}
                    <span className="rounded-full border border-gray-200 bg-white px-4 py-1.5 text-xs font-semibold text-gray-600 shadow-sm">
                        {filtrados.length} / {lista.length}
                    </span>
                </div>
            </div>

            {/* Selector de mes */}
            <div className="flex items-center gap-2">
                {loadingLive && <span className="text-xs text-gray-400 animate-pulse">Calculando…</span>}
                <button
                    onClick={() => {
                        const idx = mesesDisponibles.indexOf(mesFil);
                        if (idx > 0) { setMesFil(mesesDisponibles[idx - 1]); setExpandido(new Set()); }
                    }}
                    disabled={mesesDisponibles.indexOf(mesFil) <= 0}
                    className="flex h-8 w-8 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 disabled:opacity-30 transition"
                >
                    <ChevronLeft className="h-4 w-4" />
                </button>
                <select
                    value={mesFil}
                    onChange={e => { setMesFil(e.target.value); setExpandido(new Set()); }}
                    className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm font-semibold text-gray-700 focus:border-[#a81c24] focus:outline-none"
                >
                    {mesesDisponibles.map(ym => {
                        const [y, m] = ym.split('-');
                        const label = `${['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'][parseInt(m) - 1]} ${y}`;
                        return <option key={ym} value={ym}>{label}</option>;
                    })}
                </select>
                <button
                    onClick={() => {
                        const idx = mesesDisponibles.indexOf(mesFil);
                        if (idx < mesesDisponibles.length - 1) { setMesFil(mesesDisponibles[idx + 1]); setExpandido(new Set()); }
                    }}
                    disabled={mesesDisponibles.indexOf(mesFil) >= mesesDisponibles.length - 1}
                    className="flex h-8 w-8 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 disabled:opacity-30 transition"
                >
                    <ChevronRight className="h-4 w-4" />
                </button>
            </div>

            {/* Barra de búsqueda + toggle filtros */}
            <div className="flex flex-wrap items-center gap-3">
                <div className="relative w-72">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400 pointer-events-none" />
                    <input
                        type="text"
                        value={search}
                        onChange={e => setSearch(e.target.value)}
                        placeholder="Buscar por nombre o UID…"
                        className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-4 text-sm text-gray-700 placeholder-gray-400 focus:border-[#a81c24] focus:outline-none"
                    />
                </div>
                <button
                    onClick={() => setShowFiltros(o => !o)}
                    className={`flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-semibold transition ${showFiltros ? 'border-[#a81c24] bg-[#a81c24] text-white' : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'}`}
                >
                    <Filter className="h-4 w-4" />
                    Filtros avanzados
                    {hayFiltros && <span className="ml-1 rounded-full bg-white/30 px-1.5 text-[11px]">{[grupoFil,areaFil,tipoFil,orden!=='nombre'?'1':''].filter(Boolean).length}</span>}
                </button>
            </div>

            {/* Panel de filtros avanzados */}
            {showFiltros && (
                <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
                    <p className="mb-4 text-xs font-bold uppercase tracking-widest text-gray-400">Filtros avanzados</p>
                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">

                        {/* Grupo */}
                        <div>
                            <label className="mb-1.5 block text-xs font-semibold text-gray-600">Grupo</label>
                            <select
                                value={grupoFil}
                                onChange={e => { setGrupoFil(e.target.value); setAreaFil(''); setSubareaFil(''); }}
                                className="w-full rounded-lg border border-gray-200 bg-white py-2 px-3 text-sm text-gray-700 focus:border-[#a81c24] focus:outline-none"
                            >
                                <option value="">Todos los grupos</option>
                                {grupos.map(g => <option key={g} value={g}>{g}</option>)}
                            </select>
                        </div>

                        {/* Área */}
                        <div>
                            <label className="mb-1.5 block text-xs font-semibold text-gray-600">Área</label>
                            <select
                                value={areaFil}
                                onChange={e => setAreaFil(e.target.value)}
                                className="w-full rounded-lg border border-gray-200 bg-white py-2 px-3 text-sm text-gray-700 focus:border-[#a81c24] focus:outline-none"
                            >
                                <option value="">Todas las áreas</option>
                                {areasFiltradas.map(a => (
                                    <option key={a.id} value={String(a.id)}>{a.nombre}</option>
                                ))}
                            </select>
                        </div>

                        {/* Tipo */}
                        <div>
                            <label className="mb-1.5 block text-xs font-semibold text-gray-600">Tipo de empleado</label>
                            <select
                                value={tipoFil}
                                onChange={e => setTipoFil(e.target.value)}
                                className="w-full rounded-lg border border-gray-200 bg-white py-2 px-3 text-sm text-gray-700 focus:border-[#a81c24] focus:outline-none"
                            >
                                <option value="">Todos</option>
                                <option value="temporal">Temporales</option>
                                <option value="fijo">Fijos</option>
                            </select>
                        </div>

                        {/* Ordenar */}
                        <div>
                            <label className="mb-1.5 block text-xs font-semibold text-gray-600">Ordenar por</label>
                            <select
                                value={orden}
                                onChange={e => setOrden(e.target.value as OrdenKey)}
                                className="w-full rounded-lg border border-gray-200 bg-white py-2 px-3 text-sm text-gray-700 focus:border-[#a81c24] focus:outline-none"
                            >
                                <option value="nombre">Nombre A–Z</option>
                                <option value="mas_horas">Más horas totales</option>
                                <option value="menos_horas">Menos horas totales</option>
                                <option value="mas_extras">Más horas extras</option>
                                <option value="menos_extras">Menos horas extras</option>
                            </select>
                        </div>
                    </div>

                    {/* Chips de filtros activos */}
                    {hayFiltros && (
                        <div className="mt-4 flex flex-wrap gap-2 border-t border-gray-100 pt-4">
                            {grupoFil && (
                                <span className="flex items-center gap-1.5 rounded-full bg-gray-100 px-3 py-1 text-xs font-semibold text-gray-600">
                                    Grupo: {grupoFil}
                                    <button onClick={() => { setGrupoFil(''); setAreaFil(''); setSubareaFil(''); }}><X className="h-3 w-3" /></button>
                                </span>
                            )}
                            {areaFil && (
                                <span className="flex items-center gap-1.5 rounded-full bg-gray-100 px-3 py-1 text-xs font-semibold text-gray-600">
                                    Área: {areasList.find(a => String(a.id) === areaFil)?.nombre}
                                    <button onClick={() => { setAreaFil(''); setSubareaFil(''); }}><X className="h-3 w-3" /></button>
                                </span>
                            )}
                            {tipoFil && (
                                <span className="flex items-center gap-1.5 rounded-full bg-blue-100 px-3 py-1 text-xs font-semibold text-blue-700">
                                    {tipoFil === 'temporal' ? 'Temporales' : 'Fijos'}
                                    <button onClick={() => setTipoFil('')}><X className="h-3 w-3" /></button>
                                </span>
                            )}
                            {orden !== 'nombre' && (
                                <span className="flex items-center gap-1.5 rounded-full bg-[#eaf3d3] px-3 py-1 text-xs font-semibold text-[#5e7a15]">
                                    {{ mas_horas: 'Más horas', menos_horas: 'Menos horas', mas_extras: 'Más extras', menos_extras: 'Menos extras' }[orden]}
                                    <button onClick={() => setOrden('nombre')}><X className="h-3 w-3" /></button>
                                </span>
                            )}
                        </div>
                    )}
                </div>
            )}

            {filtrados.length === 0 ? (
                <div className="rounded-xl border border-gray-200 bg-white p-12 text-center text-sm text-gray-400">
                    {hayFiltros || search ? 'Sin resultados con los filtros actuales.' : 'No hay consolidados generados.'}
                </div>
            ) : (() => {
                // Agrupar por empleado
                const porEmpleado = new Map<string, Consolidado[]>();
                for (const item of filtrados) {
                    const uid = item.employee_uid;
                    if (!porEmpleado.has(uid)) porEmpleado.set(uid, []);
                    porEmpleado.get(uid)!.push(item);
                }

                return (
                    <div className="space-y-3">
                        {[...porEmpleado.entries()].map(([uid, semanas]) => {
                            const primero = semanas[0];
                            // Sumar horas reales día a día desde el payload (evita doble conteo
                            // cuando un item cubre más de una semana ISO)
                            const totalHorasTodas = semanas.reduce((s, w) => {
                                if (!w.payload) return s + w.total_hours;
                                return s + Object.values(w.payload as Record<string, DayBreakdown>).reduce((ds, d) => ds + totalHorasDay(d), 0);
                            }, 0);
                            const totalExtra = semanas.reduce((s, w) => s + w.extra_hours, 0);
                            const hayAlertaGlobal = semanas.some(w => {
                                if (!w.payload) return false;
                                return Object.values(w.payload).some(d => {
                                    const e = clasificar(d); return e === 'ausente' || e === 'trabajo_sin_prog';
                                });
                            });
                            const personaAbierta = expandido.has(-parseInt(uid));

                            return (
                                <div key={uid} className={`overflow-hidden rounded-xl border bg-white shadow-sm ${hayAlertaGlobal ? 'border-red-200' : 'border-gray-200'}`}>
                                    {/* Cabecera de persona */}
                                    <button
                                        onClick={() => toggleExpand(-parseInt(uid))}
                                        className="w-full flex items-center gap-4 px-5 py-4 text-left hover:bg-gray-50/70 transition-colors"
                                    >
                                        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${primero.es_temporal ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
                                            {primero.es_temporal ? 'Temporal' : 'Fijo'}
                                        </span>

                                        <div className="flex-1 min-w-0">
                                            <p className="text-sm font-bold text-gray-900 truncate">{primero.employee_name}</p>
                                            <p className="text-xs text-gray-400">UID {uid} · {semanas.length} semana{semanas.length !== 1 ? 's' : ''}</p>
                                        </div>

                                        <div className="flex shrink-0 items-center gap-2 flex-wrap justify-end">
                                            {personaAbierta && horasSemanaPorPersona[uid] !== undefined ? (
                                                <span className={`text-xs font-semibold ${horasSemanaPorPersona[uid] > LIMITE_HORAS_SEMANAL ? 'text-[#a81c24]' : 'text-gray-500'}`}>
                                                    {+horasSemanaPorPersona[uid].toFixed(1)} h semana
                                                </span>
                                            ) : (
                                                <span className="text-xs text-gray-400 font-semibold">{+totalHorasTodas.toFixed(1)} h (mes)</span>
                                            )}
                                            {totalExtra > 0 && (
                                                <span className="rounded-full bg-[#eaf3d3] px-2.5 py-0.5 text-[11px] font-semibold text-[#5e7a15]">+{+totalExtra.toFixed(1)} extra</span>
                                            )}
                                            {hayAlertaGlobal && (
                                                <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-[11px] font-semibold text-[#a81c24]">⚠ Alerta</span>
                                            )}
                                            {personaAbierta
                                                ? <ChevronUp className="h-4 w-4 text-gray-400 shrink-0 ml-1" />
                                                : <ChevronDown className="h-4 w-4 text-gray-400 shrink-0 ml-1" />}
                                        </div>
                                    </button>

                                    {/* Semanas de esta persona */}
                                    {personaAbierta && (
                                        <div className="border-t border-gray-100">
                                            {semanas.map((item, itemIdx) => {
                                                const abierto = expandido.has(item.id);
                                                const payload = item.payload;
                                                let cTrabajo = 0, cAusente = 0, cNovedad = 0, cSinProg = 0;
                                                if (payload) {
                                                    for (const d of Object.values(payload)) {
                                                        const e = clasificar(d);
                                                        if (e === 'trabajo') cTrabajo++;
                                                        else if (e === 'ausente') cAusente++;
                                                        else if (e === 'novedad') cNovedad++;
                                                        else if (e === 'trabajo_sin_prog') cSinProg++;
                                                    }
                                                }
                                                const extraH = item.extra_hours;
                                                const hayAlerta = cAusente > 0 || cSinProg > 0;

                                                return (
                                                    <div key={item.id} className={`border-b border-gray-100 last:border-0 ${hayAlerta ? 'bg-red-50/30' : ''}`}>
                                                        <button
                                                            onClick={() => toggleExpand(item.id)}
                                                            className="w-full flex items-center gap-4 px-5 py-3 text-left hover:bg-gray-50 transition-colors"
                                                        >
                                                            <span className="text-xs text-gray-500 w-36 shrink-0">
                                                                {fmtFechaCorta(item.week_start)} – {fmtFechaCorta(item.week_end)}
                                                            </span>

                                                            <div className="flex flex-1 items-center gap-2 flex-wrap">
                                                                <span className={`rounded-full px-3 py-0.5 text-sm font-black ${
                                                                    item.total_hours > LIMITE_HORAS_SEMANAL
                                                                        ? 'bg-red-100 text-[#a81c24]'
                                                                        : item.total_hours === LIMITE_HORAS_SEMANAL
                                                                            ? 'bg-[#eaf3d3] text-[#5e7a15]'
                                                                            : 'bg-amber-100 text-amber-700'
                                                                }`}>{+item.total_hours.toFixed(1)} h</span>

                                                                {extraH > 0 && <span className="rounded-full bg-[#eaf3d3] px-2 py-0.5 text-[11px] font-semibold text-[#5e7a15]">+{+extraH.toFixed(1)} extra</span>}
                                                                {cTrabajo > 0 && <span className="rounded-full bg-[#eaf3d3] px-2 py-0.5 text-[11px] font-semibold text-[#5e7a15]">✓ {cTrabajo}</span>}
                                                                {cAusente > 0 && <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-[#a81c24]">Aus. {cAusente}</span>}
                                                                {cNovedad > 0 && <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-700">Nov. {cNovedad}</span>}
                                                                {cSinProg > 0 && <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-semibold text-orange-700">⚠ {cSinProg}</span>}
                                                            </div>

                                                            {abierto
                                                                ? <ChevronUp className="h-4 w-4 text-gray-300 shrink-0" />
                                                                : <ChevronDown className="h-4 w-4 text-gray-300 shrink-0" />}
                                                        </button>

                                                        {abierto && <PanelDetalle items={semanas} initialIdx={itemIdx} onWeekHours={h => setHorasSemanaPorPersona(prev => ({ ...prev, [uid]: h }))} />}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                );
            })()}
        </div>
    );
}

Control.layout = (page: React.ReactNode) => (
    <MainLayout RouteNavbar={(page as any).props.currentRouteName}>{page}</MainLayout>
);
