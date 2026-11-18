import MainLayout from '@/Layouts/MainLayout';
import { router, useForm } from '@inertiajs/react';
import { Trash2 } from 'lucide-react';
import React, { useState } from 'react';

interface Empleado {
    uid: string;
    nombres: string;
    apellidos: string;
}

interface Swap {
    id: number;
    swap_date: string;
    notes: string | null;
    employee: { uid: string; nombre: string };
    cover: { uid: string; nombre: string };
    registered_by: string | null;
}

interface Props {
    swaps: Swap[];
    employees: Empleado[];
}

export default function ShiftSwaps({ swaps, employees }: Props) {
    const { data, setData, post, processing, errors, reset } = useForm({
        employee_uid: '',
        cover_uid: '',
        swap_date: '',
        notes: '',
    });

    const [flash, setFlash] = useState('');

    function submit(e: React.FormEvent) {
        e.preventDefault();
        post(route('shiftSwaps.store'), {
            preserveScroll: true,
            onSuccess: () => {
                reset();
                setFlash('Cambio de turno registrado correctamente.');
                setTimeout(() => setFlash(''), 3000);
            },
        });
    }

    function eliminar(id: number) {
        if (!confirm('¿Eliminar este cambio de turno?')) return;
        router.delete(route('shiftSwaps.destroy', id), { preserveScroll: true });
    }

    function nombreEmp(uid: string) {
        const e = employees.find(x => x.uid === uid);
        return e ? `${e.nombres} ${e.apellidos}`.trim() : uid;
    }

    return (
        <div className="mx-auto max-w-4xl space-y-8 px-4 py-8">
            <header>
                <p className="mb-1 text-xs font-bold tracking-widest text-[#5e7a15] uppercase">
                    Gestión de turnos
                </p>
                <h1 className="text-2xl font-semibold text-[#a81c24]">Cambios de turno</h1>
                <p className="mt-1 text-sm text-gray-600">
                    Registra cuando un empleado cambia su turno con otro compañero.
                </p>
            </header>

            {flash && (
                <div className="rounded-lg bg-green-50 border border-green-200 px-4 py-3 text-sm text-green-700">
                    {flash}
                </div>
            )}

            {/* Formulario */}
            <form onSubmit={submit} className="rounded-xl border border-gray-200 bg-white p-6 space-y-4 shadow-sm">
                <h2 className="text-base font-semibold text-gray-800">Registrar nuevo cambio</h2>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                        <label className="mb-1 block text-xs font-medium text-gray-700">
                            Empleado que cede el turno
                        </label>
                        <select
                            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#a81c24]"
                            value={data.employee_uid}
                            onChange={e => setData('employee_uid', e.target.value)}
                        >
                            <option value="">Seleccionar…</option>
                            {employees.map(e => (
                                <option key={e.uid} value={e.uid}>
                                    {`${e.nombres} ${e.apellidos}`.trim()}
                                </option>
                            ))}
                        </select>
                        {errors.employee_uid && <p className="mt-1 text-xs text-red-600">{errors.employee_uid}</p>}
                    </div>

                    <div>
                        <label className="mb-1 block text-xs font-medium text-gray-700">
                            Empleado que cubre el turno
                        </label>
                        <select
                            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#a81c24]"
                            value={data.cover_uid}
                            onChange={e => setData('cover_uid', e.target.value)}
                        >
                            <option value="">Seleccionar…</option>
                            {employees
                                .filter(e => e.uid !== data.employee_uid)
                                .map(e => (
                                    <option key={e.uid} value={e.uid}>
                                        {`${e.nombres} ${e.apellidos}`.trim()}
                                    </option>
                                ))}
                        </select>
                        {errors.cover_uid && <p className="mt-1 text-xs text-red-600">{errors.cover_uid}</p>}
                    </div>

                    <div>
                        <label className="mb-1 block text-xs font-medium text-gray-700">Fecha del turno</label>
                        <input
                            type="date"
                            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#a81c24]"
                            value={data.swap_date}
                            onChange={e => setData('swap_date', e.target.value)}
                        />
                        {errors.swap_date && <p className="mt-1 text-xs text-red-600">{errors.swap_date}</p>}
                    </div>

                    <div>
                        <label className="mb-1 block text-xs font-medium text-gray-700">Notas (opcional)</label>
                        <input
                            type="text"
                            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#a81c24]"
                            placeholder="Ej: Por cita médica"
                            value={data.notes}
                            onChange={e => setData('notes', e.target.value)}
                        />
                    </div>
                </div>

                <button
                    type="submit"
                    disabled={processing}
                    className="rounded-lg bg-[#a81c24] px-5 py-2 text-sm font-medium text-white hover:bg-[#8e1720] disabled:opacity-50"
                >
                    {processing ? 'Guardando…' : 'Registrar cambio'}
                </button>
            </form>

            {/* Listado */}
            <div className="rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden">
                <div className="px-6 py-4 border-b border-gray-100">
                    <h2 className="text-base font-semibold text-gray-800">Cambios registrados</h2>
                </div>
                {swaps.length === 0 ? (
                    <p className="px-6 py-8 text-center text-sm text-gray-500">No hay cambios de turno registrados.</p>
                ) : (
                    <table className="w-full text-sm">
                        <thead className="bg-gray-50 text-xs font-semibold text-gray-500 uppercase">
                            <tr>
                                <th className="px-4 py-3 text-left">Fecha</th>
                                <th className="px-4 py-3 text-left">Cede turno</th>
                                <th className="px-4 py-3 text-left">Cubre turno</th>
                                <th className="px-4 py-3 text-left">Notas</th>
                                <th className="px-4 py-3 text-left">Registrado por</th>
                                <th className="px-4 py-3"></th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                            {swaps.map(s => (
                                <tr key={s.id} className="hover:bg-gray-50">
                                    <td className="px-4 py-3 font-mono text-xs">{s.swap_date}</td>
                                    <td className="px-4 py-3">{s.employee.nombre}</td>
                                    <td className="px-4 py-3">{s.cover.nombre}</td>
                                    <td className="px-4 py-3 text-gray-500">{s.notes ?? '—'}</td>
                                    <td className="px-4 py-3 text-gray-500">{s.registered_by ?? '—'}</td>
                                    <td className="px-4 py-3">
                                        <button
                                            onClick={() => eliminar(s.id)}
                                            className="text-red-400 hover:text-red-600"
                                        >
                                            <Trash2 size={15} />
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
        </div>
    );
}

ShiftSwaps.layout = (page: React.ReactNode) => (
    <MainLayout RouteNavbar="cambios-turno">{page}</MainLayout>
);
