import MainLayout from '@/Layouts/MainLayout';
import { Link, usePage } from '@inertiajs/react';
import { Activity, AlertTriangle, Clock, TrendingDown, TrendingUp, Users } from 'lucide-react';
import React from 'react';
import {
    Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart,
    ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';

interface TrendPoint    { fecha: string; presentes: number; }
interface AreaPoint     { area: string; presentes: number; ausentes: number; }
interface HoraPoint     { hora: string; total: number; }
interface AusenciaTipo  { type: string; total: number; }

interface PageProps {
    currentRouteName: string;
    presentesHoy:     number;
    presentesAyer:    number;
    marcacionesHoy:   number;
    programadosHoy:   number;
    porcentajeHoy:    number;
    sinMarcarHoy:     number;
    sinTurnoHoy:      number;
    tardanzasHoy:     number;
    ausenciasHoy:     number;
    ausenciasPorTipo: AusenciaTipo[];
    horaData:         HoraPoint[];
    trendData:        TrendPoint[];
    areaData:         AreaPoint[];
}

const fmt = (n: number) => n.toLocaleString('es-CO');

const PIE_COLORS = ['#a81c24', '#95c020', '#f59e0b', '#3b82f6', '#8b5cf6', '#6b7280'];

export default function AsistenciaDashboard() {
    const {
        presentesHoy, presentesAyer, marcacionesHoy, programadosHoy,
        porcentajeHoy, sinMarcarHoy, sinTurnoHoy = 0, tardanzasHoy, ausenciasHoy,
        ausenciasPorTipo = [], horaData = [], trendData = [], areaData = [],
    } = usePage().props as unknown as PageProps;

    const diff     = presentesHoy - presentesAyer;
    const hasTrend = trendData.some((d) => d.presentes > 0);
    const hasArea  = areaData.length > 0;
    const hasHora  = horaData.some((d) => d.total > 0);
    const hasTipo  = ausenciasPorTipo.length > 0;

    // Fecha de hoy en formato ISO, para enlazar a las marcaciones del día.
    const hoy = new Date().toLocaleDateString('en-CA');

    const cards = [
        {
            label: 'Marcaciones hoy',
            value: fmt(marcacionesHoy),
            icon: <Activity size={20} />,
            sub: 'Total registros del día',
            // Abre la consulta de marcaciones ya filtrada por el día de hoy.
            href: `/marcaciones-por-cedula?desde=${hoy}&hasta=${hoy}`,
            trend: 'flat' as const,
            color: 'border-blue-200 bg-blue-50',
            iconColor: 'text-blue-500',
        },
        {
            label: 'Sin marcar hoy',
            value: fmt(sinMarcarHoy),
            icon: <Users size={20} />,
            sub: 'Programados sin marcación',
            trend: sinMarcarHoy === 0 ? 'up' : sinMarcarHoy > 10 ? 'down' : 'flat',
            color: sinMarcarHoy === 0 ? 'border-[#95c020] bg-[#f5faeb]' : sinMarcarHoy > 10 ? 'border-red-200 bg-red-50' : 'border-yellow-200 bg-yellow-50',
            iconColor: sinMarcarHoy === 0 ? 'text-[#95c020]' : sinMarcarHoy > 10 ? 'text-[#a81c24]' : 'text-yellow-500',
        },
        {
            label: 'Tardanzas hoy',
            value: fmt(tardanzasHoy),
            icon: <Clock size={20} />,
            sub: 'Llegaron >15 min tarde',
            trend: tardanzasHoy === 0 ? 'up' : tardanzasHoy > 5 ? 'down' : 'flat',
            color: tardanzasHoy === 0 ? 'border-[#95c020] bg-[#f5faeb]' : tardanzasHoy > 5 ? 'border-red-200 bg-red-50' : 'border-yellow-200 bg-yellow-50',
            iconColor: tardanzasHoy === 0 ? 'text-[#95c020]' : tardanzasHoy > 5 ? 'text-[#a81c24]' : 'text-yellow-500',
        },
        {
            label: 'Sin turno hoy',
            value: fmt(sinTurnoHoy),
            icon: <AlertTriangle size={20} />,
            sub: 'Marcaron sin programación',
            trend: sinTurnoHoy === 0 ? 'up' : sinTurnoHoy > 3 ? 'down' : 'flat',
            color: sinTurnoHoy === 0 ? 'border-[#95c020] bg-[#f5faeb]' : sinTurnoHoy > 3 ? 'border-red-200 bg-red-50' : 'border-yellow-200 bg-yellow-50',
            iconColor: sinTurnoHoy === 0 ? 'text-[#95c020]' : sinTurnoHoy > 3 ? 'text-[#a81c24]' : 'text-yellow-500',
        },
    ];

    return (
        <div className="min-h-screen bg-gray-50">
            <div className="mx-auto max-w-7xl space-y-6 px-6 py-8">

                {/* Encabezado */}
                <div>
                    <h1 className="text-2xl font-bold text-[#a81c24]">Dashboard de Asistencia</h1>
                    <p className="mt-1 text-sm text-gray-500">Marcaciones vs empleados activos — últimos 30 días</p>
                </div>

                {/* Tarjetas */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {cards.map((c) => {
                        const contenido = (
                            <>
                                <div className="flex items-center justify-between">
                                    <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-500 leading-tight">{c.label}</span>
                                    <span className={c.iconColor}>{c.icon}</span>
                                </div>
                                <div className="mt-3">
                                    <span className="text-2xl font-bold text-gray-800">{c.value}</span>
                                </div>
                                <div className={`mt-1 flex items-center gap-1 text-xs font-medium ${
                                    c.trend === 'up' ? 'text-[#95c020]' : c.trend === 'down' ? 'text-[#a81c24]' : 'text-gray-400'
                                }`}>
                                    {c.trend === 'up'   && <TrendingUp size={11} />}
                                    {c.trend === 'down' && <TrendingDown size={11} />}
                                    {c.sub}
                                </div>
                            </>
                        );

                        const clases = `block rounded-xl border p-4 shadow-sm ${c.color}`;

                        // Sólo las tarjetas con destino se vuelven enlace; el
                        // resto siguen siendo un bloque sin interacción, para no
                        // sugerir un clic que no lleva a ninguna parte.
                        return c.href ? (
                            <Link
                                key={c.label}
                                href={c.href}
                                title={`Ver ${c.label.toLowerCase()}`}
                                className={`${clases} transition hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-[#a81c24] focus-visible:ring-offset-2`}
                            >
                                {contenido}
                            </Link>
                        ) : (
                            <div key={c.label} className={clases}>
                                {contenido}
                            </div>
                        );
                    })}
                </div>

                {/* Fila 2: Tendencia + Histograma por hora */}
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">

                    {/* Línea de tendencia */}
                    <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
                        <h2 className="mb-1 text-sm font-semibold text-gray-800">Tendencia de asistencia</h2>
                        <p className="mb-4 text-xs text-gray-400">Empleados presentes por día — últimos 30 días</p>
                        {hasTrend ? (
                            <ResponsiveContainer width="100%" height={220}>
                                <LineChart data={trendData} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
                                    <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" />
                                    <XAxis dataKey="fecha" tick={{ fontSize: 10 }} tickLine={false} interval={4} />
                                    <YAxis tick={{ fontSize: 10 }} tickLine={false} axisLine={false} allowDecimals={false} />
                                    <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e5e7eb' }} formatter={(v: number) => [v, 'Presentes']} />
                                    <Line type="monotone" dataKey="presentes" stroke="#a81c24" strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} />
                                </LineChart>
                            </ResponsiveContainer>
                        ) : (
                            <div className="flex h-[220px] items-center justify-center rounded-lg bg-gray-50 text-sm text-gray-400">Sin marcaciones en los últimos 30 días</div>
                        )}
                    </div>

                    {/* Histograma por hora */}
                    <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
                        <h2 className="mb-1 text-sm font-semibold text-gray-800">Marcaciones por hora</h2>
                        <p className="mb-4 text-xs text-gray-400">Distribución de registros del día de hoy</p>
                        {hasHora ? (
                            <ResponsiveContainer width="100%" height={220}>
                                <BarChart data={horaData} margin={{ top: 4, right: 8, left: -20, bottom: 0 }} barSize={14}>
                                    <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" vertical={false} />
                                    <XAxis dataKey="hora" tick={{ fontSize: 9 }} tickLine={false} interval={1} />
                                    <YAxis tick={{ fontSize: 10 }} tickLine={false} axisLine={false} allowDecimals={false} />
                                    <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e5e7eb' }} formatter={(v: number) => [v, 'Marcaciones']} />
                                    <Bar dataKey="total" name="Marcaciones" radius={[3, 3, 0, 0]}>
                                        {horaData.map((_, i) => <Cell key={i} fill="#3b82f6" />)}
                                    </Bar>
                                </BarChart>
                            </ResponsiveContainer>
                        ) : (
                            <div className="flex h-[220px] items-center justify-center rounded-lg bg-gray-50 text-sm text-gray-400">Sin marcaciones hoy</div>
                        )}
                    </div>
                </div>

                {/* Fila 3: Barras por área + Dona ausencias */}
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">

                    {/* Barras por área — ocupa 2/3, scroll horizontal */}
                    <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm lg:col-span-2">
                        <h2 className="mb-1 text-sm font-semibold text-gray-800">Asistencia por área</h2>
                        <p className="mb-4 text-xs text-gray-400">Presentes vs ausentes — últimos 30 días (todas las áreas)</p>
                        {hasArea ? (
                            <div className="overflow-x-auto">
                                <div style={{ width: Math.max(700, areaData.length * 52) }}>
                                    <BarChart width={Math.max(700, areaData.length * 52)} height={300} data={areaData} margin={{ top: 4, right: 8, left: 0, bottom: 80 }} barSize={18} barGap={3}>
                                        <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" vertical={false} />
                                        <XAxis dataKey="area" tick={{ fontSize: 10 }} tickLine={false} interval={0} angle={-40} textAnchor="end" height={90} />
                                        <YAxis tick={{ fontSize: 10 }} tickLine={false} axisLine={false} allowDecimals={false} />
                                        <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e5e7eb' }} />
                                        <Legend wrapperStyle={{ fontSize: 11 }} verticalAlign="top" />
                                        <Bar dataKey="presentes" name="Presentes" fill="#95c020" radius={[3, 3, 0, 0]} />
                                        <Bar dataKey="ausentes"  name="Ausentes"  fill="#a81c24" radius={[3, 3, 0, 0]} />
                                    </BarChart>
                                </div>
                            </div>
                        ) : (
                            <div className="flex h-[300px] items-center justify-center rounded-lg bg-gray-50 text-sm text-gray-400">Sin datos de áreas</div>
                        )}
                    </div>

                    {/* Dona ausencias por tipo — ocupa 1/3 */}
                    <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
                        <h2 className="mb-1 text-sm font-semibold text-gray-800">Ausencias por tipo</h2>
                        <p className="mb-4 text-xs text-gray-400">Últimos 30 días</p>
                        {hasTipo ? (
                            <>
                                <ResponsiveContainer width="100%" height={200}>
                                    <PieChart>
                                        <Pie data={ausenciasPorTipo} dataKey="total" nameKey="type" cx="50%" cy="50%" outerRadius={75} innerRadius={40}>
                                            {ausenciasPorTipo.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                                        </Pie>
                                        <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e5e7eb' }} formatter={(v: number, name: string) => [v, name]} />
                                    </PieChart>
                                </ResponsiveContainer>
                                <div className="mt-2 space-y-1">
                                    {ausenciasPorTipo.map((t, i) => (
                                        <div key={t.type} className="flex items-center justify-between text-xs">
                                            <div className="flex items-center gap-1.5">
                                                <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: PIE_COLORS[i % PIE_COLORS.length] }} />
                                                <span className="capitalize text-gray-600">{t.type}</span>
                                            </div>
                                            <span className="font-semibold text-gray-700">{t.total}</span>
                                        </div>
                                    ))}
                                </div>
                            </>
                        ) : (
                            <div className="flex h-[280px] items-center justify-center rounded-lg bg-gray-50 text-sm text-gray-400">Sin ausencias registradas</div>
                        )}
                    </div>
                </div>

            </div>
        </div>
    );
}

AsistenciaDashboard.layout = (page: React.ReactNode) =>
    <MainLayout RouteNavbar={(page as any).props.currentRouteName}>{page}</MainLayout>;
