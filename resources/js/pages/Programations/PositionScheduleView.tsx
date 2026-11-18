import { shiftColor, initials, isoWeekday, toIsoDate } from './programaciones.helpers';
import type { DraftBatch, Employee, WorkPosition, Calendar } from './programaciones.types';

const DAY_LABELS: Record<number, string> = { 1: 'Lun', 2: 'Mar', 3: 'Mié', 4: 'Jue', 5: 'Vie', 6: 'Sáb', 7: 'Dom' };

interface Props {
    workPositionsList: WorkPosition[];
    assignableEmployees: Employee[];
    batches: DraftBatch[];
    calendars: Calendar[];
    visibleDates: Date[];
    selectedWeekdays: number[];
    batchCoversDay: (b: DraftBatch, iso: string) => boolean;
    shiftLabel: (cal: Calendar) => string;
    shiftBadgeLetter: (cal: any) => string;
    dayPositionId: Record<string, Record<string, number | null>>;
}

export default function PositionScheduleView({
    workPositionsList,
    assignableEmployees,
    batches,
    calendars,
    visibleDates,
    selectedWeekdays,
    batchCoversDay,
    shiftLabel,
    shiftBadgeLetter,
    dayPositionId,
}: Props) {
    const filteredDates = visibleDates.filter((d) => selectedWeekdays.includes(isoWeekday(d)));
    const activePositions = workPositionsList.filter((wp) => wp.active);
    const empMap = Object.fromEntries(assignableEmployees.map((e) => [e.uid, e]));

    // empleados en un puesto en un día concreto
    const getEntries = (posId: number, iso: string): { emp: Employee; cal: Calendar }[] => {
        const result: { emp: Employee; cal: Calendar }[] = [];

        for (const b of batches) {
            if (!batchCoversDay(b, iso)) continue;
            const cal = calendars.find((c) => c.id === b.calendarId);
            if (!cal) continue;
            for (const uid of b.employeeUids) {
                const emp = empMap[uid];
                if (!emp) continue;
                // posición del batch O la asignada día a día en el kanban
                const effectivePosId = dayPositionId[uid]?.[iso] ?? b.workPositionId;
                if (effectivePosId === posId && !result.some((r) => r.emp.uid === uid)) {
                    result.push({ emp, cal });
                }
            }
        }
        return result;
    };

    if (activePositions.length === 0) return null;

    return (
        <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
            <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                    {/* ── Cabecera: día | puesto1 | puesto2 … ── */}
                    <thead>
                        <tr className="border-b border-gray-200 bg-gray-50">
                            {/* columna fija: día */}
                            <th className="sticky left-0 z-10 min-w-[90px] bg-gray-50 px-4 py-3 text-left text-xs font-bold uppercase text-gray-500">
                                Día
                            </th>
                            {activePositions.map((pos) => (
                                <th key={pos.id} className="min-w-[160px] px-3 py-3 text-center text-xs font-bold text-gray-700">
                                    <div>{pos.name}</div>
                                    {pos.attraction && (
                                        <div className="text-[10px] font-normal text-gray-400">{pos.attraction}</div>
                                    )}
                                </th>
                            ))}
                        </tr>
                    </thead>

                    {/* ── Filas: una por día ── */}
                    <tbody>
                        {filteredDates.map((d, i) => {
                            const iso = toIsoDate(d);
                            const wd = isoWeekday(d);
                            return (
                                <tr key={iso} className={i % 2 === 0 ? 'bg-white' : 'bg-gray-50/50'}>
                                    {/* Celda del día */}
                                    <td className="sticky left-0 z-10 border-r border-gray-100 bg-inherit px-4 py-3">
                                        <p className="text-xs font-bold text-gray-700 uppercase">{DAY_LABELS[wd]}</p>
                                        <p className="text-[10px] text-gray-400">{iso.slice(8)}/{iso.slice(5, 7)}</p>
                                    </td>

                                    {/* Celda por puesto */}
                                    {activePositions.map((pos) => {
                                        const entries = getEntries(pos.id, iso);
                                        return (
                                            <td key={pos.id} className="border-l border-gray-100 px-2 py-2 align-top">
                                                {entries.length === 0 ? (
                                                    <div className="flex h-9 items-center justify-center">
                                                        <span className="text-[11px] text-gray-300">—</span>
                                                    </div>
                                                ) : (
                                                    <div className="space-y-1.5">
                                                        {entries.map(({ emp, cal }) => (
                                                            <div key={emp.uid} className="flex items-center gap-2 rounded-lg bg-white px-2 py-1.5 shadow-sm ring-1 ring-gray-100">
                                                                <span
                                                                    className={`flex h-6 w-6 flex-none items-center justify-center rounded-full text-[10px] font-bold text-white ${shiftColor(cal.shift_type as 'D' | 'N').badge}`}
                                                                    title={shiftLabel(cal)}
                                                                >
                                                                    {shiftBadgeLetter(cal)}
                                                                </span>
                                                                <span className="truncate text-[11px] font-semibold text-gray-700">
                                                                    {emp.name}
                                                                </span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                            </td>
                                        );
                                    })}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
