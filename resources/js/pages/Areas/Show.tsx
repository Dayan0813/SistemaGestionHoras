import EditEmployeeModal from '@/Components/EditarEmpleado';
import EmployeeHoursModal from '@/Components/EmployeeHoursModal';
import EmployeeProfileModal from '@/Components/EmployeeProfileModal';
import MainLayout from '@/Layouts/MainLayout';
import { Link, router, usePage } from '@inertiajs/react';
import axios from 'axios';
import { Briefcase, CalendarDays, CalendarCheck, Clock, Funnel, Pencil, Plus, Power, Trash2, X } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import EditAreaModal from './EditAreaModal';

/* =========================
   TIPOS LOCALES
========================= */

interface Area {
    id: number;
    nombre: string;
    descripcion: string | null;
    centro_costo: string;
    scheduling_mode: 'fijo' | 'variable';
    grupo: string | null;
}

interface Cargo {
    id: number;
    name: string;
}

interface Contrato {
    id: number;
    name: string;
}

interface TodayCalendar {
    label: string;
    hora_entrada: string | null;
    hora_salida: string | null;
    shift_type: 'D' | 'N';
}

interface Employee {
    id: number;
    uid: string;
    name: string;
    estado: 'Activo' | 'Inactivo';
    cargo?: Cargo | null;
    contrato?: Contrato | null;
    today_calendar?: TodayCalendar | null;
}

interface Stats {
    total: number;
    activos: number;
    inactivos: number;
}

interface WorkPosition {
    id: number;
    attraction: string;
    name: string;
    active: boolean;
}

interface Props {
    area: Area;
    coordinator_name: string | null;
    stats: Stats;
    activos: Employee[];
    inactivos: Employee[];
    areas: Array<{ id: number; nombre: string; centro_costo: string }>;
    contrato: Record<number, string>;
    cargo: Record<number, string>;
}

/* =========================
   EMPLOYEE CARD
========================= */

interface EmployeeCardProps {
    e: Employee;
    active: boolean;
    canManage: boolean;
    canViewProgram: boolean;
    areaId: number;
    onOpenProfile: (uid: string) => void;
    onHours: (emp: { uid: string; name: string }) => void;
    onEdit: (emp: Employee) => void;
    onDelete: (id: number) => void;
}

function EmployeeCard({ e, active, canManage, canViewProgram, areaId, onOpenProfile, onHours, onEdit, onDelete }: EmployeeCardProps) {
    const today = e.today_calendar;
    const todayColor = today?.shift_type === 'N' ? 'bg-slate-100 text-slate-600' : 'bg-[#eaf3d3] text-[#5e7a15]';

    return (
        <tr className="hover:bg-gray-50 transition-colors">
            <td className="px-4 py-3">
                <button
                    type="button"
                    onClick={() => onOpenProfile(e.uid)}
                    className="font-medium text-gray-900 hover:text-[#a81c24] hover:underline text-left"
                >
                    {e.name}
                </button>
                <p className="text-xs text-gray-400 font-mono">{e.uid}</p>
            </td>
            <td className="px-4 py-3 text-sm text-gray-600">{e.cargo?.name ?? <span className="text-gray-300">—</span>}</td>
            <td className="px-4 py-3 text-sm text-gray-600">{e.contrato?.name ?? <span className="text-gray-300">—</span>}</td>
            <td className="px-4 py-3">
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${active ? 'bg-[#eaf3d3] text-[#5e7a15]' : 'bg-gray-100 text-gray-500'}`}>
                    {e.estado}
                </span>
            </td>
            <td className="px-5 py-3">
                {today ? (
                    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${todayColor}`}>
                        <Clock size={10} />
                        {today.hora_entrada ?? '?'} – {today.hora_salida ?? '?'}
                    </span>
                ) : (
                    <span className="text-gray-300 text-xs">—</span>
                )}
            </td>
            <td className="px-5 py-3 text-right">
                <div className="flex items-center justify-end gap-1">
                    <button type="button" onClick={() => onOpenProfile(e.uid)} title="Ver perfil" className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700">
                        <CalendarDays size={14} />
                    </button>
                    {canViewProgram && (
                        <Link
                            href={route('programations.details', areaId)}
                            title="Ver programación del área"
                            className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                        >
                            <CalendarCheck size={14} />
                        </Link>
                    )}
                    {canManage && (
                        <>
                            <button type="button" onClick={() => onEdit(e)} title="Editar" className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700">
                                <Pencil size={14} />
                            </button>
                            <button type="button" onClick={() => onDelete(e.id)} title="Eliminar" className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-500">
                                <Trash2 size={14} />
                            </button>
                        </>
                    )}
                </div>
            </td>
        </tr>
    );
}

