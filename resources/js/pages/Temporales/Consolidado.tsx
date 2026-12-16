import MainLayout from '@/Layouts/MainLayout';
import axios from 'axios';
import dayjs from 'dayjs';
import 'dayjs/locale/es';
import isoWeek from 'dayjs/plugin/isoWeek';
import { AlertTriangle, ChevronDown, ChevronUp, FileSpreadsheet, Search } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';

dayjs.locale('es');
dayjs.extend(isoWeek);

// ─── Tipos ───────────────────────────────────────────────────────────────────

type Estado =
    | 'trabajo' | 'ausente' | 'incapacidad' | 'vacaciones'
    | 'permiso' | 'no_programado' | 'sin_programar' | 'incompleto';

interface DiaInfo {
    estado: Estado;
    entrada: string | null;
    salida: string | null;
    horas_trabajadas: number | null;
    horas_prog: number | null;
    incompleto: boolean;
}

interface TemporalConsolidado {
    uid: string;
    nombre: string;
    area: string | null;
    dias: Record<string, DiaInfo>;
    conteos: Partial<Record<Estado, number>>;
    total_horas_trabajadas: number;
    total_horas_prog: number;
    dias_laborales_prog: number;
    cumplimiento_dias: number | null;
    cumplimiento_horas: number | null;
}

interface ResumenDiario {
    fecha: string;
    trabajo: number; ausente: number; incapacidad: number;
    vacaciones: number; permiso: number; no_programado: number;
    sin_programar: number; incompleto: number;
}

interface ResumenSemanal {
    lunes: string; domingo: string;
    trabajo: number; ausente: number; incapacidad: number;
    vacaciones: number; permiso: number; no_programado: number;
    sin_programar: number; incompleto: number;
    horas_trabajadas: number; horas_prog: number;
}

interface Alerta {
    uid: string; nombre: string; fecha: string; tipo: string;
    entrada?: string | null; salida?: string | null;
    horas?: number | null; horas_prog?: number | null;
}

interface ApiResponse {
    temporales: TemporalConsolidado[];
    resumen_diario: ResumenDiario[];
    resumen_semanal: ResumenSemanal[];
    alertas: Alerta[];
    conflictos: Alerta[];
    estados: Estado[];
}

// ─── Helpers visuales ────────────────────────────────────────────────────────

const ESTADO_CFG: Record<Estado, { label: string; bg: string; text: string; dot: string }> = {
    trabajo:        { label: 'Trabajó',               bg: 'bg-[#eaf3d3]', text: 'text-[#2d6a2d]', dot: 'bg-[#5e7a15]' },
    ausente:        { label: 'Ausente s/j',           bg: 'bg-red-50',    text: 'text-red-700',    dot: 'bg-red-500'   },
    incapacidad:    { label: 'Incapacidad',            bg: 'bg-blue-50',   text: 'text-blue-700',   dot: 'bg-blue-500'  },
    vacaciones:     { label: 'Vacaciones',             bg: 'bg-purple-50', text: 'text-purple-700', dot: 'bg-purple-500'},
    permiso:        { label: 'Permiso',                bg: 'bg-amber-50',  text: 'text-amber-700',  dot: 'bg-amber-500' },
    no_programado:  { label: 'No programado',          bg: 'bg-gray-50',   text: 'text-gray-400',   dot: 'bg-gray-300'  },
    sin_programar:  { label: 'Sin programar ⚠',       bg: 'bg-orange-50', text: 'text-orange-700', dot: 'bg-orange-500'},
    incompleto:     { label: 'Marcación incompleta',   bg: 'bg-yellow-50', text: 'text-yellow-700', dot: 'bg-yellow-500'},
};

const CalDot = ({ estado }: { estado: Estado }) => (
    <div
        title={ESTADO_CFG[estado].label}
        className={`flex h-7 w-full items-center justify-center rounded-md text-[11px] font-semibold
            ${ESTADO_CFG[estado].bg} ${ESTADO_CFG[estado].text}`}
    />
);

