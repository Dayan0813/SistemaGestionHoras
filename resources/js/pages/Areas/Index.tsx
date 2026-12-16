import { Link, usePage } from '@inertiajs/react';
import axios from 'axios';
import { ChevronDown, ChevronUp, Plus, Search } from 'lucide-react';
import { useState } from 'react';
import CreateAreaModal from './CreateAreaModal';

interface HighSeasonRange {
    start: string;
    end: string;
}

/* =========================
   TIPOS LOCALES
========================= */

const GRUPO_ORDER = ['Atracciones', 'Alimentos', 'Mantenimiento', 'Administración', 'Seguridad'];

interface Area {
    id: number;
    nombre: string;
    descripcion: string | null;
    centro_costo: string;
    grupo: string | null;
    total: number;
    activos: number;
    inactivos: number;
}

interface EligibleEmployee {
    uid: string;
    name: string;
}

interface Props {
    areas: Area[];
    eligibleEmployees: EligibleEmployee[];
    highSeasonRanges: HighSeasonRange[];
    vacationReminderMonths: number;
}

const formatRangeLabel = (range: HighSeasonRange) => {
    const fmt = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' });
    return `${fmt(range.start)} – ${fmt(range.end)}`;
};

/* =========================
   COMPONENTE
========================= */

export default function Index({
    areas,
    eligibleEmployees,
    highSeasonRanges,
    vacationReminderMonths: initialVacationReminderMonths,
}: Props) {
    const [showCreate, setShowCreate] = useState(false);
    const [search, setSearch] = useState('');
    const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

    const toggleGroup = (grupo: string) =>
        setCollapsedGroups((prev) => { const n = new Set(prev); n.has(grupo) ? n.delete(grupo) : n.add(grupo); return n; });
    const { flash, auth } = usePage().props as unknown as { flash?: { success?: string }; auth?: { user?: { permissions?: string[] } } };
    const canManageAreas = auth?.user?.permissions?.includes('areas.gestionar') ?? false;

    // Meses de anticipación con que se avisa a un coordinador que una reserva de mes de
    // vacaciones (sin fechas todavía) ya necesita fechas exactas — ver PlanVacaciones.tsx.
    const [vacationReminderMonths, setVacationReminderMonths] = useState(initialVacationReminderMonths);
    const [savingReminderMonths, setSavingReminderMonths] = useState(false);

    const saveReminderMonths = (value: number) => {
        const previous = vacationReminderMonths;
        setVacationReminderMonths(value);
        setSavingReminderMonths(true);
        axios
            .put(route('areas.updateVacationReminderMonths'), { vacation_reminder_months: value })
            .catch(() => setVacationReminderMonths(previous))
            .finally(() => setSavingReminderMonths(false));
    };

    return (
        <div className="m-12">
            <div className="mb-6 flex items-center justify-between">
                <h1 className="text-2xl font-bold text-gray-900">Áreas</h1>
                {canManageAreas && (
                    <button
                        onClick={() => setShowCreate(true)}
                        className="flex items-center rounded-lg border border-[#95c020] px-4 py-2 font-bold text-[#95c020] hover:bg-[#95c020] hover:text-white"
                    >
                        <Plus className="mr-2" size={18} /> Nueva Área
                    </button>
                )}
            </div>

            {flash?.success && <div className="mb-6 rounded bg-green-100 p-3 text-green-700">{flash.success}</div>}

            {canManageAreas && (
                <div className="mb-6 rounded-xl border border-gray-200 bg-white p-5">
                    <p className="text-sm font-semibold text-gray-900">Temporada alta (global)</p>
                    <p className="mt-1 mb-3 text-xs text-gray-500">
                        Se define en el Calendario operativo: los días cuyo tipo está marcado como "Temporada alta" (por ejemplo, C). Dentro de la
                        temporada alta no rige el horario corto de lunes (hasta medio día) y martes (hasta las 4:00pm) de las áreas de jornada fija.
                    </p>

                    {highSeasonRanges.length > 0 ? (
                        <ul className="mb-3 space-y-1.5">
                            {highSeasonRanges.map((range) => (
                                <li
                                    key={`${range.start}-${range.end}`}
                                    className="rounded-lg bg-[#eaf3d3] px-3 py-2 text-xs font-semibold text-[#5e7a15]"
                                >
                                    {formatRangeLabel(range)}
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="mb-3 text-xs text-gray-400">Todavía no hay días de temporada alta en el calendario operativo.</p>
                    )}

                    <Link
                        href={route('operatingCalendar.index')}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#a81c24] px-3 py-1.5 text-xs font-bold text-[#a81c24] hover:bg-[#a81c24] hover:text-white"
                    >
                        Configurar en el Calendario operativo
                    </Link>
                </div>
            )}

            {canManageAreas && (
                <div className="mb-6 rounded-xl border border-gray-200 bg-white p-5">
                    <p className="text-sm font-semibold text-gray-900">Aviso de vacaciones sin fecha definir</p>
                    <p className="mt-1 mb-3 text-xs text-gray-500">
                        Un coordinador puede reservar solo el MES de una tanda de vacaciones (sin fechas exactas todavía). Cuántos meses antes de ese
                        mes se le avisa que ya debe definir las fechas.
                    </p>
                    <label className="flex items-center gap-2 text-xs font-semibold text-gray-500">
                        Meses de anticipación
                        <input
                            type="number"
                            min={1}
                            max={12}
                            value={vacationReminderMonths}
                            disabled={savingReminderMonths}
                            onChange={(e) => saveReminderMonths(Number(e.target.value))}
                            className="mt-1 block w-20 rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-800"
                        />
                    </label>
                </div>
            )}

            <div className="mb-6 relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                <input
                    type="text"
                    placeholder="Buscar área..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-4 text-sm text-gray-700 placeholder-gray-400 focus:border-[#a81c24] focus:outline-none"
                />
            </div>

            {(() => {
                const filtered = areas.filter((a) =>
                    a.nombre.toLowerCase().includes(search.toLowerCase()) ||
                    (a.centro_costo ?? '').toLowerCase().includes(search.toLowerCase())
                );
                const grouped = new Map<string, Area[]>();
                for (const area of filtered) {
                    const g = area.grupo ?? 'Sin grupo';
                    if (!grouped.has(g)) grouped.set(g, []);
                    grouped.get(g)!.push(area);
                }
                const sortedGroups = [...grouped.keys()].sort((a, b) => {
                    const ia = GRUPO_ORDER.indexOf(a);
                    const ib = GRUPO_ORDER.indexOf(b);
                    if (ia === -1 && ib === -1) return a.localeCompare(b);
                    if (ia === -1) return 1;
                    if (ib === -1) return -1;
                    return ia - ib;
                });
                return sortedGroups.map((grupo) => {
                    const isCollapsed = collapsedGroups.has(grupo);
                    const count = grouped.get(grupo)!.length;
                    return (
                    <div key={grupo} className="mb-8">
                        <button
                            onClick={() => toggleGroup(grupo)}
                            className="mb-4 flex w-full items-center gap-3 text-left"
                        >
                            {isCollapsed
                                ? <ChevronDown className="h-4 w-4 text-gray-400 shrink-0" />
                                : <ChevronUp className="h-4 w-4 text-gray-400 shrink-0" />}
                            <span className="text-xs font-bold tracking-widest text-gray-400 uppercase">{grupo}</span>
                            <div className="flex-1 border-t border-gray-200" />
                            <span className="text-xs text-gray-400">{count} área{count !== 1 ? 's' : ''}</span>
                        </button>
                        {!isCollapsed && <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
                            {grouped.get(grupo)!.map((area) => (
                                <Link
                                    key={area.id}
                                    href={route('areas.show', area.id)}
                                    className="rounded-xl border border-[#a81c24] bg-white p-6 shadow transition hover:shadow-md"
                                >
                                    <h3 className="text-lg font-bold">{area.nombre}</h3>
                                    <p className="mt-1 text-sm text-gray-500">{area.descripcion || 'Sin descripción'}</p>
                                    <div className="mt-6 grid grid-cols-3 text-center">
                                        <div>
                                            <p className="text-xl font-bold">{area.total}</p>
                                            <span className="text-xs text-gray-500">Total</span>
                                        </div>
                                        <div className="text-green-600">
                                            <p className="text-xl font-bold">{area.activos}</p>
                                            <span className="text-xs">Activos</span>
                                        </div>
                                        <div className="text-red-600">
                                            <p className="text-xl font-bold">{area.inactivos}</p>
                                            <span className="text-xs">Inactivos</span>
                                        </div>
                                    </div>
                                </Link>
                            ))}
                        </div>}
                    </div>
                );
                });
            })()}

            <CreateAreaModal show={showCreate} eligibleEmployees={eligibleEmployees} onClose={() => setShowCreate(false)} />
        </div>
    );
}
