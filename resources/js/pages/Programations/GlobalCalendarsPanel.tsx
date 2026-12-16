import ConfirmModal from '@/Components/confirmModal';
import axios from 'axios';
import { ChevronDown, ChevronUp, Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';

interface Calendar {
    id: number;
    area_id: number;
    hora_entrada: string | null;
    hora_salida: string | null;
    shift_type: 'D' | 'N';
    is_custom: boolean;
}

interface Area {
    id: number;
    nombre: string;
}

const toHHMM = (v: string | null) => (v ? v.slice(0, 5) : '');

const shiftHours = (cal: Calendar) => {
    if (!cal.hora_entrada || !cal.hora_salida) return 0;
    const [ih, im] = cal.hora_entrada.split(':').map(Number);
    const [oh, om] = cal.hora_salida.split(':').map(Number);
    let m = oh * 60 + om - (ih * 60 + im);
    if (m <= 0) m += 24 * 60;
    return m / 60;
};

interface Props {
    areas: Area[];
}

export default function GlobalCalendarsPanel({ areas }: Props) {
    const [open, setOpen] = useState(false);
    const [allCalendars, setAllCalendars] = useState<Calendar[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Crear
    const [creating, setCreating] = useState(false);
    const [newForm, setNewForm] = useState({ area_id: areas[0]?.id ?? 0, hora_entrada: '', hora_salida: '', shift_type: 'D' as 'D' | 'N' });
    const [saving, setSaving] = useState(false);

    // Editar
    const [editingId, setEditingId] = useState<number | null>(null);
    const [editForm, setEditForm] = useState({ hora_entrada: '', hora_salida: '', shift_type: 'D' as 'D' | 'N' });

    // Eliminar
    const [deletingId, setDeletingId] = useState<number | null>(null);

    const [notice, setNotice] = useState<string | null>(null);
    const notify = (msg: string) => { setNotice(msg); setTimeout(() => setNotice(null), 3000); };

    const load = () => {
        setLoading(true);
        axios.get(route('calendars.all'))
            .then((res) => setAllCalendars(res.data.filter((c: Calendar) => !c.is_custom)))
            .catch(() => setError('No se pudieron cargar los turnos.'))
            .finally(() => setLoading(false));
    };

    useEffect(() => { if (open) load(); }, [open]);

    // Agrupar por área — siempre se muestran todas las áreas para poder crear el primer turno
    const byArea = areas.map((area) => ({
        area,
        calendars: allCalendars.filter((c) => c.area_id === area.id),
    }));

    const submitCreate = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        try {
            const res = await axios.post(route('calendars.store'), newForm);
            setAllCalendars((prev) => [...prev, res.data]);
            setCreating(false);
            setNewForm({ area_id: areas[0]?.id ?? 0, hora_entrada: '', hora_salida: '', shift_type: 'D' });
            notify('Turno creado');
        } catch (err: any) {
            notify(err?.response?.data?.message ?? 'No se pudo crear el turno');
        }
        setSaving(false);
    };

    const submitEdit = async (e: React.FormEvent, id: number) => {
        e.preventDefault();
        setSaving(true);
        try {
            const cal = allCalendars.find((c) => c.id === id)!;
            const res = await axios.put(route('calendars.update', id), { ...editForm, shift_type: cal.shift_type });
            setAllCalendars((prev) => prev.map((c) => (c.id === id ? res.data : c)));
            setEditingId(null);
            notify('Turno actualizado');
        } catch (err: any) {
            notify(err?.response?.data?.message ?? 'No se pudo actualizar');
        }
        setSaving(false);
    };

    const confirmDelete = async () => {
        if (!deletingId) return;
        try {
            await axios.delete(route('calendars.destroy', deletingId));
            setAllCalendars((prev) => prev.filter((c) => c.id !== deletingId));
            notify('Turno eliminado');
        } catch (err: any) {
            notify(err?.response?.data?.message ?? 'No se pudo eliminar');
        }
        setDeletingId(null);
    };

    return (
        <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
            {/* Cabecera colapsable */}
            <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                className="flex w-full items-center justify-between px-5 py-4 text-left"
            >
                <div>
                    <p className="text-xs font-bold tracking-widest text-gray-400 uppercase">Configuración</p>
                    <h2 className="text-base font-semibold text-gray-900">Turnos (todas las áreas)</h2>
                </div>
                {open ? <ChevronUp size={18} className="text-gray-400" /> : <ChevronDown size={18} className="text-gray-400" />}
            </button>

            {open && (
                <div className="border-t border-gray-100 px-5 pb-5">
                    {notice && <p className="mt-3 text-xs font-semibold text-[#5e7a15]">{notice}</p>}
                    {error && <p className="mt-3 text-xs text-[#a81c24]">{error}</p>}

                    {loading ? (
                        <p className="mt-4 text-sm text-gray-400">Cargando turnos…</p>
                    ) : (
                        <div className="mt-4 space-y-5">
                            {/* Tabla por área */}
                            {byArea.map(({ area, calendars }) => (
                                <div key={area.id}>
                                    <p className="mb-1 text-xs font-bold text-gray-500 uppercase tracking-wide">{area.nombre}</p>
                                    {calendars.length === 0 ? (
                                        <p className="text-xs text-gray-400 italic">Sin turnos</p>
                                    ) : (
                                        <div className="overflow-x-auto">
                                            <table className="w-full text-sm border-collapse">
                                                <thead>
                                                    <tr className="border-b border-gray-100 text-xs text-gray-400">
                                                        <th className="pb-1 text-left font-semibold">Entrada</th>
                                                        <th className="pb-1 text-left font-semibold">Salida</th>
                                                        <th className="pb-1 text-left font-semibold">Tipo</th>
                                                        <th className="pb-1 text-left font-semibold">Horas</th>
                                                        <th className="pb-1"></th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {calendars.map((cal) =>
                                                        editingId === cal.id ? (
                                                            <tr key={cal.id} className="border-b border-gray-50">
                                                                <td className="py-1 pr-2">
                                                                    <input type="time" value={editForm.hora_entrada} onChange={(e) => setEditForm((p) => ({ ...p, hora_entrada: e.target.value }))} className="rounded border border-gray-300 px-2 py-1 text-xs" />
                                                                </td>
                                                                <td className="py-1 pr-2">
                                                                    <input type="time" value={editForm.hora_salida} onChange={(e) => setEditForm((p) => ({ ...p, hora_salida: e.target.value }))} className="rounded border border-gray-300 px-2 py-1 text-xs" />
                                                                </td>
                                                                <td className="py-1 pr-2">
                                                                    <select value={editForm.shift_type} onChange={(e) => setEditForm((p) => ({ ...p, shift_type: e.target.value as 'D' | 'N' }))} className="rounded border border-gray-300 px-2 py-1 text-xs">
                                                                        <option value="D">Diurno</option>
                                                                        <option value="N">Nocturno</option>
                                                                    </select>
                                                                </td>
                                                                <td />
                                                                <td className="py-1">
                                                                    <div className="flex items-center gap-1">
                                                                        <button onClick={(e) => submitEdit(e as any, cal.id)} disabled={saving} className="rounded bg-[#a81c24] px-2 py-1 text-xs text-white disabled:opacity-40"><Save size={12} /></button>
                                                                        <button onClick={() => setEditingId(null)} className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-500"><X size={12} /></button>
                                                                    </div>
                                                                </td>
                                                            </tr>
                                                        ) : (
                                                            <tr key={cal.id} className="border-b border-gray-50 hover:bg-gray-50">
                                                                <td className="py-1.5 pr-4 font-mono text-gray-800">{toHHMM(cal.hora_entrada)}</td>
                                                                <td className="py-1.5 pr-4 font-mono text-gray-800">{toHHMM(cal.hora_salida)}</td>
                                                                <td className="py-1.5 pr-4">
                                                                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${cal.shift_type === 'D' ? 'bg-[#eaf3d3] text-[#5e7a15]' : 'bg-slate-100 text-slate-600'}`}>
                                                                        {cal.shift_type === 'D' ? 'Diurno' : 'Nocturno'}
                                                                    </span>
                                                                </td>
                                                                <td className="py-1.5 pr-4 text-gray-500">{shiftHours(cal).toFixed(1)}h</td>
                                                                <td className="py-1.5">
                                                                    <div className="flex items-center gap-1">
                                                                        <button onClick={() => { setEditingId(cal.id); setEditForm({ hora_entrada: toHHMM(cal.hora_entrada), hora_salida: toHHMM(cal.hora_salida), shift_type: cal.shift_type }); }} className="rounded p-1 text-gray-400 hover:text-[#a81c24]"><Pencil size={13} /></button>
                                                                        <button onClick={() => setDeletingId(cal.id)} className="rounded p-1 text-gray-400 hover:text-[#a81c24]"><Trash2 size={13} /></button>
                                                                    </div>
                                                                </td>
                                                            </tr>
                                                        )
                                                    )}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}
                                </div>
                            ))}

                            {/* Formulario de creación */}
                            {creating ? (
                                <form onSubmit={submitCreate} className="flex flex-wrap items-end gap-3 rounded-lg border border-dashed border-[#a81c24]/40 bg-[#fdf8f8] p-3">
                                    <label className="text-xs font-semibold text-gray-500">
                                        Área
                                        <select value={newForm.area_id} onChange={(e) => setNewForm((p) => ({ ...p, area_id: Number(e.target.value) }))} className="mt-1 block rounded border border-gray-300 px-2 py-1.5 text-sm text-gray-800">
                                            {areas.map((a) => <option key={a.id} value={a.id}>{a.nombre}</option>)}
                                        </select>
                                    </label>
                                    <label className="text-xs font-semibold text-gray-500">
                                        Entrada
                                        <input required type="time" value={newForm.hora_entrada} onChange={(e) => setNewForm((p) => ({ ...p, hora_entrada: e.target.value }))} className="mt-1 block rounded border border-gray-300 px-2 py-1.5 text-sm" />
                                    </label>
                                    <label className="text-xs font-semibold text-gray-500">
                                        Salida
                                        <input required type="time" value={newForm.hora_salida} onChange={(e) => setNewForm((p) => ({ ...p, hora_salida: e.target.value }))} className="mt-1 block rounded border border-gray-300 px-2 py-1.5 text-sm" />
                                    </label>
                                    <label className="text-xs font-semibold text-gray-500">
                                        Tipo
                                        <select value={newForm.shift_type} onChange={(e) => setNewForm((p) => ({ ...p, shift_type: e.target.value as 'D' | 'N' }))} className="mt-1 block rounded border border-gray-300 px-2 py-1.5 text-sm">
                                            <option value="D">Diurno</option>
                                            <option value="N">Nocturno</option>
                                        </select>
                                    </label>
                                    <div className="flex items-center gap-2">
                                        <button type="submit" disabled={saving} className="rounded-md bg-[#a81c24] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40">
                                            {saving ? 'Guardando…' : 'Guardar'}
                                        </button>
                                        <button type="button" onClick={() => setCreating(false)} className="rounded-md border border-gray-300 px-3 py-1.5 text-xs text-gray-500">
                                            Cancelar
                                        </button>
                                    </div>
                                </form>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => setCreating(true)}
                                    className="flex items-center gap-1.5 text-xs font-semibold text-[#a81c24] hover:underline"
                                >
                                    <Plus size={14} /> Nuevo turno
                                </button>
                            )}
                        </div>
                    )}
                </div>
            )}

            {deletingId && (
                <ConfirmModal
                    title="Eliminar turno"
                    description="¿Estás seguro de que quieres eliminar este turno? No se puede deshacer."
                    confirmLabel="Eliminar"
                    onConfirm={confirmDelete}
                    onCancel={() => setDeletingId(null)}
                />
            )}
        </section>
    );
}
