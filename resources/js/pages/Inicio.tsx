import MainLayout from '@/Layouts/MainLayout';
import { usePage } from '@inertiajs/react';
import React from 'react';
import {
    Bar,
    BarChart,
    CartesianGrid,
    Legend,
    Line,
    LineChart,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from 'recharts';

interface TrendPoint  { fecha: string; presentes: number; }
interface AreaPoint   { area: string; presentes: number; faltas: number; }
interface HorasTrend  { fecha: string; horas: number; }
interface HorasArea   { area: string; horas: number; }

interface StatsNomina {
    totalEmpleados: number;
    totalAreas: number;
    horasMes: number;
    empleadosConConsolidado: number;
}

interface PageProps {
    currentRouteName: string;
    isAdminNomina: boolean;
    trendData: TrendPoint[];
    areaData: AreaPoint[];
    horasTrendData: HorasTrend[];
    horasAreaData: HorasArea[];
    statsNomina: StatsNomina;
}

const fmt = (n: number) => n.toLocaleString('es-CO');

const Inicio = () => {
    const {
        isAdminNomina = false,
        trendData = [], areaData = [],
        horasTrendData = [], horasAreaData = [],
        statsNomina = { totalEmpleados: 0, totalAreas: 0, horasMes: 0, empleadosConConsolidado: 0 },
    } = usePage().props as unknown as PageProps;

    const hasTrend      = trendData.some((d) => d.presentes > 0);
    const hasArea       = areaData.length > 0;
    const hasHorasTrend = horasTrendData.some((d) => d.horas > 0);
    const hasHorasArea  = horasAreaData.length > 0;

    return (
        <div className="mx-auto max-w-7xl space-y-10 px-6 py-10">

            {/* HERO */}
            <section className="space-y-3 text-center">
                <h1 className="text-3xl font-semibold text-[#a81c24]">Sistema de Gestión de Tiempos y Asistencias</h1>
                <p className="mx-auto max-w-2xl text-base text-gray-600">
                    Plataforma web diseñada para automatizar el control de la jornada laboral mediante integración biométrica y procesamiento
                    inteligente de datos.
                </p>
            </section>

            {/* ══════════ GRÁFICAS ADMIN NÓMINA ══════════ */}
            {isAdminNomina && (
                <>
                    {/* Tarjetas resumen */}
                    <section className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                        {[
                            { label: 'Empleados activos',       value: fmt(statsNomina.totalEmpleados) },
                            { label: 'Áreas',                   value: fmt(statsNomina.totalAreas) },
                            { label: 'Horas totales (mes)',      value: fmt(statsNomina.horasMes) + ' h' },
                            { label: 'Empleados consolidados',  value: fmt(statsNomina.empleadosConConsolidado) },
                        ].map((c) => (
                            <div key={c.label} className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm text-center">
                                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{c.label}</p>
                                <p className="mt-2 text-2xl font-bold text-[#a81c24]">{c.value}</p>
                            </div>
                        ))}
                    </section>

                    <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">

                        {/* Tendencia horas */}
                        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
                            <h2 className="mb-1 text-base font-semibold text-[#a81c24]">Horas consolidadas por día</h2>
                            <p className="mb-4 text-xs text-gray-500">Total horas registradas — últimos 30 días</p>
                            {hasHorasTrend ? (
                                <ResponsiveContainer width="100%" height={220}>
                                    <LineChart data={horasTrendData} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
                                        <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                                        <XAxis dataKey="fecha" tick={{ fontSize: 10 }} interval={4} tickLine={false} />
                                        <YAxis tick={{ fontSize: 10 }} tickLine={false} axisLine={false} allowDecimals={false} />
                                        <Tooltip
                                            contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e5e7eb' }}
                                            formatter={(v: number) => [v + ' h', 'Horas']}
                                        />
                                        <Line type="monotone" dataKey="horas" stroke="#a81c24" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                                    </LineChart>
                                </ResponsiveContainer>
                            ) : (
                                <div className="flex h-[220px] items-center justify-center text-sm text-gray-400">Sin consolidados en los últimos 30 días</div>
                            )}
                        </div>

                        {/* Horas por área */}
                        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
                            <h2 className="mb-1 text-base font-semibold text-[#a81c24]">Horas por área (mes actual)</h2>
                            <p className="mb-4 text-xs text-gray-500">Total horas consolidadas por área este mes</p>
                            {hasHorasArea ? (
                                <ResponsiveContainer width="100%" height={220}>
                                    <BarChart data={horasAreaData} margin={{ top: 4, right: 8, left: -20, bottom: 0 }} barSize={16}>
                                        <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" vertical={false} />
                                        <XAxis dataKey="area" tick={{ fontSize: 9 }} tickLine={false} interval={0} angle={-30} textAnchor="end" height={48} />
                                        <YAxis tick={{ fontSize: 10 }} tickLine={false} axisLine={false} allowDecimals={false} />
                                        <Tooltip
                                            contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e5e7eb' }}
                                            formatter={(v: number) => [v + ' h', 'Horas']}
                                        />
                                        <Bar dataKey="horas" name="Horas" fill="#95c020" radius={[3, 3, 0, 0]} />
                                    </BarChart>
                                </ResponsiveContainer>
                            ) : (
                                <div className="flex h-[220px] items-center justify-center text-sm text-gray-400">Sin consolidados este mes</div>
                            )}
                        </div>
                    </section>
                </>
            )}

            {/* ══════════ GRÁFICAS ADMIN NORMAL ══════════ */}
            {!isAdminNomina && (
                <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">

                    <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
                        <h2 className="mb-1 text-base font-semibold text-[#a81c24]">Tendencia de asistencia</h2>
                        <p className="mb-4 text-xs text-gray-500">Empleados presentes por día — últimos 30 días</p>
                        {hasTrend ? (
                            <ResponsiveContainer width="100%" height={220}>
                                <LineChart data={trendData} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
                                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                                    <XAxis dataKey="fecha" tick={{ fontSize: 10 }} interval={4} tickLine={false} />
                                    <YAxis tick={{ fontSize: 10 }} tickLine={false} axisLine={false} allowDecimals={false} />
                                    <Tooltip
                                        contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e5e7eb' }}
                                        formatter={(v: number) => [v, 'Presentes']}
                                    />
                                    <Line type="monotone" dataKey="presentes" stroke="#a81c24" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                                </LineChart>
                            </ResponsiveContainer>
                        ) : (
                            <div className="flex h-[220px] items-center justify-center text-sm text-gray-400">Sin marcaciones en los últimos 30 días</div>
                        )}
                    </div>

                    <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
                        <h2 className="mb-1 text-base font-semibold text-[#a81c24]">Asistencia por área</h2>
                        <p className="mb-4 text-xs text-gray-500">Empleados presentes vs. ausentes — últimos 30 días</p>
                        {hasArea ? (
                            <ResponsiveContainer width="100%" height={220}>
                                <BarChart data={areaData} margin={{ top: 4, right: 8, left: -20, bottom: 0 }} barSize={14}>
                                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" vertical={false} />
                                    <XAxis dataKey="area" tick={{ fontSize: 9 }} tickLine={false} interval={0} angle={-30} textAnchor="end" height={48} />
                                    <YAxis tick={{ fontSize: 10 }} tickLine={false} axisLine={false} allowDecimals={false} />
                                    <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e5e7eb' }} />
                                    <Legend wrapperStyle={{ fontSize: 11 }} />
                                    <Bar dataKey="presentes" name="Presentes" fill="#95c020" radius={[3, 3, 0, 0]} />
                                    <Bar dataKey="faltas"    name="Ausentes"  fill="#a81c24" radius={[3, 3, 0, 0]} />
                                </BarChart>
                            </ResponsiveContainer>
                        ) : (
                            <div className="flex h-[220px] items-center justify-center text-sm text-gray-400">Sin datos de áreas en los últimos 30 días</div>
                        )}
                    </div>
                </section>
            )}

            {/* INTRODUCCIÓN */}
            <section className="rounded-xl border border-[#95c020]/60 bg-white p-8 shadow-sm">
                <h2 className="mb-4 text-xl font-semibold text-[#a81c24]">Introducción</h2>
                <p className="leading-relaxed text-gray-600">
                    El presente proyecto consiste en el desarrollo de un
                    <strong> Sistema de Gestión de Tiempos y Asistencias</strong>, diseñado para automatizar el control de la jornada laboral mediante
                    la integración de hardware biométrico y una plataforma web robusta.
                    <br /><br />
                    La solución centraliza la información capturada por dispositivos <strong>ZKTeco</strong>, eliminando procesos manuales y errores
                    en el cálculo de horas trabajadas. Utilizando el framework <strong>Laravel</strong>, el sistema transforma registros crudos en
                    información confiable para la toma de decisiones administrativas.
                </p>
            </section>

            {/* OBJETIVOS */}
            <section className="space-y-6">
                <h2 className="text-center text-2xl font-semibold text-[#a81c24]">Objetivos del Proyecto</h2>
                <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                    <div className="rounded-xl border border-[#95c020]/60 bg-white p-6 shadow-sm">
                        <h3 className="mb-2 font-semibold text-[#a81c24]">Objetivo General</h3>
                        <p className="text-gray-600">
                            Desarrollar una plataforma web integral que gestione la asistencia de empleados, permitiendo la sincronización con
                            dispositivos biométricos y la generación automatizada de consolidados de horas.
                        </p>
                    </div>
                    <div className="rounded-xl border border-[#95c020]/60 bg-white p-6 shadow-sm">
                        <h3 className="mb-2 font-semibold text-[#a81c24]">Objetivos Específicos</h3>
                        <ul className="list-inside list-disc space-y-2 text-gray-600">
                            <li>Integrar dispositivos biométricos ZKTeco para extracción de registros.</li>
                            <li>Administrar empleados, áreas y programaciones laborales.</li>
                            <li>Calcular automáticamente horas ordinarias, extras y recargos.</li>
                            <li>Generar reportes y consolidados exportables para nómina.</li>
                        </ul>
                    </div>
                </div>
            </section>

            {/* MÓDULOS */}
            <section className="space-y-6">
                <h2 className="text-center text-2xl font-semibold text-[#a81c24]">Módulos del Sistema</h2>
                <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
                    {[
                        { title: 'Empleados',      desc: 'Gestión de datos personales, identificación biométrica y asignación a áreas.' },
                        { title: 'Programaciones', desc: 'Definición de horarios, turnos rotativos y calendarios laborales.' },
                        { title: 'Dispositivos',   desc: 'Configuración de conexión y sincronización con terminales ZKTeco.' },
                        { title: 'Reportes',       desc: 'Generación de hojas de tiempo y consolidados por período.' },
                    ].map((m) => (
                        <div key={m.title} className="rounded-xl border border-[#95c020]/60 bg-white p-6 shadow-sm transition hover:shadow-md">
                            <h3 className="mb-2 font-semibold text-[#a81c24]">{m.title}</h3>
                            <p className="text-sm text-gray-600">{m.desc}</p>
                        </div>
                    ))}
                </div>
            </section>

            {/* ALCANCE */}
            <section className="rounded-xl bg-[#a81c24] p-8 text-gray-100">
                <h2 className="mb-4 text-xl font-semibold">Alcance Técnico</h2>
                <p className="leading-relaxed text-gray-300">
                    El sistema está desarrollado bajo una arquitectura
                    <strong> MVC (Modelo–Vista–Controlador)</strong> utilizando el framework <strong>Laravel</strong>, garantizando seguridad,
                    escalabilidad y eficiencia en el manejo de bases de datos relacionales.
                    <br /><br />
                    La comunicación con los dispositivos biométricos se realiza mediante protocolos de red compatibles con el IP y SDK de
                    <strong> ZKTeco</strong>, asegurando la integridad y trazabilidad de cada marcación registrada.
                </p>
            </section>

        </div>
    );
};

Inicio.layout = (page: React.ReactNode) => <MainLayout RouteNavbar={(page as any).props.currentRouteName}>{page}</MainLayout>;

export default Inicio;