/* =========================
   COMPONENTE PRINCIPAL
========================= */

export default function Show({ area, coordinator_name, stats, activos, inactivos, areas, contrato, cargo }: Props) {
    const [editing, setEditing] = useState(false);
    const [profileUid, setProfileUid] = useState<string | null>(null);
    const [hoursEmployee, setHoursEmployee] = useState<{ uid: string; name: string } | null>(null);
    const [editEmployee, setEditEmployee] = useState<Employee | null>(null);
    const { auth, flash } = usePage().props as unknown as { auth?: { user?: { permissions?: string[]; roles?: string[] } }; flash?: { warning?: string; success?: string } };
    const isAdminNomina = auth?.user?.roles?.includes('admin_nomina') ?? false;
    const canManageAreas = (auth?.user?.permissions?.includes('areas.gestionar') ?? false) || isAdminNomina;
    const canViewProgram = auth?.user?.permissions?.includes('programaciones.ver') ?? false;
    const canManageEmployees = auth?.user?.permissions?.includes('empleados.gestionar') ?? false;
    const canManagePositions = auth?.user?.permissions?.includes('work_positions.gestionar') ?? false;

    // Puestos de trabajo
    const [positions, setPositions] = useState<WorkPosition[]>([]);
    const [positionError, setPositionError] = useState<string | null>(null);
    const [creatingPosition, setCreatingPosition] = useState(false);
    const [newAttraction, setNewAttraction] = useState('');
    const [newName, setNewName] = useState('');
    const [editingPosition, setEditingPosition] = useState<WorkPosition | null>(null);
    const [deletingPositionId, setDeletingPositionId] = useState<number | null>(null);

    useEffect(() => {
        axios.get(route('workPositions.byArea', area.id))
            .then((res) => setPositions(res.data))
            .catch(() => {});
    }, [area.id]);

    const createPosition = async (e: React.FormEvent) => {
        e.preventDefault();
        setPositionError(null);
        try {
            const res = await axios.post(route('workPositions.store'), { area_id: area.id, attraction: newAttraction.trim(), name: newName.trim(), active: true });
            setPositions((p) => [...p, res.data]);
            setNewAttraction('');
            setNewName('');
            setCreatingPosition(false);
        } catch (err: any) {
            setPositionError(err?.response?.data?.message ?? 'No se pudo crear el puesto.');
        }
    };

    const savePosition = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!editingPosition) return;
        setPositionError(null);
        const form = e.currentTarget as HTMLFormElement;
        const data = new FormData(form);
        try {
            const res = await axios.put(route('workPositions.update', editingPosition.id), {
                attraction: String(data.get('attraction')).trim(),
                name: String(data.get('name')).trim(),
                active: editingPosition.active,
            });
            setPositions((p) => p.map((x) => x.id === editingPosition.id ? res.data : x));
            setEditingPosition(null);
        } catch (err: any) {
            setPositionError(err?.response?.data?.message ?? 'No se pudo guardar.');
        }
    };

    const toggleActive = async (pos: WorkPosition) => {
        try {
            const res = await axios.put(route('workPositions.update', pos.id), { attraction: pos.attraction, name: pos.name, active: !pos.active });
            setPositions((p) => p.map((x) => x.id === pos.id ? res.data : x));
        } catch {}
    };

    const deletePosition = async () => {
        if (!deletingPositionId) return;
        setPositionError(null);
        try {
            await axios.delete(route('workPositions.destroy', deletingPositionId));
            setPositions((p) => p.filter((x) => x.id !== deletingPositionId));
            setDeletingPositionId(null);
        } catch (err: any) {
            setPositionError(err?.response?.data?.message ?? 'No se pudo eliminar.');
            setDeletingPositionId(null);
        }
    };

    const byAttraction = useMemo(() => {
        const groups = new Map<string, WorkPosition[]>();
        [...positions].sort((a, b) => a.attraction.localeCompare(b.attraction) || a.name.localeCompare(b.name))
            .forEach((p) => groups.set(p.attraction, [...(groups.get(p.attraction) ?? []), p]));
        return [...groups.entries()];
    }, [positions]);

    const [filterContrato, setFilterContrato] = useState('');
    const [filterEstado, setFilterEstado] = useState('');
    const [filterSearch, setFilterSearch] = useState('');

    const allEmployees = useMemo(() => [...activos, ...inactivos], [activos, inactivos]);

    const contratos = useMemo(() => {
        const names = new Set(allEmployees.map((e) => e.contrato?.name ?? 'Sin Contrato'));
        return [...names].sort();
    }, [allEmployees]);

    const todosFiltrados = useMemo(() => {
        return allEmployees.filter((e) => {
            if (filterEstado && e.estado !== filterEstado) return false;
            if (filterContrato && (e.contrato?.name ?? 'Sin Contrato') !== filterContrato) return false;
            if (filterSearch && !e.name.toLowerCase().includes(filterSearch.toLowerCase())) return false;
            return true;
        });
    }, [allEmployees, filterEstado, filterContrato, filterSearch]);

    const handleDelete = (id: number) => {
        if (!confirm('¿Eliminar este empleado?')) return;
        router.delete(route('empleados.destroy', id), { preserveScroll: true });
    };

    return (
        <div className="mx-auto max-w-6xl px-6 py-8">

            {flash?.warning && (
                <div className="mb-4 rounded-lg bg-yellow-50 border border-yellow-200 px-4 py-3 text-sm text-yellow-800">
                    {flash.warning}
                </div>
            )}
            {flash?.success && (
                <div className="mb-4 rounded-lg bg-green-50 border border-green-200 px-4 py-3 text-sm text-green-800">
                    {flash.success}
                </div>
            )}

            {/* ENCABEZADO */}
            <div className="flex items-start justify-between gap-4">
                <div>
                    <Link href={route('areas')} className="text-xs font-medium text-gray-400 hover:text-[#a81c24]">
                        ← Áreas
                    </Link>
                    <h1 className="mt-1 text-xl font-bold text-gray-900">{area.nombre}</h1>
                    {area.descripcion && <p className="mt-0.5 text-sm text-gray-400">{area.descripcion}</p>}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                        <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${area.scheduling_mode === 'variable' ? 'bg-blue-100 text-blue-700' : 'bg-[#eaf3d3] text-[#5e7a15]'}`}>
                            {area.scheduling_mode === 'variable' ? 'Horario variable' : 'Horario fijo'}
                        </span>
                        <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${coordinator_name ? 'bg-gray-100 text-gray-600' : 'bg-red-100 text-red-600'}`}>
                            {coordinator_name ? `Coord. ${coordinator_name}` : 'Sin coordinador'}
                        </span>
                    </div>
                </div>
                <div className="flex flex-none items-center gap-2">
                    {canViewProgram && (
                        <Link href={route('programations.details', area.id)} className="flex items-center gap-1.5 rounded-lg border border-[#95c020] px-3 py-1.5 text-xs font-semibold text-[#95c020] hover:bg-[#95c020] hover:text-white">
                            <CalendarDays size={14} /> Programación
                        </Link>
                    )}
                    {canManageAreas && (
                        <button onClick={() => setEditing(true)} className="flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-100">
                            <Pencil size={14} /> Editar
                        </button>
                    )}
                </div>
            </div>

            <EditAreaModal show={editing} area={area} onClose={() => setEditing(false)} />

              {/* STATS */}
              <div className="mt-6 grid grid-cols-3 gap-3">
                <div className="rounded-xl border border-gray-100 bg-white px-4 py-3">
                    <p className="text-[11px] font-medium text-gray-400 uppercase tracking-wide">Total</p>
                    <p className="mt-0.5 text-2xl font-bold text-gray-800">{stats.total}</p>
                </div>
                <div className="rounded-xl border border-green-100 bg-white px-4 py-3">
                    <p className="text-[11px] font-medium text-green-500 uppercase tracking-wide">Activos</p>
                    <p className="mt-0.5 text-2xl font-bold text-green-600">{stats.activos}</p>
                </div>
                <div className="rounded-xl border border-red-100 bg-white px-4 py-3">
                    <p className="text-[11px] font-medium text-red-400 uppercase tracking-wide">Inactivos</p>
                    <p className="mt-0.5 text-2xl font-bold text-red-500">{stats.inactivos}</p>
                </div>
            </div>

            {/* FILTROS */}
            <div className="mt-5 flex flex-wrap items-center gap-2">
                <Funnel size={14} className="text-gray-400" />
                <select value={filterContrato} onChange={(e) => setFilterContrato(e.target.value)} className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs text-gray-700">
                    <option value="">Todos los contratos</option>
                    {contratos.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <select value={filterEstado} onChange={(e) => setFilterEstado(e.target.value)} className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs text-gray-700">
                    <option value="">Todos los estados</option>
                    <option value="Activo">Activo</option>
                    <option value="Inactivo">Inactivo</option>
                </select>
                <input
                    type="text"
                    placeholder="Buscar por nombre..."
                    value={filterSearch}
                    onChange={(e) => setFilterSearch(e.target.value)}
                    className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs text-gray-700 placeholder-gray-300 min-w-[180px]"
                />
                {(filterContrato || filterEstado || filterSearch) && (
                    <button onClick={() => { setFilterContrato(''); setFilterEstado(''); setFilterSearch(''); }} className="text-xs text-gray-400 hover:text-[#a81c24]">
                        Limpiar
                    </button>
                )}
            </div>

            {/* EMPLEADOS */}
            <div className="mt-4 overflow-hidden rounded-xl border border-gray-100 bg-white">
                {todosFiltrados.length === 0 ? (
                    <p className="py-10 text-center text-sm text-gray-400">Sin resultados.</p>
                ) : (
                    <table className="w-full text-sm">
                        <thead>
                            <tr className="border-b border-gray-100 bg-gray-50 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                                <th className="px-4 py-3 text-left">Nombre</th>
                                <th className="px-4 py-3 text-left">Cargo</th>
                                <th className="px-4 py-3 text-left">Contrato</th>
                                <th className="px-4 py-3 text-left">Estado</th>
                                <th className="px-5 py-3 text-left">Turno hoy</th>
                                <th className="px-5 py-3 text-right">Acciones</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-50">
                            {todosFiltrados.map((e) => (
                                <EmployeeCard key={e.id} e={e} active={e.estado === 'Activo'} canManage={canManageEmployees} canViewProgram={canViewProgram} areaId={area.id} onOpenProfile={setProfileUid} onHours={setHoursEmployee} onEdit={setEditEmployee} onDelete={handleDelete} />
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
            {/* PUESTOS DE TRABAJO */}
            <div className="mt-8">
                <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <Briefcase size={16} className="text-[#a81c24]" />
                        <h2 className="text-sm font-semibold text-gray-700">Puestos de trabajo ({positions.length})</h2>
                    </div>
                    {canManagePositions && (
                        <button
                            onClick={() => { setCreatingPosition(true); setPositionError(null); }}
                            className="flex items-center gap-1.5 rounded-md border border-[#a81c24] px-3 py-1.5 text-xs font-bold text-[#a81c24] hover:bg-[#a81c24] hover:text-white"
                        >
                            <Plus size={13} /> Nueva atracción / puesto
                        </button>
                    )}
                </div>

                {positionError && (
                    <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">{positionError}</div>
                )}

                {byAttraction.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-gray-200 py-8 text-center text-sm text-gray-400">
                        Sin puestos configurados para esta área.
                    </p>
                ) : (
                    <div className="space-y-3">
                        {byAttraction.map(([attraction, posts]) => (
                            <div key={attraction} className="rounded-xl border border-gray-100 bg-white p-4">
                                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-[#5e7a15]">{attraction}</p>
                                <div className="space-y-1.5">
                                    {posts.map((p) => (
                                        <div key={p.id} className="flex items-center justify-between gap-2">
                                            <span className={`text-sm ${p.active ? 'text-gray-800' : 'text-gray-400 line-through'}`}>{p.name}</span>
                                            {canManagePositions && (
                                                <div className="flex items-center gap-1.5">
                                                    <button onClick={() => toggleActive(p)} title={p.active ? 'Desactivar' : 'Activar'} className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700">
                                                        <Power size={13} />
                                                    </button>
                                                    <button onClick={() => { setEditingPosition(p); setPositionError(null); }} className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700">
                                                        <Pencil size={13} />
                                                    </button>
                                                    <button onClick={() => setDeletingPositionId(p.id)} className="rounded p-1 text-red-400 hover:bg-red-50 hover:text-red-600">
                                                        <Trash2 size={13} />
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            <EmployeeProfileModal uid={profileUid} onClose={() => setProfileUid(null)} areaId={canViewProgram ? area.id : null} />
            <EmployeeHoursModal employee={hoursEmployee} onClose={() => setHoursEmployee(null)} />
            <EditEmployeeModal isOpen={!!editEmployee} employee={editEmployee as any} onClose={() => setEditEmployee(null)} areas={areas} contrato={contrato} cargo={cargo} />

            {/* MODAL CREAR PUESTO */}
            {creatingPosition && (
                <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/40">
                    <form onSubmit={createPosition} className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl">
                        <div className="mb-4 flex items-center justify-between">
                            <h3 className="text-base font-semibold text-gray-900">Nueva atracción / puesto</h3>
                            <button type="button" onClick={() => setCreatingPosition(false)} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
                        </div>
                        {positionError && <p className="mb-3 text-xs text-red-600">{positionError}</p>}
                        <label className="mb-1 block text-xs font-semibold text-gray-600">Área</label>
                        <input disabled value={area.nombre} className="mb-3 w-full rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-500 cursor-not-allowed" />
                        <label className="mb-1 block text-xs font-semibold text-gray-600">Atracción</label>
                        <input required value={newAttraction} onChange={(e) => setNewAttraction(e.target.value)} className="mb-3 w-full rounded-md border border-gray-300 px-3 py-2 text-sm" placeholder="Ej: Montaña rusa" />
                        <label className="mb-1 block text-xs font-semibold text-gray-600">Nombre del puesto</label>
                        <input required value={newName} onChange={(e) => setNewName(e.target.value)} className="mb-4 w-full rounded-md border border-gray-300 px-3 py-2 text-sm" placeholder="Ej: Operador" />
                        <div className="flex justify-end gap-2">
                            <button type="button" onClick={() => setCreatingPosition(false)} className="rounded-md border border-gray-300 px-4 py-2 text-xs font-bold text-gray-700">Cancelar</button>
                            <button type="submit" className="rounded-md bg-[#a81c24] px-4 py-2 text-xs font-bold text-white hover:bg-[#c9252d]">Crear puesto</button>
                        </div>
                    </form>
                </div>
            )}

            {/* MODAL EDITAR PUESTO */}
            {editingPosition && (
                <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/40">
                    <form onSubmit={savePosition} className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl">
                        <div className="mb-4 flex items-center justify-between">
                            <h3 className="text-base font-semibold text-gray-900">Editar puesto</h3>
                            <button type="button" onClick={() => setEditingPosition(null)} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
                        </div>
                        {positionError && <p className="mb-3 text-xs text-red-600">{positionError}</p>}
                        <label className="mb-1 block text-xs font-semibold text-gray-600">Atracción</label>
                        <input name="attraction" required defaultValue={editingPosition.attraction} className="mb-3 w-full rounded-md border border-gray-300 px-3 py-2 text-sm" />
                        <label className="mb-1 block text-xs font-semibold text-gray-600">Nombre del puesto</label>
                        <input name="name" required defaultValue={editingPosition.name} className="mb-4 w-full rounded-md border border-gray-300 px-3 py-2 text-sm" />
                        <div className="flex justify-end gap-2">
                            <button type="button" onClick={() => setEditingPosition(null)} className="rounded-md border border-gray-300 px-4 py-2 text-xs font-bold text-gray-700">Cancelar</button>
                            <button type="submit" className="rounded-md bg-[#a81c24] px-4 py-2 text-xs font-bold text-white hover:bg-[#c9252d]">Guardar cambios</button>
                        </div>
                    </form>
                </div>
            )}

            {/* MODAL CONFIRMAR ELIMINAR */}
            {deletingPositionId && (
                <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/40">
                    <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl">
                        <h3 className="mb-2 text-base font-semibold text-gray-900">¿Eliminar puesto?</h3>
                        <p className="mb-4 text-sm text-gray-500">Esta acción no se puede deshacer. Si el puesto está en uso en programaciones no se podrá eliminar.</p>
                        <div className="flex justify-end gap-2">
                            <button onClick={() => setDeletingPositionId(null)} className="rounded-md border border-gray-300 px-4 py-2 text-xs font-bold text-gray-700">Cancelar</button>
                            <button onClick={deletePosition} className="rounded-md bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700">Eliminar</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

Show.layout = (page: React.ReactNode) => <MainLayout RouteNavbar={(page as any).props.currentRouteName}>{page}</MainLayout>;