const Badge = ({ estado, count }: { estado: Estado; count: number }) => {
    const c = ESTADO_CFG[estado];
    return (
        <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${c.bg} ${c.text}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${c.dot}`} />
            {c.label}: {count}
        </span>
    );
};

const fmtFecha = (d: string) => dayjs(d).format('DD/MM/YYYY');
const DIAS_CORTO = ['', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const isoWd = (d: string) => { const w = new Date(`${d}T00:00:00`).getDay(); return w === 0 ? 7 : w; };
const meses = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];

// ─── Componente principal ─────────────────────────────────────────────────────

export default function ConsolidadoTemporales({ currentRouteName }: { currentRouteName: string }) {
    const [data, setData] = useState<ApiResponse | null>(null);
    const [loading, setLoading] = useState(true);

    const [mes, setMes] = useState(dayjs().month() + 1);
    const [anio, setAnio] = useState(dayjs().year());
    const [search, setSearch] = useState('');
    const [areaFil, setAreaFil] = useState('');
    const [vista, setVista] = useState<'mensual' | 'semanal' | 'diario' | 'individual' | 'alertas'>('mensual');
    const [colapsados, setColapsados] = useState<Set<string>>(new Set());

    const toggleColapso = (uid: string) =>
        setColapsados(p => { const n = new Set(p); n.has(uid) ? n.delete(uid) : n.add(uid); return n; });

    useEffect(() => {
        setLoading(true);
        axios.get(route('temporales.consolidado.data'), { params: { year: anio, month: mes } })
            .then(r => setData(r.data))
            .finally(() => setLoading(false));
    }, [anio, mes]);

    const diasDelMes = useMemo(() => {
        const ini = dayjs(`${anio}-${String(mes).padStart(2, '0')}-01`);
        return Array.from({ length: ini.daysInMonth() }, (_, i) => ini.add(i, 'day').format('YYYY-MM-DD'));
    }, [anio, mes]);

    const areasDisponibles = useMemo(() => {
        if (!data) return [];
        return [...new Set(data.temporales.map(t => t.area).filter(Boolean))].sort() as string[];
    }, [data]);

    const temporalesFiltrados = useMemo(() => {
        if (!data) return [];
        const q = search.trim().toLowerCase();
        return data.temporales.filter(t => {
            if (areaFil && t.area !== areaFil) return false;
            if (q && !t.nombre.toLowerCase().includes(q) && !(t.area ?? '').toLowerCase().includes(q)) return false;
            return true;
        });
    }, [data, search, areaFil]);

    const totalAlertas = data ? data.alertas.length + data.conflictos.length : 0;

    // ── Resumen mensual global ─────────────────────────────────────────
    const resumenMes = useMemo(() => {
        if (!data) return null;
        const r: Partial<Record<Estado, number>> & { horas_trabajadas: number; horas_prog: number } =
            { horas_trabajadas: 0, horas_prog: 0 };
        for (const t of data.temporales) {
            for (const [est, cnt] of Object.entries(t.conteos) as [Estado, number][]) {
                r[est] = (r[est] ?? 0) + cnt;
            }
            r.horas_trabajadas! += t.total_horas_trabajadas;
            r.horas_prog! += t.total_horas_prog;
        }
        r.horas_trabajadas = Math.round(r.horas_trabajadas! * 100) / 100;
        r.horas_prog = Math.round(r.horas_prog! * 100) / 100;
        return r;
    }, [data]);

    return (
        <div className="min-h-screen bg-gray-50 p-6">
            {/* Header */}
            <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
                <div>
                    <h1 className="text-xl font-bold text-gray-900">Consolidado de Temporales</h1>
                    <p className="text-sm text-gray-500">Programación · Asistencia · Novedades</p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    <select value={mes} onChange={e => setMes(Number(e.target.value))}
                        className="rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700">
                        {meses.map((m, i) => <option key={i} value={i + 1}>{m}</option>)}
                    </select>
                    <select value={anio} onChange={e => setAnio(Number(e.target.value))}
                        className="rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700">
                        {[anio - 1, anio, anio + 1].map(y => <option key={y} value={y}>{y}</option>)}
                    </select>
                    <a href={route('temporales.consolidado.export', { year: anio, month: mes })}
                        className="flex items-center gap-2 rounded-lg border border-[#5e7a15] px-4 py-2 text-sm font-semibold text-[#5e7a15] hover:bg-[#5e7a15] hover:text-white transition">
                        <FileSpreadsheet className="h-4 w-4" /> Exportar Excel
                    </a>
                </div>
            </div>

            {/* Buscador + filtro área — global para vistas por persona */}
            <div className="mb-4 flex flex-wrap items-center gap-3">
                <div className="relative w-64">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400 pointer-events-none" />
                    <input type="text" value={search} onChange={e => setSearch(e.target.value)}
                        placeholder="Buscar temporal…"
                        className="w-full rounded-lg border border-gray-200 bg-white py-2 pl-9 pr-4 text-sm text-gray-700 placeholder-gray-400 focus:border-[#a81c24] focus:outline-none" />
                </div>
                <select value={areaFil} onChange={e => setAreaFil(e.target.value)}
                    className="rounded-lg border border-gray-200 bg-white py-2 px-3 text-sm text-gray-700 focus:border-[#a81c24] focus:outline-none">
                    <option value="">Todas las áreas</option>
                    {areasDisponibles.map(a => <option key={a} value={a}>{a}</option>)}
                </select>
                {(search || areaFil) && (
                    <span className="text-xs text-gray-400">{temporalesFiltrados.length} resultado{temporalesFiltrados.length !== 1 ? 's' : ''}</span>
                )}
            </div>

            {/* Tabs */}
            <div className="mb-5 flex gap-1 rounded-xl border border-gray-200 bg-white p-1 w-fit">
                {(['mensual', 'semanal', 'diario', 'individual', 'alertas'] as const).map(v => (
                    <button key={v} onClick={() => setVista(v)}
                        className={`relative rounded-lg px-4 py-1.5 text-xs font-semibold capitalize transition
                            ${vista === v ? 'bg-[#2d6a2d] text-white' : 'text-gray-500 hover:bg-gray-100'}`}>
                        {v}
                        {v === 'alertas' && totalAlertas > 0 && (
                            <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#a81c24] text-[9px] text-white font-bold">
                                {totalAlertas}
                            </span>
                        )}
                    </button>
                ))}
            </div>

            {loading ? (
                <div className="py-20 text-center text-sm text-gray-400">Cargando…</div>
            ) : !data ? null : (
                <>
                    {/* ══ MENSUAL ══════════════════════════════════════════════════ */}
                    {vista === 'mensual' && resumenMes && (
                        <div className="space-y-4">
                            {/* Stat cards */}
                            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                                <StatCard label="Temporales" value={data.temporales.length} />
                                <StatCard label="Total asistencias" value={resumenMes.trabajo ?? 0} color="green" />
                                <StatCard label="Horas trabajadas" value={resumenMes.horas_trabajadas.toFixed(1)} />
                                <StatCard label="Ausentes s/j" value={resumenMes.ausente ?? 0} color={((resumenMes.ausente ?? 0) > 0) ? 'red' : 'neutral'} />
                            </div>

                            {/* Tabla mensual por temporal */}
                            <div className="rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden">
                                <div className="border-b border-gray-100 px-5 py-3 flex items-center justify-between">
                                    <h2 className="text-sm font-bold text-gray-700">Resumen por temporal</h2>
                                </div>
                                <div className="overflow-x-auto">
                                    <table className="w-full text-sm">
                                        <thead>
                                            <tr className="border-b border-gray-100 bg-gray-50 text-xs font-bold text-gray-500 uppercase">
                                                <th className="px-4 py-3 text-left">Temporal</th>
                                                <th className="px-4 py-3 text-left">Área</th>
                                                <th className="px-4 py-3 text-center">Trabajó</th>
                                                <th className="px-4 py-3 text-center">Ausente</th>
                                                <th className="px-4 py-3 text-center">Inc/Vac/Perm</th>
                                                <th className="px-4 py-3 text-center">H. Trabajadas</th>
                                                <th className="px-4 py-3 text-center">H. Prog.</th>
                                                <th className="px-4 py-3 text-center">Cumpl. días</th>
                                                <th className="px-4 py-3 text-center">Cumpl. horas</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {temporalesFiltrados.map(t => {
                                                const novedades = (t.conteos.incapacidad ?? 0)
                                                    + (t.conteos.vacaciones ?? 0) + (t.conteos.permiso ?? 0);
                                                return (
                                                    <tr key={t.uid} className="border-b border-gray-50 hover:bg-gray-50">
                                                        <td className="px-4 py-2.5 font-semibold text-gray-800">{t.nombre}</td>
                                                        <td className="px-4 py-2.5 text-gray-500 text-xs">{t.area ?? '—'}</td>
                                                        <td className="px-4 py-2.5 text-center font-bold text-[#2d6a2d]">{t.conteos.trabajo ?? 0}</td>
                                                        <td className="px-4 py-2.5 text-center">
                                                            {(t.conteos.ausente ?? 0) > 0
                                                                ? <span className="font-bold text-red-600">{t.conteos.ausente}</span>
                                                                : <span className="text-gray-300">0</span>}
                                                        </td>
                                                        <td className="px-4 py-2.5 text-center text-gray-500">{novedades || '—'}</td>
                                                        <td className="px-4 py-2.5 text-center font-semibold text-gray-700">{t.total_horas_trabajadas.toFixed(1)}</td>
                                                        <td className="px-4 py-2.5 text-center text-gray-500">{t.total_horas_prog.toFixed(1)}</td>
                                                        <td className="px-4 py-2.5 text-center">
                                                            <CumplimientoBadge value={t.cumplimiento_dias} />
                                                        </td>
                                                        <td className="px-4 py-2.5 text-center">
                                                            <CumplimientoBadge value={t.cumplimiento_horas} />
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* ══ SEMANAL ══════════════════════════════════════════════════ */}
                    {vista === 'semanal' && (
                        <div className="rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden">
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm">
                                    <thead>
                                        <tr className="border-b border-gray-100 bg-gray-50 text-xs font-bold text-gray-500 uppercase">
                                            <th className="px-4 py-3 text-left">Semana</th>
                                            <th className="px-4 py-3 text-center">Trabajó</th>
                                            <th className="px-4 py-3 text-center">Ausente</th>
                                            <th className="px-4 py-3 text-center">Inc.</th>
                                            <th className="px-4 py-3 text-center">Vac.</th>
                                            <th className="px-4 py-3 text-center">Perm.</th>
                                            <th className="px-4 py-3 text-center">⚠ Sin prog.</th>
                                            <th className="px-4 py-3 text-center">H. Trabajadas</th>
                                            <th className="px-4 py-3 text-center">H. Prog.</th>
                                            <th className="px-4 py-3 text-center">H. Extra (&gt;42)</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {data.resumen_semanal.map((s, i) => {
                                            const extra = Math.max(0, s.horas_trabajadas - 42);
                                            return (
                                                <tr key={i} className="border-b border-gray-50 hover:bg-gray-50">
                                                    <td className="px-4 py-2.5 font-semibold text-gray-700">
                                                        {dayjs(s.lunes).format('D MMM')} – {dayjs(s.domingo).format('D MMM')}
                                                    </td>
                                                    <td className="px-4 py-2.5 text-center font-bold text-[#2d6a2d]">{s.trabajo}</td>
                                                    <td className="px-4 py-2.5 text-center">
                                                        {s.ausente > 0 ? <span className="font-bold text-red-600">{s.ausente}</span> : <span className="text-gray-300">0</span>}
                                                    </td>
                                                    <td className="px-4 py-2.5 text-center text-blue-600">{s.incapacidad || '—'}</td>
                                                    <td className="px-4 py-2.5 text-center text-purple-600">{s.vacaciones || '—'}</td>
                                                    <td className="px-4 py-2.5 text-center text-amber-600">{s.permiso || '—'}</td>
                                                    <td className="px-4 py-2.5 text-center">
                                                        {s.sin_programar > 0 ? <span className="font-bold text-orange-600">{s.sin_programar}</span> : <span className="text-gray-300">0</span>}
                                                    </td>
                                                    <td className="px-4 py-2.5 text-center font-semibold text-gray-700">{s.horas_trabajadas.toFixed(1)}</td>
                                                    <td className="px-4 py-2.5 text-center text-gray-500">{s.horas_prog.toFixed(1)}</td>
                                                    <td className="px-4 py-2.5 text-center">
                                                        {extra > 0
                                                            ? <span className="font-bold text-[#a81c24]">+{extra.toFixed(1)}</span>
                                                            : <span className="text-gray-300">—</span>}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}

                    {/* ══ DIARIO ══════════════════════════════════════════════════ */}
                    {vista === 'diario' && (
                        <div className="rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden">
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm">
                                    <thead>
                                        <tr className="border-b border-gray-100 bg-gray-50 text-xs font-bold text-gray-500 uppercase">
                                            <th className="px-4 py-3 text-left">Fecha</th>
                                            <th className="px-4 py-3 text-left">Día</th>
                                            <th className="px-4 py-3 text-center">Trabajó</th>
                                            <th className="px-4 py-3 text-center">Ausente</th>
                                            <th className="px-4 py-3 text-center">Incap.</th>
                                            <th className="px-4 py-3 text-center">Vac.</th>
                                            <th className="px-4 py-3 text-center">Permiso</th>
                                            <th className="px-4 py-3 text-center">No prog.</th>
                                            <th className="px-4 py-3 text-center">⚠ Sin prog.</th>
                                            <th className="px-4 py-3 text-center">Incompleto</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {data.resumen_diario.map(d => (
                                            <tr key={d.fecha} className={`border-b border-gray-50 hover:bg-gray-50 ${d.trabajo === 0 ? 'opacity-60' : ''}`}>
                                                <td className="px-4 py-2.5 font-semibold text-gray-700">{fmtFecha(d.fecha)}</td>
                                                <td className="px-4 py-2.5 text-gray-400">{DIAS_CORTO[isoWd(d.fecha)]}</td>
                                                <td className="px-4 py-2.5 text-center font-bold text-[#2d6a2d]">{d.trabajo}</td>
                                                <td className="px-4 py-2.5 text-center">
                                                    {d.ausente > 0 ? <span className="font-bold text-red-600">{d.ausente}</span> : <span className="text-gray-300">0</span>}
                                                </td>
                                                <td className="px-4 py-2.5 text-center text-blue-600">{d.incapacidad || '—'}</td>
                                                <td className="px-4 py-2.5 text-center text-purple-600">{d.vacaciones || '—'}</td>
                                                <td className="px-4 py-2.5 text-center text-amber-600">{d.permiso || '—'}</td>
                                                <td className="px-4 py-2.5 text-center text-gray-400">{d.no_programado || '—'}</td>
                                                <td className="px-4 py-2.5 text-center">
                                                    {d.sin_programar > 0 ? <span className="font-bold text-orange-600">{d.sin_programar}</span> : <span className="text-gray-300">—</span>}
                                                </td>
                                                <td className="px-4 py-2.5 text-center text-yellow-600">{d.incompleto || '—'}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}

                    {/* ══ INDIVIDUAL ══════════════════════════════════════════════ */}
                    {vista === 'individual' && (
                        <div className="space-y-4">

                            <div className="space-y-3">
                                {temporalesFiltrados.map(t => {
                                    const col = colapsados.has(t.uid);
                                    // Construir semanas para mini-calendario
                                    const semanas: { dias: string[] }[] = [];
                                    for (const f of diasDelMes) {
                                        const wd = isoWd(f);
                                        if (wd === 1 || semanas.length === 0) semanas.push({ dias: Array(7).fill('') });
                                        semanas[semanas.length - 1].dias[wd - 1] = f;
                                    }

                                    return (
                                        <div key={t.uid} className="rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden">
                                            {/* Cabecera clickable */}
                                            <button onClick={() => toggleColapso(t.uid)}
                                                className="w-full flex items-center justify-between px-5 py-3.5 hover:bg-gray-50 transition">
                                                <div className="flex items-center gap-3 text-left">
                                                    <div>
                                                        <p className="text-sm font-bold text-gray-900">{t.nombre}</p>
                                                        <p className="text-xs text-gray-400">{t.area ?? '—'}</p>
                                                    </div>
                                                </div>
                                                <div className="flex items-center gap-4">
                                                    {/* badges rápidos */}
                                                    <span className="text-xs font-semibold text-[#2d6a2d]">{t.conteos.trabajo ?? 0} días</span>
                                                    {(t.conteos.ausente ?? 0) > 0 && (
                                                        <span className="text-xs font-semibold text-red-600">{t.conteos.ausente} ausencias</span>
                                                    )}
                                                    <CumplimientoBadge value={t.cumplimiento_dias} label="cumpl." />
                                                    {col ? <ChevronDown className="h-4 w-4 text-gray-400" /> : <ChevronUp className="h-4 w-4 text-gray-400" />}
                                                </div>
                                            </button>

                                            {!col && (
                                                <div className="border-t border-gray-100 p-5">
                                                    <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                                                        {/* Mini-calendario */}
                                                        <div>
                                                            <p className="mb-2 text-xs font-bold text-gray-500 uppercase tracking-wide">Calendario</p>
                                                            <div className="mb-1 grid grid-cols-7 gap-0.5">
                                                                {['L','M','X','J','V','S','D'].map(d => (
                                                                    <div key={d} className="text-center text-[10px] font-bold text-gray-400">{d}</div>
                                                                ))}
                                                            </div>
                                                            {semanas.map((sem, si) => (
                                                                <div key={si} className="mb-0.5 grid grid-cols-7 gap-0.5">
                                                                    {sem.dias.map((f, di) => {
                                                                        if (!f) return <div key={di} />;
                                                                        const info = t.dias[f];
                                                                        const estado = info?.estado ?? 'no_programado';
                                                                        const cfg = ESTADO_CFG[estado];
                                                                        const num = dayjs(f).date();
                                                                        return (
                                                                            <div key={f}
                                                                                title={`${fmtFecha(f)} — ${cfg.label}${info?.entrada ? ` | ${info.entrada.slice(0,5)}–${info.salida?.slice(0,5)}` : ''}`}
                                                                                className={`flex h-7 w-full items-center justify-center rounded-md text-[11px] font-semibold
                                                                                    ${cfg.bg} ${cfg.text}`}>
                                                                                {num}
                                                                            </div>
                                                                        );
                                                                    })}
                                                                </div>
                                                            ))}
                                                            {/* Leyenda */}
                                                            <div className="mt-3 flex flex-wrap gap-1.5">
                                                                {(['trabajo','ausente','incapacidad','vacaciones','permiso','sin_programar','incompleto'] as Estado[]).map(est => {
                                                                    const cnt = t.conteos[est] ?? 0;
                                                                    if (!cnt) return null;
                                                                    return <Badge key={est} estado={est} count={cnt} />;
                                                                })}
                                                            </div>
                                                        </div>

                                                        {/* Estadísticas */}
                                                        <div className="space-y-3">
                                                            <p className="text-xs font-bold text-gray-500 uppercase tracking-wide">Métricas del mes</p>
                                                            <MetricRow label="Días laborales programados" value={t.dias_laborales_prog} />
                                                            <MetricRow label="Días trabajados" value={t.conteos.trabajo ?? 0} highlight />
                                                            <MetricRow label="Horas trabajadas" value={`${t.total_horas_trabajadas.toFixed(1)} h`} highlight />
                                                            <MetricRow label="Horas programadas" value={`${t.total_horas_prog.toFixed(1)} h`} />
                                                            <MetricRow label="Cumplimiento días"
                                                                value={t.cumplimiento_dias !== null ? `${t.cumplimiento_dias}%` : '—'}
                                                                highlight={!!t.cumplimiento_dias && t.cumplimiento_dias >= 90} />
                                                            <MetricRow label="Cumplimiento horas"
                                                                value={t.cumplimiento_horas !== null ? `${t.cumplimiento_horas}%` : '—'}
                                                                highlight={!!t.cumplimiento_horas && t.cumplimiento_horas >= 90} />
                                                            {/* Barra de progreso */}
                                                            {t.dias_laborales_prog > 0 && (
                                                                <div className="mt-2">
                                                                    <div className="mb-1 flex justify-between text-[10px] text-gray-400">
                                                                        <span>{t.conteos.trabajo ?? 0} de {t.dias_laborales_prog} días lab.</span>
                                                                        <span>{t.cumplimiento_dias ?? '—'}%</span>
                                                                    </div>
                                                                    <div className="h-1.5 overflow-hidden rounded-full bg-gray-100">
                                                                        <div className="h-full rounded-full bg-[#2d6a2d] transition-all"
                                                                            style={{ width: `${Math.min(100, t.cumplimiento_dias ?? 0)}%` }} />
                                                                    </div>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>

                                                    {/* Detalle día a día (tabla compacta) */}
                                                    <details className="mt-4">
                                                        <summary className="cursor-pointer text-xs font-semibold text-gray-500 hover:text-gray-700">
                                                            Ver detalle día a día
                                                        </summary>
                                                        <div className="mt-2 overflow-x-auto rounded-lg border border-gray-100">
                                                            <table className="w-full text-xs">
                                                                <thead>
                                                                    <tr className="bg-gray-50 text-gray-500">
                                                                        <th className="px-3 py-2 text-left">Fecha</th>
                                                                        <th className="px-3 py-2 text-left">Estado</th>
                                                                        <th className="px-3 py-2 text-center">Entrada</th>
                                                                        <th className="px-3 py-2 text-center">Salida</th>
                                                                        <th className="px-3 py-2 text-center">H. trab.</th>
                                                                        <th className="px-3 py-2 text-center">H. prog.</th>
                                                                    </tr>
                                                                </thead>
                                                                <tbody>
                                                                    {diasDelMes.map(f => {
                                                                        const info = t.dias[f];
                                                                        if (!info) return null;
                                                                        if (info.estado === 'no_programado') return null;
                                                                        const cfg = ESTADO_CFG[info.estado];
                                                                        return (
                                                                            <tr key={f} className={`border-t border-gray-50 ${cfg.bg}`}>
                                                                                <td className={`px-3 py-1.5 font-semibold ${cfg.text}`}>{fmtFecha(f)}</td>
                                                                                <td className={`px-3 py-1.5 ${cfg.text}`}>{cfg.label}</td>
                                                                                <td className="px-3 py-1.5 text-center text-gray-600">{info.entrada?.slice(0,5) ?? '—'}</td>
                                                                                <td className="px-3 py-1.5 text-center text-gray-600">{info.salida?.slice(0,5) ?? '—'}</td>
                                                                                <td className="px-3 py-1.5 text-center font-semibold text-gray-700">
                                                                                    {info.incompleto ? '⚠' : info.horas_trabajadas !== null ? `${info.horas_trabajadas.toFixed(2)}h` : '—'}
                                                                                </td>
                                                                                <td className="px-3 py-1.5 text-center text-gray-500">
                                                                                    {info.horas_prog !== null ? `${info.horas_prog.toFixed(2)}h` : '—'}
                                                                                </td>
                                                                            </tr>
                                                                        );
                                                                    })}
                                                                </tbody>
                                                            </table>
                                                        </div>
                                                    </details>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {/* ══ ALERTAS ══════════════════════════════════════════════════ */}
                    {vista === 'alertas' && (
                        <div className="space-y-4">
                            {/* Ausentes sin justificar + trabajaron sin programar */}
                            {data.alertas.length === 0 && data.conflictos.length === 0 ? (
                                <div className="rounded-xl border border-[#eaf3d3] bg-[#f7fbf0] p-10 text-center">
                                    <p className="text-sm font-semibold text-[#5e7a15]">✓ Sin alertas este mes</p>
                                </div>
                            ) : (
                                <>
                                    {data.alertas.length > 0 && (
                                        <div className="rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden">
                                            <div className="border-b border-gray-100 px-5 py-3 flex items-center gap-2">
                                                <AlertTriangle className="h-4 w-4 text-orange-500" />
                                                <h2 className="text-sm font-bold text-gray-700">Alertas ({data.alertas.length})</h2>
                                            </div>
                                            <table className="w-full text-sm">
                                                <thead>
                                                    <tr className="border-b border-gray-100 bg-gray-50 text-xs font-bold text-gray-500 uppercase">
                                                        <th className="px-4 py-3 text-left">Temporal</th>
                                                        <th className="px-4 py-3 text-left">Fecha</th>
                                                        <th className="px-4 py-3 text-left">Tipo</th>
                                                        <th className="px-4 py-3 text-center">Entrada</th>
                                                        <th className="px-4 py-3 text-center">Salida</th>
                                                        <th className="px-4 py-3 text-center">H. prog.</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {data.alertas.map((a, i) => (
                                                        <tr key={i} className={`border-b border-gray-50 ${a.tipo.includes('sin') ? 'bg-orange-50' : 'bg-red-50'}`}>
                                                            <td className="px-4 py-2.5 font-semibold text-gray-800">{a.nombre}</td>
                                                            <td className="px-4 py-2.5 text-gray-600">{fmtFecha(a.fecha)}</td>
                                                            <td className="px-4 py-2.5">
                                                                <span className={`text-xs font-semibold ${a.tipo.includes('sin') ? 'text-orange-700' : 'text-red-700'}`}>
                                                                    {a.tipo}
                                                                </span>
                                                            </td>
                                                            <td className="px-4 py-2.5 text-center text-gray-600">{a.entrada?.slice(0,5) ?? '—'}</td>
                                                            <td className="px-4 py-2.5 text-center text-gray-600">{a.salida?.slice(0,5) ?? '—'}</td>
                                                            <td className="px-4 py-2.5 text-center text-gray-500">
                                                                {a.horas_prog !== null && a.horas_prog !== undefined ? `${a.horas_prog.toFixed(2)}h` : '—'}
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}

                                    {data.conflictos.length > 0 && (
                                        <div className="rounded-xl border border-red-200 bg-white shadow-sm overflow-hidden">
                                            <div className="border-b border-red-100 bg-red-50 px-5 py-3 flex items-center gap-2">
                                                <AlertTriangle className="h-4 w-4 text-[#a81c24]" />
                                                <h2 className="text-sm font-bold text-[#a81c24]">Conflictos a revisar ({data.conflictos.length})</h2>
                                                <span className="text-xs text-red-600">Marcación + novedad el mismo día — revisar manualmente</span>
                                            </div>
                                            <table className="w-full text-sm">
                                                <thead>
                                                    <tr className="border-b border-gray-100 bg-gray-50 text-xs font-bold text-gray-500 uppercase">
                                                        <th className="px-4 py-3 text-left">Temporal</th>
                                                        <th className="px-4 py-3 text-left">Fecha</th>
                                                        <th className="px-4 py-3 text-left">Detalle</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {data.conflictos.map((c, i) => (
                                                        <tr key={i} className="border-b border-gray-50 bg-red-50">
                                                            <td className="px-4 py-2.5 font-semibold text-gray-800">{c.nombre}</td>
                                                            <td className="px-4 py-2.5 text-gray-600">{fmtFecha(c.fecha)}</td>
                                                            <td className="px-4 py-2.5 text-red-700 text-xs">{c.detalle}</td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                    )}
                </>
            )}
        </div>
    );
}

// ─── Sub-componentes ──────────────────────────────────────────────────────────

function StatCard({ label, value, color = 'neutral' }: { label: string; value: string | number; color?: 'green' | 'red' | 'neutral' }) {
    const textColor = color === 'green' ? 'text-[#2d6a2d]' : color === 'red' ? 'text-[#a81c24]' : 'text-gray-800';
    return (
        <div className="rounded-xl border border-gray-200 bg-white p-5 text-center shadow-sm">
            <p className={`text-3xl font-black ${textColor}`}>{value}</p>
            <p className="mt-1 text-xs font-semibold text-gray-400 uppercase tracking-wide">{label}</p>
        </div>
    );
}

function CumplimientoBadge({ value, label }: { value: number | null; label?: string }) {
    if (value === null) return <span className="text-gray-300 text-xs">—</span>;
    const color = value >= 90 ? 'text-[#2d6a2d]' : value >= 70 ? 'text-amber-600' : 'text-[#a81c24]';
    return <span className={`text-xs font-bold ${color}`}>{value}%{label ? ` ${label}` : ''}</span>;
}

function MetricRow({ label, value, highlight = false }: { label: string; value: string | number; highlight?: boolean }) {
    return (
        <div className="flex items-center justify-between border-b border-gray-50 py-1">
            <span className="text-xs text-gray-500">{label}</span>
            <span className={`text-xs font-bold ${highlight ? 'text-[#2d6a2d]' : 'text-gray-700'}`}>{value}</span>
        </div>
    );
}

ConsolidadoTemporales.layout = (page: React.ReactNode) => (
    <MainLayout RouteNavbar={(page as any).props.currentRouteName}>{page}</MainLayout>
);
