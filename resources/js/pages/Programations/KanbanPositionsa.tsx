import { useState } from 'react';
import { shiftColor, initials, isoWeekday, toIsoDate, contractTextColor } from './programaciones.helpers';
import ShiftPickerPopover from './ShiftPickerPopover';
import type { AnchorRect, DraftBatch, Employee, WorkPosition, Calendar } from './programaciones.types';

const DAY_LABELS: Record<number, string> = { 1: 'Lun', 2: 'Mar', 3: 'Mié', 4: 'Jue', 5: 'Vie', 6: 'Sáb', 7: 'Dom' };

interface OpenPicker {
    uid: string;
    dayISO: string;
    rect: AnchorRect;
    positionId: number | null;
}

interface Props {
    workPositionsList: WorkPosition[];
    assignableEmployees: Employee[];
    batches: DraftBatch[];
    calendars: Calendar[];
    search: string;
    contractFilter: 'all' | 'fijo' | 'temporal';
    onSetDay: (uid: string, dayISO: string, calendarId: number | null, positionId: number | null) => void;
    onDayClick: (uid: string, dayISO: string, rect: AnchorRect, positionId: number | null) => void;
    openDayPicker: OpenPicker | null;
    onCloseDayPicker: () => void;
    shiftLabel: (cal: Calendar) => string;
    shiftBadgeLetter: (cal: any) => string;
    visibleDates: Date[];
    selectedWeekdays: number[];
    batchCoversDay: (b: DraftBatch, iso: string) => boolean;
    dayPositionId: Record<string, Record<string, number | null>>;
    setDayPositionId: React.Dispatch<React.SetStateAction<Record<string, Record<string, number | null>>>>;
}

const isFijo = (e: Employee) => e.contrato?.name.toLowerCase().includes('fijo') ?? false;

