import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import {
    batchCoversDay,
    formatHours,
    getCalendarForDay,
    getProgramationForDay,
    getWorkPositionIdForDay,
    isoWeekday,
    monthCalendar,
    shiftColor,
    toDate,
    toIsoDate,
} from './programaciones.helpers';
import type { Calendar, DraftBatch, Employee, EmployeeSchedule, WorkPosition } from './programaciones.types';
import { AbsenceBadge } from './useAreaAbsences';
import { DayTypeBadge, StaffingCount, StaffingRequirementBanner, type OperatingDayType } from './useOperatingDays';

export default function DayAssignmentCalendar({
    rangeDates,
    calendarMonths,
    operatingDays,
    isClosedDay,
    calendars,
    shiftLabel,
    shiftBadgeLetter,
    workPositionsList,
    attractions,
    selectedAttraction,
    onSelectAttraction,
    selectedWorkPositionId,
    onSelectWorkPosition,
    onEditPosition,
    onDeletePosition,
    employeesList,
    batches,
    scheduleByEmployee,
    absenceForDay,
    onSetEmployeeDate,
    onEditCalendar,
    onCreateCalendar,
    visibleDates,
    selectedWeekdays,
    dayPositionId,
}: {
    rangeDates: Date[];
    calendarMonths: string[];
    operatingDays: Record<string, OperatingDayType>;
    isClosedDay: (dayISO: string) => boolean;
    calendars: Calendar[];
    shiftLabel: (calendar: Calendar) => string;
    shiftBadgeLetter: (calendar: Calendar) => string;
    workPositionsList: WorkPosition[];
    attractions: string[];
    selectedAttraction: string | null;
    onSelectAttraction: (attraction: string) => void;
    selectedWorkPositionId: number | null;
    onSelectWorkPosition: (id: number | null) => void;
    onEditPosition: (id: number) => void;
    onDeletePosition: (id: number) => void;
    employeesList: Employee[];
    batches: DraftBatch[];
    scheduleByEmployee: Record<string, EmployeeSchedule>;
    absenceForDay: (uid: string, dayISO: string) => import('./useAreaAbsences').AbsenceType | null;
    onSetEmployeeDate: (uid: string, dayISO: string, calendarId: number | null, workPositionId?: number | null) => void;
    onEditCalendar: (id: number) => void;
    onCreateCalendar: () => void;
    visibleDates: Date[];
    selectedWeekdays: number[];
    dayPositionId: Record<string, Record<string, number | null>>;
}) {
    const [openDayISO, setOpenDayISO] = useState<string | null>(null);
    const [dayCalendarId, setDayCalendarId] = useState<number | null>(null);
    const [rememberChoice, setRememberChoice] = useState(false);
    const [rememberedCalendarId, setRememberedCalendarId] = useState<number | null>(null);
    const [employeeTab, setEmployeeTab] = useState<'fijo' | 'temporal'>('fijo');
    const [employeeSearch, setEmployeeSearch] = useState('');

    const fijoKeywords = ['fijo', 'indefinido', 'planta'];
    const isFijo = (e: Employee) => fijoKeywords.some((k) => (e.contrato?.name ?? '').toLowerCase().includes(k));
    const fixedEmployees = employeesList.filter(isFijo);
    const tempEmployees = employeesList.filter((e) => !isFijo(e));
    const baseEmployees = employeeTab === 'fijo' ? fixedEmployees : tempEmployees;
    const panelEmployees = employeeSearch.trim()
        ? baseEmployees.filter((e) => e.name.toLowerCase().includes(employeeSearch.toLowerCase()))
        : baseEmployees;

    const resolveDayAssignment = (dayISO: string, uid: string): { workPositionId: number | null; calendarId: number | null } => {
        const batch = batches.find((b) => b.employeeUids.includes(uid) && batchCoversDay(b, dayISO));
        if (batch) return { workPositionId: batch.workPositionId, calendarId: batch.calendarId };
        const programation = getProgramationForDay(scheduleByEmployee[uid], dayISO);
        if (programation)
            return { workPositionId: getWorkPositionIdForDay(programation, dayISO), calendarId: getCalendarForDay(programation, dayISO).id };
        return { workPositionId: null, calendarId: null };
    };

    const assignmentsForDay = (dayISO: string) =>
        employeesList
            .map((employee) => ({ employee, ...resolveDayAssignment(dayISO, employee.uid) }))
            .filter((row): row is { employee: Employee; workPositionId: number; calendarId: number | null } => row.workPositionId !== null);

    const daySummary = (dayISO: string) => {
        const rows = assignmentsForDay(dayISO);
        return { calendarId: rows.find((r) => r.calendarId !== null)?.calendarId ?? null, count: rows.length };
    };

    const openDay = (dayISO: string) => {
        if (openDayISO === dayISO) { setOpenDayISO(null); return; }
        setOpenDayISO(dayISO);
        const existingCalendarId = daySummary(dayISO).calendarId;
        if (existingCalendarId) setDayCalendarId(existingCalendarId);
        else if (rememberedCalendarId) setDayCalendarId(rememberedCalendarId);
        else setDayCalendarId(calendars.length === 1 ? calendars[0].id : null);
    };

    const pickDayCalendar = (calId: number) => {
        if (!openDayISO) return;
        setDayCalendarId(calId);
        setRememberedCalendarId(rememberChoice ? calId : null);
        assignmentsForDay(openDayISO).forEach((row) =>
            onSetEmployeeDate(row.employee.uid, openDayISO, calId, row.workPositionId),
        );
    };

    const removeEmployee = (uid: string, positionId: number) => {
        if (!openDayISO) return;
        onSetEmployeeDate(uid, openDayISO, null, positionId);
    };

    return (
        <div className="flex gap-6" style={{ minHeight: '600px' }}>

            {/* ── CALENDARIOS (izquierda) ── */}
            <div className="min-w-0 flex-1 space-y-4">
                {calendarMonths.map((month) => (
                    <div key={month} className="rounded-xl border border-gray-200 bg-white p-5">
                        <h3 className="mb-4 text-sm font-semibold capitalize text-gray-900">
                            {toDate(`${month}-01`).toLocaleDateString('es-CO', { month: 'long', year: 'numeric' })}
                        </h3>
                        <div className="mb-2 grid grid-cols-7 gap-1.5 text-center text-[11px] font-bold tracking-wide text-gray-400 uppercase">
                            {['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((d) => <span key={d}>{d}</span>)}
                        </div>
                        <div className="grid grid-cols-7 gap-1.5">
                            {monthCalendar(month).map((date, index) => {
                                if (!date) return <span key={`empty-${index}`} />;
                                const iso = toIsoDate(date);
                                const inRange = rangeDates.some((rd) => toIsoDate(rd) === iso);
                                const summary = daySummary(iso);
                                const summaryCalendar = summary.calendarId ? calendars.find((c) => c.id === summary.calendarId) : null;
                                const isOpen = openDayISO === iso;
                                const dayType = inRange ? operatingDays[iso] : undefined;
                                const closed = inRange && isClosedDay(iso);
                                return (
                                    <button
                                        key={iso}
                                        disabled={!inRange || (closed && summary.count === 0)}
                                        onClick={() => openDay(iso)}
                                        title={closed ? `${iso} · Parque cerrado` : iso}
                                        className={`flex h-16 flex-col justify-between rounded-lg border px-2 py-1.5 text-left transition-colors ${
                                            !inRange
                                                ? 'cursor-default border-transparent text-gray-300'
                                                : isOpen
                                                  ? 'border-[#a81c24] bg-[#a81c24] text-white'
                                                  : closed
                                                    ? 'border-dashed border-gray-300 bg-gray-100 text-gray-400'
                                                    : 'border-gray-200 text-gray-800 hover:border-[#a81c24]/40 hover:bg-[#fdf0f0]/40'
                                        }`}
                                    >
                                        <div className="flex items-start justify-between gap-1">
                                            <span className="text-sm font-semibold leading-none">{date.getDate()}</span>
                                            <DayTypeBadge type={dayType} />
                                        </div>
                                        {closed ? (
                                            <span className={`text-[10px] font-bold uppercase ${summary.count > 0 ? 'text-[#a81c24]' : 'text-gray-500'}`}>
                                                Cerrado{summary.count > 0 && ` · ${summary.count}`}
                                            </span>
                                        ) : dayType?.min_staff ? (
                                            <StaffingCount type={dayType} scheduled={summary.count} size="xs" />
                                        ) : (
                                            summary.count > 0 && (
                                                <span className={`flex items-center gap-1 text-[11px] font-bold ${isOpen ? 'text-white' : 'text-gray-500'}`}>
                                                    <i className={`inline-block h-2 w-2 rounded-full ${isOpen ? 'bg-white' : summaryCalendar ? shiftColor(summaryCalendar.shift_type).dot : 'bg-gray-400'}`} />
                                                    {summary.count}
                                                </span>
                                            )
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                ))}
            </div>

            {/* ── MODAL GRANDE ── */}
            {openDayISO && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setOpenDayISO(null)}>
                <div className="flex h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
                    {true ? (
                    <div className="flex h-full flex-col overflow-hidden">

                        {/* Header día */}
                        <div className="flex items-center justify-between bg-[#a81c24] px-6 py-4">
                            <div>
                                <p className="text-xs font-bold uppercase tracking-widest text-white/70 capitalize">
                                    {toDate(openDayISO).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                                </p>
                                <p className="text-xl font-semibold text-white">Empleados disponibles</p>
                            </div>
                            <button onClick={() => setOpenDayISO(null)} className="rounded-full p-2 text-white/70 hover:bg-white/10 hover:text-white">
                                <X size={20} />
                            </button>
                        </div>

                        {/* Banner dotación */}
                        {operatingDays[openDayISO] && (
                            <div className="border-b border-gray-100 bg-gray-50 px-4 py-2">
                                <StaffingRequirementBanner type={operatingDays[openDayISO]} scheduled={daySummary(openDayISO).count} />
                            </div>
                        )}

                        {/* Selector de turno */}
                        <div className="border-b border-gray-100 px-4 py-3">
                            <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-gray-400">Turno del día</p>
                            {calendars.length === 0 ? (
                                <button onClick={onCreateCalendar} className="flex items-center gap-1 text-xs font-bold text-[#a81c24] hover:underline">
                                    <Plus size={12} /> Crear turno
                                </button>
                            ) : (
                                <div className="flex flex-wrap items-center gap-1.5">
                                    {calendars.map((cal) => {
                                        const active = dayCalendarId === cal.id;
                                        const color = shiftColor(cal.shift_type);
                                        return (
                                            <button
                                                key={cal.id}
                                                onClick={() => pickDayCalendar(cal.id)}
                                                className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                                                    active ? `border-transparent text-white ${color.badge}` : 'border-gray-300 bg-white text-gray-600 hover:bg-gray-50'
                                                }`}
                                            >
                                                <span className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-white/70' : color.dot}`} />
                                                {shiftLabel(cal)}
                                            </button>
                                        );
                                    })}
                                    <button onClick={onCreateCalendar} className="text-[10px] text-gray-400 hover:text-[#a81c24]">+ Nuevo</button>
                                </div>
                            )}
                            {calendars.length > 0 && (
                                <label className="mt-2 flex items-center gap-1.5 text-[10px] text-gray-500">
                                    <input
                                        type="checkbox"
                                        checked={rememberChoice}
                                        onChange={(e) => {
                                            setRememberChoice(e.target.checked);
                                            setRememberedCalendarId(e.target.checked ? dayCalendarId : null);
                                        }}
                                        className="h-3 w-3 rounded border-gray-300"
                                    />
                                    Usar en próximos días
                                </label>
                            )}
                        </div>

                        {/* Pestañas Fijos / Temporales */}
                        <div className="flex border-b border-gray-200 bg-gray-50">
                            {(['fijo', 'temporal'] as const).map((tab) => (
                                <button
                                    key={tab}
                                    onClick={() => { setEmployeeTab(tab); setEmployeeSearch(''); }}
                                    className={`px-8 py-3 text-sm font-bold transition-colors ${
                                        employeeTab === tab
                                            ? 'border-b-2 border-[#a81c24] bg-white text-[#a81c24]'
                                            : 'text-gray-400 hover:text-gray-600'
                                    }`}
                                >
                                    {tab === 'fijo' ? `Fijos (${fixedEmployees.length})` : `Temporales (${tempEmployees.length})`}
                                </button>
                            ))}
                        </div>

                        {/* Búsqueda de empleado */}
                        <div className="px-6 pt-4 pb-2">
                            <input
                                type="text"
                                placeholder="Buscar empleado…"
                                value={employeeSearch}
                                onChange={(e) => setEmployeeSearch(e.target.value)}
                                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#a81c24]"
                                autoComplete="off"
                            />
                        </div>

                        {/* Tarjetas de empleados con días en tiempo real */}
                        <div className="flex-1 overflow-y-auto p-6">
                            {panelEmployees.length === 0 ? (
                                <p className="py-12 text-center text-sm text-gray-400">
                                    No hay empleados {employeeTab === 'fijo' ? 'fijos' : 'temporales'}.
                                </p>
                            ) : <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">{panelEmployees.map((emp) => {
                                const absence = absenceForDay(emp.uid, openDayISO);
                                const assigned = assignmentsForDay(openDayISO).find((r) => r.employee.uid === emp.uid);
                                // Solo los días de la semana de programación
                                const weekDates = visibleDates.filter((d) => selectedWeekdays.includes(isoWeekday(d)));
                                const rangeDaysStatus = weekDates.map(toIsoDate).map((iso) => {
                                    const abs = absenceForDay(emp.uid, iso);
                                    const assign = resolveDayAssignment(iso, emp.uid);
                                    const closed = isClosedDay(iso);
                                    return { iso, abs, assigned: assign.calendarId !== null, closed };
                                });
                                const freeDays = rangeDaysStatus.filter((d) => !d.abs && !d.assigned && !d.closed).length;
                                const assignedDays = rangeDaysStatus.filter((d) => d.assigned).length;

                                return (
                                    <div
                                        key={emp.uid}
                                        className={`rounded-2xl border-2 p-5 ${absence ? 'opacity-50 border-gray-100' : assigned ? 'border-[#95c020] bg-[#f6fde8]' : 'border-gray-200 bg-white'}`}
                                    >
                                        {/* Header tarjeta */}
                                        <div className="flex items-center gap-4 mb-4">
                                            <div className={`flex h-12 w-12 flex-none items-center justify-center rounded-full text-base font-bold ${assigned ? 'bg-[#95c020] text-white' : 'bg-gray-100 text-gray-500'}`}>
                                                {emp.name.split(' ').map((n: string) => n[0]).slice(0, 2).join('')}
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <p className={`truncate text-base font-semibold ${assigned ? 'text-[#5e7a15]' : 'text-gray-800'}`}>
                                                    {emp.name}
                                                </p>
                                                <p className="text-sm text-gray-400">
                                                    {assignedDays > 0 ? `${assignedDays} prog.` : ''}{assignedDays > 0 && freeDays > 0 ? ' · ' : ''}{freeDays > 0 ? `${freeDays} libre${freeDays !== 1 ? 's' : ''}` : assignedDays === 0 ? 'Sin días libres' : ''}
                                                </p>
                                            </div>
                                        </div>

                                        {/* Días de la semana en tiempo real */}
                                        <div className="mb-4 flex gap-1.5">
                                            {rangeDaysStatus.map(({ iso, abs, assigned: dayAssigned, closed }) => {
                                                const isSelected = iso === openDayISO;
                                                const dayName = toDate(iso).toLocaleDateString('es-CO', { weekday: 'short' }).slice(0, 2).toUpperCase();
                                                let bg = 'bg-gray-100 text-gray-400';
                                                if (isSelected) bg = 'bg-[#a81c24] text-white';
                                                else if (abs) bg = 'bg-orange-100 text-orange-400';
                                                else if (closed) bg = 'bg-gray-50 text-gray-300';
                                                else if (dayAssigned) bg = 'bg-[#eaf3d3] text-[#5e7a15]';
                                                return (
                                                    <div key={iso} className={`flex flex-1 flex-col items-center rounded-xl py-2 text-center ${bg}`}>
                                                        <span className="text-[10px] font-bold uppercase leading-none">{dayName}</span>
                                                        <span className="text-sm font-bold leading-tight">{iso.slice(8)}</span>
                                                        <span className="text-xs leading-none">{abs ? '✕' : dayAssigned ? '✓' : closed ? '—' : '·'}</span>
                                                    </div>
                                                );
                                            })}
                                        </div>

                                        {/* Acción */}
                                        <div className="flex justify-end">
                                            {absence ? (
                                                <AbsenceBadge type={absence} />
                                            ) : assigned ? (
                                                <button
                                                    onClick={() => removeEmployee(emp.uid, assigned.workPositionId)}
                                                    className="rounded-lg border border-red-200 px-4 py-2 text-sm font-semibold text-red-400 hover:bg-red-50 transition-colors"
                                                >
                                                    Quitar
                                                </button>
                                            ) : dayCalendarId ? (
                                                workPositionsList.filter((wp) => wp.active).length > 0 ? (
                                                    <select
                                                        defaultValue=""
                                                        onChange={(ev) => {
                                                            if (ev.target.value) {
                                                                const currentOccupant = assignmentsForDay(openDayISO).find((r) => r.workPositionId === Number(ev.target.value));
                                                                if (currentOccupant) onSetEmployeeDate(currentOccupant.employee.uid, openDayISO, null, Number(ev.target.value));
                                                                onSetEmployeeDate(emp.uid, openDayISO, dayCalendarId, Number(ev.target.value));
                                                                ev.target.value = '';
                                                            }
                                                        }}
                                                        className="rounded-lg border border-[#a81c24] bg-white px-4 py-2 text-sm font-semibold text-[#a81c24] focus:outline-none"
                                                    >
                                                        <option value="">+ Asignar puesto</option>
                                                        {workPositionsList.filter((wp) => wp.active).map((wp) => (
                                                            <option key={wp.id} value={wp.id}>{wp.name}</option>
                                                        ))}
                                                    </select>
                                                ) : (
                                                    <button
                                                        onClick={() => onSetEmployeeDate(emp.uid, openDayISO, dayCalendarId, null)}
                                                        className="rounded-lg bg-[#a81c24] px-5 py-2 text-sm font-semibold text-white hover:bg-[#8e1720] transition-colors"
                                                    >
                                                        + Asignar
                                                    </button>
                                                )
                                            ) : (
                                                <span className="text-xs text-gray-300">Elige turno primero</span>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}</div>}
                        </div>

                        {/* Ausentes */}
                        {(() => {
                            const absent = employeesList.filter((e) => absenceForDay(e.uid, openDayISO));
                            return absent.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-1.5 border-t border-gray-100 bg-gray-50 px-4 py-2">
                                    <span className="text-[10px] font-semibold text-gray-500">Ausentes:</span>
                                    {absent.map((e) => (
                                        <span key={e.uid} className="flex items-center gap-1 text-[10px] text-gray-600">
                                            {e.name} <AbsenceBadge type={absenceForDay(e.uid, openDayISO)!} />
                                        </span>
                                    ))}
                                </div>
                            ) : null;
                        })()}
                    </div>
                    ) : null}
                </div>
                </div>
            )}
        </div>
    );
}
