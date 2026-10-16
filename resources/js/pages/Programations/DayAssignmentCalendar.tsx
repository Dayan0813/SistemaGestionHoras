import EmployeeAutocomplete from '@/pages/WorkConsolidation/EmployeeAutocomplete';
import { Edit3, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import {
    batchCoversDay,
    formatHours,
    getCalendarForDay,
    getProgramationForDay,
    getWorkPositionIdForDay,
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
    absenceForDay: (uid: string, dayISO: string) => 'vacaciones' | 'incapacidad' | null;
    onSetEmployeeDate: (uid: string, dayISO: string, calendarId: number | null, workPositionId?: number | null) => void;
    onEditCalendar: (id: number) => void;
    onCreateCalendar: () => void;
}) {
    const [openDayISO, setOpenDayISO] = useState<string | null>(null);
    // Horario elegido para el día completo (aplica a todos los puestos)
    const [dayCalendarId, setDayCalendarId] = useState<number | null>(null);
    const [rememberChoice, setRememberChoice] = useState(false);
    const [rememberedCalendarId, setRememberedCalendarId] = useState<number | null>(null);

    // A qué puesto (y con qué turno) está asignado un empleado un día concreto.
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

    const dayCalendar = dayCalendarId ? (calendars.find((c) => c.id === dayCalendarId) ?? null) : null;

    const openDay = (dayISO: string) => {
        setOpenDayISO(dayISO);
        const existingCalendarId = daySummary(dayISO).calendarId;
        if (existingCalendarId) {
            setDayCalendarId(existingCalendarId);
        } else if (rememberedCalendarId) {
            setDayCalendarId(rememberedCalendarId);
        } else {
            setDayCalendarId(calendars.length === 1 ? calendars[0].id : null);
        }
    };

    const closeDayModal = () => {
        setOpenDayISO(null);
        setDayCalendarId(null);
    };

    // Asignar (o reemplazar) un empleado a un puesto concreto un día concreto.
    // Un puesto solo puede tener un empleado por día.
    const assignEmployee = (uid: string, positionId: number, calId: number) => {
        if (!openDayISO) return;
        const currentOccupant = assignmentsForDay(openDayISO).find((r) => r.workPositionId === positionId);
        if (currentOccupant) {
            onSetEmployeeDate(currentOccupant.employee.uid, openDayISO, null, positionId);
        }
        onSetEmployeeDate(uid, openDayISO, calId, positionId);
    };

    const removeEmployee = (uid: string, positionId: number) => {
        if (!openDayISO) return;
        onSetEmployeeDate(uid, openDayISO, null, positionId);
    };

    // Cambiar el horario del día re-etiqueta a todos los empleados ya asignados.
    const pickDayCalendar = (calId: number) => {
        if (!openDayISO) return;
        setDayCalendarId(calId);
        setRememberedCalendarId(rememberChoice ? calId : null);
        assignmentsForDay(openDayISO).forEach((row) =>
            onSetEmployeeDate(row.employee.uid, openDayISO, calId, row.workPositionId),
        );
    };

    return (
        <div>
            {/* Calendarios mensuales */}
            <div className="space-y-6">
                {calendarMonths.map((month) => (
                    <div key={month} className="rounded-xl border border-gray-200 bg-white p-5">
                        <h3 className="mb-4 text-sm font-semibold text-gray-900 capitalize">
                            {toDate(`${month}-01`).toLocaleDateString('es-CO', { month: 'long', year: 'numeric' })}
                        </h3>
                        <div className="mb-2 grid grid-cols-7 gap-1.5 text-center text-[11px] font-bold tracking-wide text-gray-400 uppercase">
                            {['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((day) => (
                                <span key={day}>{day}</span>
                            ))}
                        </div>
                        <div className="grid grid-cols-7 gap-1.5">
                            {monthCalendar(month).map((date, index) => {
                                if (!date) return <span key={`empty-${index}`} />;
                                const iso = toIsoDate(date);
                                const inRange = rangeDates.some((rangeDate) => toIsoDate(rangeDate) === iso);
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
                                        title={closed ? `${iso} · Parque cerrado: el área descansa` : iso}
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
                                            <span className="text-sm leading-none font-semibold">{date.getDate()}</span>
                                            <DayTypeBadge type={dayType} />
                                        </div>
                                        {closed ? (
                                            <span className={`text-[10px] font-bold uppercase ${summary.count > 0 ? 'text-[#a81c24]' : 'text-gray-500'}`}>
                                                Cerrado{summary.count > 0 && ` · ${summary.count} programado${summary.count === 1 ? '' : 's'}`}
                                            </span>
                                        ) : dayType?.min_staff ? (
                                            <StaffingCount type={dayType} scheduled={summary.count} size="xs" />
                                        ) : (
                                            summary.count > 0 && (
                                                <span className={`flex items-center gap-1 text-[11px] font-bold ${isOpen ? 'text-white' : 'text-gray-500'}`}>
                                                    <i
                                                        className={`inline-block h-2 w-2 rounded-full ${
                                                            isOpen ? 'bg-white' : summaryCalendar ? shiftColor(summaryCalendar.shift_type).dot : 'bg-gray-400'
                                                        }`}
                                                    />
                                                    {summary.count} {summary.count === 1 ? 'persona' : 'personas'}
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

            {/* Modal unificado: puestos + empleados + horarios en una sola vista */}
            {openDayISO && (
                <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/40 p-4" onClick={closeDayModal}>
                    <div
                        className="relative flex max-h-[90vh] w-full max-w-4xl flex-col rounded-2xl bg-white shadow-xl"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {/* Cabecera */}
                        <div className="flex items-start justify-between gap-4 border-b border-gray-100 px-7 py-5">
                            <div>
                                <p className="text-xs font-bold tracking-widest text-gray-400 capitalize uppercase">
                                    {toDate(openDayISO).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' })}
                                </p>
                                <h2 className="mt-0.5 text-xl font-semibold text-gray-900">Programar puestos del día</h2>
                            </div>
                            <button
                                type="button"
                                onClick={closeDayModal}
                                className="mt-0.5 flex-none text-gray-400 hover:text-gray-600"
                            >
                                <X size={20} />
                            </button>
                        </div>

                        {/* Horarios del día + banner */}
                        <div className="border-b border-gray-100 px-7 py-4">
                            <StaffingRequirementBanner type={operatingDays[openDayISO]} scheduled={daySummary(openDayISO).count} />
                            <div className="mt-3 flex flex-wrap items-center gap-2">
                                <span className="text-xs font-semibold text-gray-500">Horario del día:</span>
                                {calendars.length === 0 ? (
                                    <button
                                        type="button"
                                        onClick={onCreateCalendar}
                                        className="flex items-center gap-1 text-xs font-bold text-[#a81c24] hover:underline"
                                    >
                                        <Plus size={12} /> Crear turno
                                    </button>
                                ) : (
                                    <>
                                        {calendars.map((cal) => {
                                            const active = dayCalendarId === cal.id;
                                            const color = shiftColor(cal.shift_type);
                                            return (
                                                <button
                                                    key={cal.id}
                                                    onClick={() => pickDayCalendar(cal.id)}
                                                    title={shiftLabel(cal)}
                                                    className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                                                        active
                                                            ? `border-transparent text-white ${color.badge}`
                                                            : 'border-gray-300 bg-white text-gray-600 hover:bg-gray-50'
                                                    }`}
                                                >
                                                    <span className={`h-2 w-2 rounded-full ${active ? 'bg-white/70' : color.dot}`} />
                                                    {shiftBadgeLetter(cal)} · {formatHours(cal)}
                                                </button>
                                            );
                                        })}
                                        <button
                                            type="button"
                                            onClick={onCreateCalendar}
                                            className="flex items-center gap-1 text-xs font-semibold text-gray-400 hover:text-[#a81c24]"
                                        >
                                            <Plus size={12} /> Nuevo turno
                                        </button>
                                    </>
                                )}
                                {calendars.length > 0 && (
                                    <label className="ml-auto flex items-center gap-1.5 text-xs text-gray-500">
                                        <input
                                            type="checkbox"
                                            checked={rememberChoice}
                                            onChange={(e) => {
                                                setRememberChoice(e.target.checked);
                                                setRememberedCalendarId(e.target.checked ? dayCalendarId : null);
                                            }}
                                            className="h-3.5 w-3.5 rounded border-gray-300 text-[#a81c24]"
                                        />
                                        Usar en los próximos días
                                    </label>
                                )}
                            </div>
                        </div>

                        {/* Ausentes */}
                        {(() => {
                            const absent = employeesList.filter((e) => absenceForDay(e.uid, openDayISO));
                            return absent.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 bg-gray-50 px-7 py-2.5">
                                    <span className="text-xs font-semibold text-gray-500">Ausentes:</span>
                                    {absent.map((e) => (
                                        <span key={e.uid} className="flex items-center gap-1 text-xs text-gray-600">
                                            {e.name} <AbsenceBadge type={absenceForDay(e.uid, openDayISO)!} />
                                        </span>
                                    ))}
                                </div>
                            ) : null;
                        })()}

                        {/* Cuerpo: tabla de puestos */}
                        <div className="min-h-0 flex-1 overflow-y-auto px-7 py-5">
                            {workPositionsList.length === 0 ? (
                                <p className="rounded-xl border border-dashed border-gray-300 bg-gray-50 p-8 text-center text-sm text-gray-400">
                                    No hay puestos configurados para esta área todavía.
                                </p>
                            ) : !dayCalendarId ? (
                                <p className="rounded-xl border border-dashed border-gray-300 bg-gray-50 p-8 text-center text-sm text-gray-400">
                                    Elige el horario del día arriba para empezar a asignar empleados.
                                </p>
                            ) : (
                                <PositionsTable
                                    dayISO={openDayISO}
                                    dayCalendarId={dayCalendarId}
                                    attractions={attractions}
                                    workPositionsList={workPositionsList}
                                    employeesList={employeesList}
                                    calendars={calendars}
                                    shiftLabel={shiftLabel}
                                    shiftBadgeLetter={shiftBadgeLetter}
                                    absenceForDay={absenceForDay}
                                    assignmentsForDay={assignmentsForDay}
                                    onAssign={assignEmployee}
                                    onRemove={removeEmployee}
                                    onEditPosition={onEditPosition}
                                    onDeletePosition={onDeletePosition}
                                />
                            )}
                        </div>

                        {/* Pie */}
                        <div className="border-t border-gray-100 px-7 py-4">
                            <button
                                onClick={closeDayModal}
                                className="w-full rounded-md bg-[#a81c24] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#c9252d]"
                            >
                                Guardar y cerrar
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

/* =========================================================
   Sub-componente: tabla de puestos agrupados por atracción
   Cada fila = un puesto · selector de empleado · horario
========================================================= */
function PositionsTable({
    dayISO,
    dayCalendarId,
    attractions,
    workPositionsList,
    employeesList,
    calendars,
    shiftLabel,
    shiftBadgeLetter,
    absenceForDay,
    assignmentsForDay,
    onAssign,
    onRemove,
    onEditPosition,
    onDeletePosition,
}: {
    dayISO: string;
    dayCalendarId: number;
    attractions: string[];
    workPositionsList: WorkPosition[];
    employeesList: Employee[];
    calendars: Calendar[];
    shiftLabel: (c: Calendar) => string;
    shiftBadgeLetter: (c: Calendar) => string;
    absenceForDay: (uid: string, dayISO: string) => 'vacaciones' | 'incapacidad' | null;
    assignmentsForDay: (dayISO: string) => { employee: Employee; workPositionId: number; calendarId: number | null }[];
    onAssign: (uid: string, positionId: number, calendarId: number) => void;
    onRemove: (uid: string, positionId: number) => void;
    onEditPosition: (id: number) => void;
    onDeletePosition: (id: number) => void;
}) {
    const allAssignments = assignmentsForDay(dayISO);
    const assignedUids = new Set(allAssignments.map((r) => r.employee.uid));

    return (
        <div className="space-y-6">
            {attractions.map((attraction) => {
                const positions = workPositionsList.filter((wp) => wp.attraction === attraction && wp.active);
                if (positions.length === 0) return null;
                return (
                    <div key={attraction}>
                        <p className="mb-2 text-[11px] font-bold tracking-widest text-gray-400 uppercase">{attraction}</p>
                        <div className="overflow-x-auto rounded-xl border border-gray-200">
                            <table className="w-full border-collapse text-sm">
                                <thead>
                                    <tr className="bg-gray-50">
                                        <th className="border-b border-gray-200 px-4 py-2.5 text-left text-[10px] font-bold tracking-wide text-gray-400 uppercase">
                                            Puesto
                                        </th>
                                        <th className="border-b border-gray-200 px-4 py-2.5 text-left text-[10px] font-bold tracking-wide text-gray-400 uppercase">
                                            Empleado asignado
                                        </th>
                                        <th className="border-b border-gray-200 px-4 py-2.5 text-left text-[10px] font-bold tracking-wide text-gray-400 uppercase">
                                            Horario
                                        </th>
                                        <th className="w-16 border-b border-gray-200" />
                                    </tr>
                                </thead>
                                <tbody>
                                    {positions.map((wp) => (
                                        <PositionRow
                                            key={wp.id}
                                            wp={wp}
                                            dayISO={dayISO}
                                            dayCalendarId={dayCalendarId}
                                            employeesList={employeesList}
                                            workPositionsList={workPositionsList}
                                            calendars={calendars}
                                            shiftLabel={shiftLabel}
                                            shiftBadgeLetter={shiftBadgeLetter}
                                            absenceForDay={absenceForDay}
                                            allAssignments={allAssignments}
                                            assignedUids={assignedUids}
                                            onAssign={onAssign}
                                            onRemove={onRemove}
                                            onEdit={onEditPosition}
                                            onDelete={onDeletePosition}
                                        />
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

/* =========================================================
   Sub-componente: una fila de puesto
========================================================= */
function PositionRow({
    wp,
    dayISO,
    dayCalendarId,
    employeesList,
    workPositionsList,
    calendars,
    shiftLabel,
    shiftBadgeLetter,
    absenceForDay,
    allAssignments,
    assignedUids,
    onAssign,
    onRemove,
    onEdit,
    onDelete,
}: {
    wp: WorkPosition;
    dayISO: string;
    dayCalendarId: number;
    employeesList: Employee[];
    workPositionsList: WorkPosition[];
    calendars: Calendar[];
    shiftLabel: (c: Calendar) => string;
    shiftBadgeLetter: (c: Calendar) => string;
    absenceForDay: (uid: string, dayISO: string) => 'vacaciones' | 'incapacidad' | null;
    allAssignments: { employee: Employee; workPositionId: number; calendarId: number | null }[];
    assignedUids: Set<string>;
    onAssign: (uid: string, positionId: number, calendarId: number) => void;
    onRemove: (uid: string, positionId: number) => void;
    onEdit: (id: number) => void;
    onDelete: (id: number) => void;
}) {
    // Empleado actualmente asignado a ESTE puesto este día
    const assigned = allAssignments.find((r) => r.workPositionId === wp.id);
    const assignedEmployee = assigned ? assigned.employee : null;
    const assignedCalendar = assigned?.calendarId ? calendars.find((c) => c.id === assigned.calendarId) ?? null : null;

    // Empleados disponibles: no ausentes y no asignados a ESTE puesto
    // — los que ya están en otro puesto también aparecen (se reasignan al seleccionarlos)
    // — los que tienen cargo coincidente van primero, luego los libres, luego los ya asignados a otro puesto
    const posNameLower = wp.name.toLowerCase();
    const available = employeesList.filter(
        (e) => e.uid !== assignedEmployee?.uid && !absenceForDay(e.uid, dayISO),
    );
    const freeEmployees = available.filter((e) => !assignedUids.has(e.uid));
    const occupiedElsewhere = available.filter((e) => assignedUids.has(e.uid));
    const matchingFirst = [
        ...freeEmployees.filter((e) => e.cargo?.name.toLowerCase() === posNameLower),
        ...freeEmployees.filter((e) => e.cargo?.name.toLowerCase() !== posNameLower),
        ...occupiedElsewhere,
    ];

    return (
        <tr className="group border-b border-gray-100 last:border-0 hover:bg-gray-50/60">
            {/* Nombre del puesto */}
            <td className="px-4 py-3 align-middle">
                <div className="flex items-center gap-2">
                    <span className="font-medium text-gray-800">{wp.name}</span>
                    <span className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                        <button
                            type="button"
                            onClick={() => onEdit(wp.id)}
                            title="Editar puesto"
                            className="text-gray-300 hover:text-gray-600"
                        >
                            <Edit3 size={13} />
                        </button>
                        <button
                            type="button"
                            onClick={() => onDelete(wp.id)}
                            title="Eliminar puesto"
                            className="text-gray-300 hover:text-red-500"
                        >
                            <Trash2 size={13} />
                        </button>
                    </span>
                </div>
            </td>

            {/* Selector de empleado */}
            <td className="px-4 py-3 align-middle">
                {assignedEmployee ? (
                    <span className="inline-flex items-center gap-2 rounded-full bg-[#eaf3d3] py-1 pr-2 pl-3 text-xs font-medium text-[#5e7a15]">
                        {assignedEmployee.name}
                        {assignedEmployee.cargo?.name && (
                            <span className="text-[#7ea019]">· {assignedEmployee.cargo.name}</span>
                        )}
                        <button
                            type="button"
                            onClick={() => onRemove(assignedEmployee.uid, wp.id)}
                            title="Quitar"
                            className="flex h-4 w-4 items-center justify-center rounded-full text-[#7ea019] hover:bg-[#c5e07a] hover:text-[#3d5c00]"
                        >
                            <X size={10} />
                        </button>
                    </span>
                ) : (
                    <div className="w-full min-w-[180px]">
                        <EmployeeAutocomplete
                            items={matchingFirst}
                            getLabel={(e) => e.name}
                            getSubLabel={(e) => {
                                if (assignedUids.has(e.uid)) {
                                    const otherPos = allAssignments.find((r) => r.employee.uid === e.uid);
                                    const otherWp = otherPos ? workPositionsList.find((p) => p.id === otherPos.workPositionId) : null;
                                    return otherWp ? `Ya en: ${otherWp.name}` : 'Ya asignado';
                                }
                                return e.cargo?.name ?? '';
                            }}
                            onSelect={(e) => onAssign(e.uid, wp.id, dayCalendarId)}
                            placeholder="Agregar empleado…"
                        />
                    </div>
                )}
            </td>

            {/* Horario asignado */}
            <td className="px-4 py-3 align-middle">
                {assignedEmployee && assignedCalendar ? (
                    <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-mono text-[10px] font-bold text-white ${shiftColor(assignedCalendar.shift_type).badge}`}
                    >
                        {shiftBadgeLetter(assignedCalendar)} · {shiftLabel(assignedCalendar)} · {formatHours(assignedCalendar)}
                    </span>
                ) : assignedEmployee ? (
                    <span className="text-xs text-gray-400">Sin horario</span>
                ) : (
                    <span className="text-xs text-gray-300">—</span>
                )}
            </td>

            {/* Espacio reservado (acciones en la col nombre) */}
            <td className="px-2" />
        </tr>
    );
}