export default function KanbanPositions({
    workPositionsList,
    assignableEmployees,
    batches,
    calendars,
    search,
    contractFilter,
    onSetDay,
    onDayClick,
    openDayPicker,
    onCloseDayPicker,
    shiftLabel,
    shiftBadgeLetter,
    visibleDates,
    selectedWeekdays,
    batchCoversDay,
    dayPositionId,
    setDayPositionId,
}: Props) {
    const [allDaysPicker, setAllDaysPicker] = useState<{ uid: string; rect: AnchorRect } | null>(null);

    const activePositions = workPositionsList.filter((wp) => wp.active);
    const filteredDates = visibleDates.filter((d) => selectedWeekdays.includes(isoWeekday(d)));

    const visibleEmployees = assignableEmployees.filter((e) =>
        (contractFilter === 'all' ||
            (contractFilter === 'fijo' && isFijo(e)) ||
            (contractFilter === 'temporal' && !isFijo(e))) &&
        (!search || e.name.toLowerCase().includes(search.toLowerCase())),
    );

    const getDayPosition = (uid: string, iso: string): number | null => {
        const fromBatch = batches.find((b) => b.employeeUids.includes(uid) && batchCoversDay(b, iso));
        if (fromBatch?.workPositionId != null) return fromBatch.workPositionId;
        return dayPositionId[uid]?.[iso] ?? null;
    };

    const setDayPosition = (uid: string, iso: string, posId: number | null) => {
        setDayPositionId((prev) => ({
            ...prev,
            [uid]: { ...(prev[uid] ?? {}), [iso]: posId },
        }));
    };

    const applyToAllDays = (uid: string, calId: number | null) => {
        filteredDates.forEach((d) => {
            const iso = toIsoDate(d);
            onSetDay(uid, iso, calId, getDayPosition(uid, iso));
        });
    };

    return (
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
            <table className="w-full border-collapse text-xs">
                <thead>
                    <tr className="bg-gray-50">
                        {/* Columna fija: nombre del empleado */}
                        <th className="sticky left-0 z-10 min-w-[180px] border-b border-r border-gray-200 bg-gray-50 px-4 py-3 text-left text-[11px] font-bold uppercase tracking-wide text-gray-500">
                            Empleado
                        </th>
                        {/* Una columna por día */}
                        {filteredDates.map((d) => {
                            const iso = toIsoDate(d);
                            const weekday = isoWeekday(d);
                            return (
                                <th
                                    key={iso}
                                    className="min-w-[90px] border-b border-gray-200 px-2 py-3 text-center text-[11px] font-bold uppercase tracking-wide text-gray-500"
                                >
                                    <div>{DAY_LABELS[weekday]}</div>
                                    <div className="font-normal text-gray-400">{iso.slice(8)}/{iso.slice(5, 7)}</div>
                                </th>
                            );
                        })}
                    </tr>
                </thead>
                <tbody>
                    {visibleEmployees.length === 0 && (
                        <tr>
                            <td colSpan={filteredDates.length + 1} className="py-8 text-center text-sm text-gray-400">
                                No hay empleados para mostrar.
                            </td>
                        </tr>
                    )}
                    {visibleEmployees.map((e) => (
                        <tr key={e.uid} className="group border-b border-gray-100 last:border-0 hover:bg-gray-50/60 transition-colors">
                            {/* Nombre */}
                            <td className="sticky left-0 z-10 border-r border-gray-100 bg-white px-4 py-3 group-hover:bg-gray-50/60">
                                <div className="flex items-center gap-2.5">
                                    <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full border border-gray-200 bg-gray-50 text-xs font-bold text-gray-500">
                                        {initials(e.name)}
                                    </span>
                                    <div className="min-w-0">
                                        <p className="truncate font-semibold text-gray-800 text-xs">{e.name}</p>
                                        {e.contrato?.name && (
                                            <p className={`text-[10px] ${contractTextColor(e.contrato.name)}`}>{e.contrato.name}</p>
                                        )}
                                    </div>
                                    {/* Botón todos los días */}
                                    <div className="relative ml-auto flex-none">
                                        <button
                                            title="Asignar el mismo turno a todos los días"
                                            onClick={(ev) => {
                                                if (allDaysPicker?.uid === e.uid) { setAllDaysPicker(null); return; }
                                                const r = ev.currentTarget.getBoundingClientRect();
                                                setAllDaysPicker({ uid: e.uid, rect: { top: r.top, left: r.left, width: r.width, bottom: r.bottom } });
                                            }}
                                            className="rounded border border-gray-200 bg-white px-2 py-1 text-[10px] font-semibold text-gray-400 opacity-0 transition-opacity group-hover:opacity-100 hover:border-[#a81c24] hover:text-[#a81c24]"
                                        >
                                            Todos
                                        </button>
                                        {allDaysPicker?.uid === e.uid && (
                                            <ShiftPickerPopover
                                                rect={allDaysPicker.rect}
                                                calendars={calendars}
                                                shiftLabel={shiftLabel}
                                                shiftBadgeLetter={shiftBadgeLetter}
                                                dayLabel={`Aplicar a todos los días — ${e.name}`}
                                                onPick={(calId) => { applyToAllDays(e.uid, calId); setAllDaysPicker(null); }}
                                                onClear={() => { applyToAllDays(e.uid, null); setAllDaysPicker(null); }}
                                                onClose={() => setAllDaysPicker(null)}
                                            />
                                        )}
                                    </div>
                                </div>
                            </td>

                            {/* Celda por día */}
                            {filteredDates.map((d) => {
                                const iso = toIsoDate(d);
                                const weekday = isoWeekday(d);
                                const posId = getDayPosition(e.uid, iso);
                                const posName = activePositions.find((wp) => wp.id === posId)?.name ?? null;
                                const batch = batches.find((b) => b.employeeUids.includes(e.uid) && batchCoversDay(b, iso));
                                const cal = batch ? calendars.find((c) => c.id === batch.calendarId) ?? null : null;
                                const isOpen = openDayPicker?.uid === e.uid && openDayPicker?.dayISO === iso;

                                return (
                                    <td key={iso} className="border-r border-gray-100 px-2 py-2 last:border-0">
                                        <div className="relative flex flex-col items-center gap-1.5">
                                            {/* Selector de puesto */}
                                            {activePositions.length > 0 && (
                                                <select
                                                    value={posId ?? ''}
                                                    onChange={(ev) => setDayPosition(e.uid, iso, ev.target.value ? Number(ev.target.value) : null)}
                                                    className="w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[10px] text-gray-600 focus:border-[#a81c24] focus:outline-none"
                                                    title={posName ?? 'Sin puesto'}
                                                >
                                                    <option value="">Sin puesto</option>
                                                    {activePositions.map((wp) => (
                                                        <option key={wp.id} value={wp.id}>{wp.name}</option>
                                                    ))}
                                                </select>
                                            )}

                                            {/* Botón de turno */}
                                            <button
                                                onClick={(ev) => {
                                                    if (isOpen) { onCloseDayPicker(); return; }
                                                    const r = ev.currentTarget.getBoundingClientRect();
                                                    onDayClick(e.uid, iso, { top: r.top, left: r.left, width: r.width, bottom: r.bottom }, posId);
                                                }}
                                                title={cal ? `${shiftLabel(cal)} — clic para cambiar` : 'Sin turno — clic para asignar'}
                                                className={`flex h-8 w-full items-center justify-center rounded-lg text-xs font-bold transition-colors ${
                                                    cal
                                                        ? `${shiftColor(cal.shift_type as 'D' | 'N').badge} text-white hover:opacity-80`
                                                        : 'border border-dashed border-gray-200 text-gray-300 hover:border-[#a81c24]/40 hover:text-[#a81c24]/40'
                                                }`}
                                            >
                                                {cal ? shiftBadgeLetter(cal) : '+'}
                                            </button>

                                            {isOpen && openDayPicker && (
                                                <ShiftPickerPopover
                                                    rect={openDayPicker.rect}
                                                    calendars={calendars}
                                                    shiftLabel={shiftLabel}
                                                    shiftBadgeLetter={shiftBadgeLetter}
                                                    dayLabel={`${DAY_LABELS[weekday]} ${iso.slice(8)}/${iso.slice(5, 7)}${posName ? ` · ${posName}` : ''}`}
                                                    onPick={(calId) => { onSetDay(e.uid, iso, calId, posId); onCloseDayPicker(); }}
                                                    onClear={() => { onSetDay(e.uid, iso, null, posId); onCloseDayPicker(); }}
                                                    onClose={onCloseDayPicker}
                                                />
                                            )}
                                        </div>
                                    </td>
                                );
                            })}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
