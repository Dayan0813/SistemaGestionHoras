import EmployeeProfileModal from '@/Components/EmployeeProfileModal';
import axios from 'axios';
import dayjs from 'dayjs';
import { ChevronLeft, ChevronRight, FileSpreadsheet } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { type ClosedDayExitTimes, DEFAULT_CLOSED_DAY_EXIT_TIMES, isParkClosed, weeksOfMonth } from './programaciones.helpers';
import ShiftPickerPopover from './ShiftPickerPopover';
import { AbsenceBadge, useAreaAbsences } from './useAreaAbsences';
import { useHolidays } from './useHolidays';
import { DayTypeBadge, StaffingCount, useOperatingDays } from './useOperatingDays';

/* =========================
   TIPOS
========================= */

interface Calendar {
    id: number;
    area_id: number;
    hora_entrada: string | null;
    hora_salida: string | null;
    shift_type: 'D' | 'N';
    is_custom: boolean;
    created_for_employee_uid: string | null;
}

interface WorkPosition {
    id: number;
    attraction: string;
    name: string;
}

interface ProgramationOverride {
    id: number;
    date: string;
    calendar: Calendar;
    work_position_id: number | null;
    work_position: WorkPosition | null;
}

interface Programation {
    id: number;
    calendar_id: number;
    work_position_id: number | null;
    status: string;
    start_date: string;
    end_date: string;
    work_days: number[] | null;
    calendar: Calendar;
    work_position: WorkPosition | null;
    overrides: ProgramationOverride[];
    // "absence:{id}" cuando esta fila fue creada por EmployeeAbsenceController::store() para
    // que un reemplazo cubra a un empleado ausente (vacaciones/incapacidad) — ver
    // EmployeeAbsence::groupCode(). null/otro valor en cualquier programación normal.
    group_code: string | null;
}

interface Contrato {
    id: number;
    name: string;
}

interface Employee {
    uid: string;
    name: string;
    contrato?: Contrato | null;
    programations: Programation[];
}

interface Props {
    areaId: number;
    areaName?: string;
    canEdit?: boolean;
    // Contenido extra (ej. un botón de gestión) que se renderiza junto a los selectores de mes/año.
    rightSlot?: React.ReactNode;
    // Cuando se pasan desde el padre, los controles de mes/año internos se ocultan.
    externalYear?: number;
    externalMonth?: number;
}

interface AnchorRect { top: number; bottom: number; left: number; width: number; }

// Un empleado trabajando un puesto un día concreto — lo que antes vivía como
// texto secundario dentro de la celda del empleado, ahora ES la celda.
interface DayAssignment {
    employeeUid: string;
    employeeName: string;
    contrato?: Contrato | null;
    calendar: Calendar;
    isAbsenceReplacement: boolean;
    isDraft:boolean;
}

// Índice 0 sin usar: 1=Lunes ... 7=Domingo, igual convención que Carbon::dayOfWeekIso en el backend.
const weekdayLabels = ['', 'L', 'M', 'M', 'J', 'V', 'S', 'D'];
// Mismo criterio que en Programaciones.tsx: el contrato es texto libre del
// catálogo, solo se resalta en ámbar cuando el nombre sugiere "temporal".
const contractBadgeColor = (name?: string | null) =>
    name?.toLowerCase().includes('temporal') ? 'bg-amber-100 text-amber-700' : 'bg-[#eaf3d3] text-[#5e7a15]';

/* =========================
   COMPONENT
   Grilla de solo lectura con lo que los coordinadores subieron para un área:
   mes/año, una fila por puesto de trabajo (agrupado por atracción) y una
   columna por día — cada celda muestra quién cubre ese puesto ese día. Si el
   área no tiene puestos configurados (modo fijo), cae a una fila por empleado.
========================= */
export default function AreaScheduleGrid({ areaId, areaName, canEdit, rightSlot, externalYear, externalMonth }: Props) {

    const [internalYear, setYear] = useState(dayjs().year());
    const [internalMonth, setMonth] = useState(dayjs().month() + 1);
    const year = externalYear ?? internalYear;
    const month = externalMonth ?? internalMonth;
    const controlled = externalYear !== undefined && externalMonth !== undefined;
    // Semana visible (índice dentro de monthWeeks) de la tabla "Empleados x días" en modo
    // fijo — se resetea a la semana que contiene hoy (o la primera del mes) al cambiar de
    // área/mes/año, igual que ya hace el scroll horizontal más abajo.
    const [weekIndex, setWeekIndex] = useState(0);
    // Periodo del botón "Exportar a Excel": '' = mes completo, o el lunes ('YYYY-MM-DD') de la semana.
    const [exportWeekStart, setExportWeekStart] = useState('');
    const exportWeeks = useMemo(() => weeksOfMonth(year, month), [year, month]);
    useEffect(() => setExportWeekStart(''), [year, month]);
    const [employees, setEmployees] = useState<Employee[]>([]);
    const [schedulingMode, setSchedulingMode] = useState<string>('fijo');
    const [highSeasonRanges, setHighSeasonRanges] = useState<{ start: string; end: string }[]>([]);
    const [closedDayExitTimes, setClosedDayExitTimes] = useState<ClosedDayExitTimes>(DEFAULT_CLOSED_DAY_EXIT_TIMES);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [profileUid, setProfileUid] = useState<string | null>(null);
    const scrollRef = useRef<HTMLDivElement>(null);

    // Edición de turno (solo cuando canEdit=true)
    const [areaCalendars, setAreaCalendars] = useState<Calendar[]>([]);
    const [editPicker, setEditPicker] = useState<{ programationId: number; dayISO: string; rect: AnchorRect } | null>(null);
    const [savingOverride, setSavingOverride] = useState(false);
    const [successToast, setSuccessToast] = useState<string | null>(null);

    // La tabla muestra el mes completo con scroll horizontal: sin esto, al
    // cambiar de área o de mes se quedaba desplazada donde estaba antes,
    // dando la impresión de que faltaban datos que en realidad estaban más
    // a la izquierda (día 1 en adelante).
    useEffect(() => {
        scrollRef.current?.scrollTo({ left: 0 });
    }, [areaId, year, month]);

    // new Date(year, monthIndex, day) siempre construye en hora local, a diferencia de
    // dayjs(`${year}-${month}-${day}`) que delega en el parser nativo de Date y trata
    // los strings sin hora como medianoche UTC (corriendo el día mostrado hacia atrás
    // en zonas horarias detrás de UTC, ej. Colombia).
    // Memoizado: sin esto, "days" era un array NUEVO en cada render (así el usuario solo
    // escribiera en un input o abriera el modal de perfil), lo que invalidaba en cascada
    // todos los useMemo que dependen de él (positions, programationByEmployeeAndDay,
    // monthWeeks, weeklyOverages) — recalculando el mes completo en cada render sin que
    // cambiara ningún dato real.
    const days = useMemo(() => {
        const daysInMonth = dayjs(new Date(year, month - 1, 1)).daysInMonth();
        return Array.from({ length: daysInMonth }, (_, i) => dayjs(new Date(year, month - 1, i + 1)));
    }, [year, month]);
    // Tipo de día (AA, A, B, C...) del calendario operativo, para mostrarlo en los encabezados.
    // Se pasa areaId para que cada día traiga también el personal mínimo del área.
    const operatingDays = useOperatingDays(days[0].format('YYYY-MM-DD'), days[days.length - 1].format('YYYY-MM-DD'), areaId);
    // Vacaciones e incapacidades: esos días el turno se quita, así que se muestra la ausencia
    // en vez de dejar la celda en blanco.
    const { absenceFor, absencesOn } = useAreaAbsences(areaId);
    const holidays = useHolidays(days[0]?.format('YYYY-MM-DD') ?? null, days[days.length - 1]?.format('YYYY-MM-DD') ?? null);

    /* =========================
       HELPERS
    ========================= */

    // Comparación por string ISO ("YYYY-MM-DD" ordena igual lexicográfica y cronológicamente):
    // evita re-parsear las fechas del backend con dayjs y el corrimiento de día por UTC.
    // 1=Lunes ... 7=Domingo, igual convención que Carbon::dayOfWeekIso en el backend.
    const isoWeekday = (dayISO: string) => {
        const jsDay = dayjs(new Date(`${dayISO}T00:00:00`)).day();
        return jsDay === 0 ? 7 : jsDay;
    };
    // 6=Sábado, 7=Domingo en la convención isoWeekday de arriba.
    const isWeekend = (dayISO: string) => {
        const wd = isoWeekday(dayISO);
        return wd === 6 || wd === 7;
    };

    // Lunes/martes de parque cerrado (fuera de temporada alta): mismo criterio que
    // OperatingCalendar::isParkClosed() en el backend y Programaciones.tsx.
    const isClosedDay = (dayISO: string) => isParkClosed(dayISO, highSeasonRanges, closedDayExitTimes, holidays);
    const isVariableArea = schedulingMode === 'variable';

   const coversDate = (p: Programation, dayISO: string) => {
    // Un override puntual para esta fecha cubre el día aunque caiga fuera del rango original
    // start_date/end_date de la fila (ver upsertOverride en el backend — un Excel/edición puede
    // agregar una excepción para un día que la fila base no cubría todavía).
    if (p.overrides?.some((o) => o.date === dayISO)) return true;
    if (dayISO < p.start_date.slice(0, 10) || dayISO > p.end_date.slice(0, 10)) return false;
    if (!p.work_days || p.work_days.length === 0) return true;
    return p.work_days.includes(isoWeekday(dayISO));
};


    // employeeUid|dayISO -> programación que cubre ese día, precalculado UNA vez por
    // employees/days (antes cada celda de la tabla llamaba a employee.programations.find(),
    // recorriendo TODAS las programaciones del empleado por cada día visible — con muchos
    // empleados y meses de historial esto se notaba, sobre todo en la tabla de modo fijo que
    // consulta un día por celda para cada empleado x día de la semana).
    const programationByEmployeeAndDay = useMemo(() => {
        const index = new Map<string, Programation>();
        for (const employee of employees) {
            for (const day of days) {
                const dayISO = day.format('YYYY-MM-DD');
                const key = `${employee.uid}|${dayISO}`;
                if (index.has(key)) continue;
                const programation = employee.programations.find((p) => coversDate(p, dayISO));
                if (programation) index.set(key, programation);
            }
        }
        return index;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [employees, days]);

    const getProgramationForDay = (employee: Employee, dayISO: string) =>
        programationByEmployeeAndDay.get(`${employee.uid}|${dayISO}`) ?? null;

    const getCalendarForDay = (programation: Programation, date: string) => {
        const override = programation.overrides?.find((o) => o.date === date);
        return override?.calendar ?? programation.calendar;
    };

    // El puesto es del rango completo (programation.work_position_id) salvo que ese día puntual
    // haya sido reemplazado por una excepción que trae su propio puesto (ver
    // ProgramationsController::store) — una excepción que solo cambió el turno no trae puesto
    // propio (work_position_id queda null) y ahí se sigue usando el de la fila.
    const getWorkPositionForDay = (programation: Programation, date: string): WorkPosition | null => {
        const override = programation.overrides?.find((o) => o.date === date);
        if (override && override.work_position_id !== null) return override.work_position;
        return programation.work_position;
    };

    // true si esta fila de programación fue creada por una ausencia (vacaciones/incapacidad)
    // para que este empleado cubra a otro — ver EmployeeAbsenceController::store().
    const isAbsenceReplacement = (programation: Programation) => (programation.group_code ?? '').startsWith('absence:');
    const isDraft = (programation : Programation ) => programation.status === 'Borrador' ;

    // Índice invertido: de "por empleado, qué puesto" a "por puesto, qué empleado(s)" — un
    // puesto puede tener más de una persona el mismo día, así que cada celda es una lista.
    // Se calcula aquí (antes que hoursForEmployeeDay) porque positions.length es lo que indica
    // si el área es de modo fijo (0 puestos) o variable (>0), y hoursForEmployeeDay lo usa.
    const { positions, cellsByPositionAndDay } = useMemo(() => {
        const positionsById = new Map<number, WorkPosition>();
        const cells = new Map<string, DayAssignment[]>();

        for (const employee of employees) {
            for (const programation of employee.programations) {
                for (const day of days) {
                    const dayISO = day.format('YYYY-MM-DD');
                    if (!coversDate(programation, dayISO)) continue;

                    const workPosition = getWorkPositionForDay(programation, dayISO);
                    if (!workPosition) continue;

                    positionsById.set(workPosition.id, workPosition);

                    const key = `${workPosition.id}::${dayISO}`;
                    const list = cells.get(key) ?? [];
                    list.push({
                        employeeUid: employee.uid,
                        employeeName: employee.name,
                        contrato: employee.contrato,
                        calendar: getCalendarForDay(programation, dayISO),
                        isAbsenceReplacement: isAbsenceReplacement(programation),
                        isDraft: isDraft(programation),
                    });
                    cells.set(key, list);
                }
            }
        }

        const positions = [...positionsById.values()].sort((a, b) => a.attraction.localeCompare(b.attraction) || a.name.localeCompare(b.name));

        return { positions, cellsByPositionAndDay: cells };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [employees, year, month]);

    // Empleados únicos programados un día concreto — sirve para el StaffingCount en encabezados,
    // tanto en modo variable (suma todas las posiciones) como en modo fijo (empleados con turno).
    const scheduledCountForDay = useCallback((dayISO: string): number => {
        const uids = new Set<string>();
        for (const employee of employees) {
            const prog = programationByEmployeeAndDay.get(`${employee.uid}|${dayISO}`);
            if (prog) uids.add(employee.uid);
        }
        return uids.size;
    }, [employees, programationByEmployeeAndDay]);



    // Semanas del mes (lunes a domingo), con null en los huecos antes del día 1 o después del
    // último — mismo criterio que monthCalendar() en Programations/programaciones.helpers.ts,
    // adaptado a dayjs. La usan el calendario de modo fijo y el resumen de horas por semana.
    const monthWeeks = useMemo(() => {
        type DayCell = (typeof days)[number] | null;
        const first = dayjs(new Date(year, month - 1, 1));
        const blanks = (first.day() + 6) % 7;
        const cells: DayCell[] = [...Array(blanks).fill(null), ...days];
        while (cells.length % 7 !== 0) cells.push(null);
        const weeks: DayCell[][] = [];
        for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
        return weeks;
    }, [year, month, days]);

    // Al cambiar de área/mes/año, la semana visible salta a la que contiene hoy (si hoy cae en
    // el mes mostrado) o si no a la primera semana del mes — evita que quede "congelada" en un
    // índice de semana que ya no tiene sentido para el nuevo período.
    useEffect(() => {
        const todayISO = dayjs().format('YYYY-MM-DD');
        const idx = monthWeeks.findIndex((week) => week.some((day) => day?.format('YYYY-MM-DD') === todayISO));
        setWeekIndex(idx >= 0 ? idx : 0);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [areaId, year, month]);


    /* =========================
       FETCH DATA
    ========================= */

    const fetchProgramations = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            // validateStatus: aceptar también 500 — en este entorno el terminate() del framework
            // lanza MissingAppKeyException después de enviar la respuesta correcta, lo que hace
            // que el status HTTP sea 500 aunque el body JSON llegó completo.
            const res = await axios.get(route('programations.dinamicDetails', areaId), {
                params: { year, month },
                validateStatus: (s) => s < 600,
            });
            if (res.data && typeof res.data === 'object' && 'employees' in res.data) {
                setEmployees(res.data.employees);
                setSchedulingMode(res.data.scheduling_mode ?? 'fijo');
                setHighSeasonRanges(res.data.high_season_ranges ?? []);
                setClosedDayExitTimes(res.data.closed_day_exit_times ?? DEFAULT_CLOSED_DAY_EXIT_TIMES);
            } else if (res.status === 500 && res.data && typeof res.data === 'object') {
                // 500 del terminate() pero con JSON válido sin employees — tratarlo como vacío
                setEmployees([]);
            } else {
                setError(`Error ${res.status}: No se pudo cargar la programación de esta área.`);
                setEmployees([]);
            }
        } catch {
            setError('No se pudo cargar la programación de esta área.');
            setEmployees([]);
        } finally {
            setLoading(false);
        }
    }, [areaId, year, month]);

    useEffect(() => {
        fetchProgramations();
    }, [fetchProgramations]);

    // Cargar calendarios del área solo cuando se puede editar
    useEffect(() => {
        if (!canEdit) return;
        axios.get(route('calendars.byAreaReadonly', areaId), { validateStatus: (s) => s < 600 })
            .then((r) => Array.isArray(r.data) ? setAreaCalendars((r.data as Calendar[]).filter((c) => !c.is_custom)) : null)
            .catch(() => setAreaCalendars([]));
    }, [areaId, canEdit]);

    const saveOverride = async (calendarId: number) => {
        if (!editPicker) return;
        setSavingOverride(true);
        try {
            await axios.post(route('programations.singleOverride'), {
                programation_id: editPicker.programationId,
                date: editPicker.dayISO,
                calendar_id: calendarId,
            });
            setEditPicker(null);
            await fetchProgramations();
            setSuccessToast('Turno actualizado correctamente');
            setTimeout(() => setSuccessToast(null), 3000);
        } catch {
            alert('No se pudo guardar el cambio. Intenta de nuevo.');
        } finally {
            setSavingOverride(false);
        }
    };

    /* =========================
       RENDER
    ========================= */

    return (
        <div>
            <div className={controlled ? 'flex flex-wrap items-center gap-3 px-4 py-2 border-b border-gray-100 bg-gray-50' : 'mb-6 flex flex-wrap items-center gap-4 p-5'}>
                {controlled && areaName && (
                    <span className="text-sm font-bold text-gray-700">{areaName}</span>
                )}
                {!controlled && (
                    <>
                        <label className="text-xs font-semibold text-gray-500">
                            Mes
                            <select
                                value={month}
                                onChange={(e) => setMonth(Number(e.target.value))}
                                className="mt-1 block rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-800"
                            >
                                {Array.from({ length: 12 }, (_, i) => (
                                    <option key={i} value={i + 1}>
                                        {dayjs().month(i).format('MMMM')}
                                    </option>
                                ))}
                            </select>
                        </label>

                        <label className="text-xs font-semibold text-gray-500">
                            Año
                            <select
                                value={year}
                                onChange={(e) => setYear(Number(e.target.value))}
                                className="mt-1 block rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-800"
                            >
                                {Array.from(
                                    { length: Math.max(year, dayjs().year()) + 1 - dayjs().year() + 1 },
                                    (_, i) => dayjs().year() + i,
                                ).map((y) => (
                                    <option key={y} value={y}>
                                        {y}
                                    </option>
                                ))}
                            </select>
                        </label>
                    </>
                )}

                <div className="ml-auto flex items-center gap-2 self-end">
                    {(
                        <>
                            <select
                                value={exportWeekStart}
                                onChange={(e) => setExportWeekStart(e.target.value)}
                                title="Periodo a exportar"
                                className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-800"
                            >
                                <option value="">Mes completo</option>
                                {exportWeeks.map((week) => (
                                    <option key={week.start} value={week.start}>
                                        {week.label}
                                    </option>
                                ))}
                            </select>
                            <a
                                href={route('programations.exportMonth', {
                                    area: areaId,
                                    year,
                                    month,
                                    ...(exportWeekStart ? { week_start: exportWeekStart } : {}),
                                })}
                                className="flex items-center gap-1.5 rounded-md border border-[#95c020] px-3 py-2 text-sm font-semibold text-[#95c020] hover:bg-[#95c020] hover:text-white"
                            >
                                <FileSpreadsheet className="h-4 w-4" /> Exportar a Excel
                            </a>
                        </>
                    )}
                    {rightSlot}
                </div>
            </div>

            {error && <p className="mx-5 mb-3 text-sm text-red-600">{error}</p>}

            {positions.length > 0 ? (
                <div ref={scrollRef} className={`overflow-x-auto border-gray-200 bg-white ${controlled ? 'border-t' : 'mx-5 mb-5 rounded-xl border'}`}>
                    <table className="w-full table-fixed border-separate border-spacing-0 text-xs">
                        <thead>
                            <tr>
                                <th className="sticky left-0 z-20 w-[260px] border-r border-b border-gray-200 bg-gray-50 px-5 py-4 text-left text-[11px] font-bold tracking-wide text-gray-500 uppercase">
                                    Atracción · Puesto
                                </th>

                                {days.map((day) => {
                                    const dayISO = day.format('YYYY-MM-DD');
                                    const closed = isClosedDay(dayISO);
                                    return (
                                        <th
                                            key={dayISO}
                                            className={`h-[64px] w-[170px] border-b border-gray-200 text-center font-semibold text-gray-500 ${
                                                isWeekend(dayISO) ? 'bg-gray-50' : ''
                                            } ${closed && isVariableArea ? 'bg-slate-50' : ''}`}
                                        >
                                            <div className="text-base leading-tight text-gray-700">{day.format('D')}</div>
                                            <div className="mt-0.5 text-[11px] leading-tight font-semibold text-gray-400">
                                                {weekdayLabels[isoWeekday(dayISO)]}
                                            </div>
                                            {closed && isVariableArea && (
                                                <span className="mt-0.5 block text-[8px] font-semibold text-slate-400 normal-case">Descanso</span>
                                            )}
                                            <DayTypeBadge type={operatingDays[dayISO]} className="mt-1" />
                                            {operatingDays[dayISO]?.min_staff && (
                                                <div className="mt-1 flex justify-center">
                                                    <StaffingCount type={operatingDays[dayISO]} scheduled={scheduledCountForDay(dayISO)} size="xs" />
                                                </div>
                                            )}
                                        </th>
                                    );
                                })}
                            </tr>
                        </thead>

                        <tbody>
                            {positions.map((position) => (
                                <tr key={position.id} className="transition hover:bg-gray-50/60">
                                    {/* PUESTO */}
                                    <td className="sticky left-0 z-10 border-r border-b border-gray-100 bg-white px-5 py-4">
                                        <div className="truncate text-[11px] font-semibold tracking-wide text-gray-400 uppercase">
                                            {position.attraction}
                                        </div>
                                        <div className="truncate text-sm font-medium text-gray-900">{position.name}</div>
                                    </td>

                                    {/* DÍAS */}
                                    {days.map((day) => {
                                        const dayISO = day.format('YYYY-MM-DD');
                                        const assignments = cellsByPositionAndDay.get(`${position.id}::${dayISO}`) ?? [];
                                        const weekend = isWeekend(dayISO);
                                        const closed = isClosedDay(dayISO);

                                        return (
                                            <td
                                                key={dayISO}
                                                className={`space-y-2.5 border-b border-gray-100 px-3 py-3.5 align-top ${weekend ? 'bg-gray-50' : ''} ${closed && isVariableArea ? 'bg-slate-50' : ''}`}
                                            >
                                                {closed && isVariableArea ? (
                                                    <span className="text-[11px] font-semibold text-slate-400 italic">Descanso</span>
                                                ) : (
                                                    assignments.map((a) => {
                                                        const prog = programationByEmployeeAndDay.get(`${a.employeeUid}|${dayISO}`) ?? null;
                                                        return (
                                                            <div key={a.employeeUid} className="leading-tight">
                                                                <div className="flex items-center gap-1">
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => setProfileUid(a.employeeUid)}
                                                                        className={`block min-w-0 flex-1 truncate text-left text-sm font-semibold hover:text-[#a81c24] hover:underline ${
                                                                            a.isDraft ? 'text-gray-400 italic' : 'text-gray-900'
                                                                        }`}
                                                                    >
                                                                        {a.employeeName}
                                                                    </button>
                                                                    {canEdit && prog && (
                                                                        <button
                                                                            type="button"
                                                                            title="Cambiar turno"
                                                                            onClick={(e) => {
                                                                                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                                                                                setEditPicker({ programationId: prog.id, dayISO, rect: { top: rect.top, bottom: rect.bottom, left: rect.left, width: rect.width } });
                                                                            }}
                                                                            className="shrink-0 rounded p-0.5 text-gray-300 hover:bg-gray-100 hover:text-[#a81c24]"
                                                                        >
                                                                            <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                                                                        </button>
                                                                    )}
                                                                </div>
                                                                {a.calendar?.hora_entrada && a.calendar?.hora_salida && (
                                                                    <div className="text-[9px] text-gray-500 whitespace-nowrap">
                                                                        {a.calendar.hora_entrada.slice(0, 5)}–{a.calendar.hora_salida.slice(0, 5)}
                                                                    </div>
                                                                )}
                                                                <div className="mt-1 flex items-center gap-1.5">
                                                                    {a.contrato?.name && (
                                                                        <span
                                                                            className={`flex-none rounded-full px-1.5 py-0.5 text-[8px] font-semibold whitespace-nowrap ${contractBadgeColor(a.contrato.name)}`}
                                                                        >
                                                                            {a.contrato.name}
                                                                        </span>
                                                                    )}
                                                                    {a.isDraft && (
                                                                        <span
                                                                            title="Turno en borrador, todavía sin confirmar"
                                                                            className="flex-none rounded-full bg-gray-100 px-1.5 py-0.5 text-[8px] font-semibold whitespace-nowrap text-gray-500"
                                                                        >
                                                                            Borrador
                                                                        </span>
                                                                    )}
                                                                    {a.isAbsenceReplacement && (
                                                                        <span
                                                                            title="Cubre a un empleado ausente (vacaciones/incapacidad)"
                                                                            className="flex-none rounded-full bg-sky-100 px-1.5 py-0.5 text-[8px] font-semibold whitespace-nowrap text-sky-700"
                                                                        >
                                                                            Reemplazo
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        );
                                                    })
                                                )}
                                            </td>
                                        );
                                    })}
                                </tr>
                            ))}

                            {/* Quién está de vacaciones o incapacitado cada día: en modo variable el
                                ausente no ocupa ningún puesto, así que no aparecería en la grilla. */}
                            {days.some((day) => absencesOn(day.format('YYYY-MM-DD')).length > 0) && (
                                <tr className="bg-gray-50/60">
                                    <td className="sticky left-0 z-10 border-r border-b border-gray-100 bg-gray-50 px-5 py-4">
                                        <div className="text-sm font-semibold text-gray-700">Ausencias</div>
                                        <div className="text-[11px] text-gray-400">Incapacidades, licencias y otros</div>
                                    </td>
                                    {days.map((day) => {
                                        const dayISO = day.format('YYYY-MM-DD');
                                        return (
                                            <td key={dayISO} className="space-y-1.5 border-b border-gray-100 px-3 py-3 align-top">
                                                {absencesOn(dayISO).map((a) => (
                                                    <div key={a.employee_uid} className="flex items-center gap-1.5">
                                                        <span className="min-w-0 truncate text-xs font-semibold text-gray-700">{a.employee_name ?? a.employee_uid}</span>
                                                        <AbsenceBadge type={a.type} short />
                                                    </div>
                                                ))}
                                            </td>
                                        );
                                    })}
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            ) : employees.length === 0 ? (
                !loading && (
                    <p className="mx-5 mb-5 rounded-xl border border-dashed border-gray-300 bg-gray-50 p-8 text-center text-sm text-gray-400">
                        No hay empleados programados en este mes.
                    </p>
                )
            ) : (
                // Sin puestos configurados (modo fijo): tabla invertida — una columna por
                // empleado, una fila por día de la semana visible, con una X marcando el día
                // en que ese empleado tiene turno programado. Navegable semana a semana dentro
                // del mes elegido arriba (mes/año), en vez del calendario en grilla que había
                // antes (días como celdas, empleados listados dentro de cada una).
                <div className="mx-5 mb-5">
                    <div className="mb-3 flex items-center justify-between">
                        <button
                            type="button"
                            onClick={() => setWeekIndex((i) => Math.max(i - 1, 0))}
                            disabled={weekIndex === 0}
                            className="flex h-7 w-7 items-center justify-center rounded border border-gray-300 text-gray-600 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                            <ChevronLeft size={14} />
                        </button>
                        <p className="text-sm font-semibold text-gray-700">
                            Semana {weekIndex + 1} de {monthWeeks.length}
                            {monthWeeks[weekIndex] && (
                                <span className="ml-2 font-normal text-gray-400">
                                    (
                                    {monthWeeks[weekIndex]
                                        .find((d) => d)
                                        ?.format('D MMM')}{' '}
                                    –{' '}
                                    {[...monthWeeks[weekIndex]]
                                        .reverse()
                                        .find((d) => d)
                                        ?.format('D MMM')}
                                    )
                                </span>
                            )}
                        </p>
                        <button
                            type="button"
                            onClick={() => setWeekIndex((i) => Math.min(i + 1, monthWeeks.length - 1))}
                            disabled={weekIndex >= monthWeeks.length - 1}
                            className="flex h-7 w-7 items-center justify-center rounded border border-gray-300 text-gray-600 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                            <ChevronRight size={14} />
                        </button>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-gray-200">
                        <table className="w-full min-w-[600px] border-collapse text-sm">
                            <thead>
                                <tr>
                                    <th className="border-b border-gray-100 bg-gray-50 px-3 py-3 text-left text-[10px] font-bold text-gray-500 uppercase">
                                        Empleado
                                    </th>
                                    {(monthWeeks[weekIndex] ?? []).map((day, dayIndex) => {
                                        if (!day) return <th key={`blank-${dayIndex}`} className="border-b border-l border-gray-100 bg-gray-50" />;
                                        const dayISO = day.format('YYYY-MM-DD');
                                        const weekend = dayIndex >= 5;
                                        const closed = isClosedDay(dayISO);
                                        const cutoffExit = !isVariableArea && closed ? closedDayExitTimes[isoWeekday(dayISO)] : null;
                                        return (
                                            <th
                                                key={dayISO}
                                                className={`border-b border-l border-gray-100 px-2 py-3 text-center text-[10px] font-bold whitespace-nowrap text-gray-500 uppercase ${weekend ? 'bg-gray-100' : 'bg-gray-50'} ${closed && isVariableArea ? 'bg-slate-100' : ''}`}
                                            >
                                                {['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'][dayIndex]}
                                                <span className="mt-0.5 block font-mono text-[9px] font-normal text-gray-400 normal-case">
                                                    {day.format('D MMM')}
                                                </span>
                                                {closed && (
                                                    <span className={`mt-0.5 block text-[8px] font-semibold normal-case ${isVariableArea ? 'text-slate-400' : 'text-amber-600'}`}>
                                                        {isVariableArea ? 'Descanso' : `hasta ${cutoffExit}`}
                                                    </span>
                                                )}
                                                <DayTypeBadge type={operatingDays[dayISO]} className="mt-1 normal-case" />
                                                {operatingDays[dayISO]?.min_staff && (
                                                    <div className="mt-1 flex justify-center">
                                                        <StaffingCount type={operatingDays[dayISO]} scheduled={scheduledCountForDay(dayISO)} size="xs" />
                                                    </div>
                                                )}
                                            </th>
                                        );
                                    })}
                                </tr>
                            </thead>
                            <tbody>
                                {employees.map((employee) => (
                                    <tr key={employee.uid}>
                                        <td className="border-b border-gray-100 px-3 py-2.5 text-xs font-semibold whitespace-nowrap text-gray-700">
                                            <button
                                                type="button"
                                                onClick={() => setProfileUid(employee.uid)}
                                                className="block max-w-[160px] truncate text-left hover:text-[#a81c24] hover:underline"
                                                title={employee.name}
                                            >
                                                {employee.name}
                                            </button>
                                        </td>
                                        {(monthWeeks[weekIndex] ?? []).map((day, dayIndex) => {
                                            if (!day) return <td key={`blank-${dayIndex}`} className="border-b border-l border-gray-100" />;
                                            const dayISO = day.format('YYYY-MM-DD');
                                            const weekend = dayIndex >= 5;
                                            const closed = isClosedDay(dayISO);
                                            const programation = getProgramationForDay(employee, dayISO);
                                            const replacement = programation ? isAbsenceReplacement(programation) : false;
                                            const draft = programation ? isDraft(programation) : false;
                                            // Hora de salida recortada para áreas fijas en días de parque cerrado.
                                            const cutoffExit = !isVariableArea && closed ? closedDayExitTimes[isoWeekday(dayISO)] : null;

                                            return (
                                                <td
                                                    key={dayISO}
                                                    className={`border-b border-l border-gray-100 px-2 py-2.5 text-center ${weekend ? 'bg-gray-50' : ''} ${closed && isVariableArea ? 'bg-slate-50' : ''}`}
                                                >
                                                    {closed && isVariableArea ? (
                                                        <span className="text-[11px] font-semibold text-slate-400 italic">Desc.</span>
                                                    ) : (
                                                        <>
                                                            {programation && (
                                                                <div className="flex flex-col items-center gap-0.5">
                                                                    <div className="flex items-center gap-0.5">
                                                                        <span
                                                                            className={`inline-flex items-center gap-1 font-bold ${
                                                                                draft ? 'text-gray-400 underline decoration-dashed' : replacement ? 'text-sky-600' : 'text-[#a81c24]'
                                                                            }`}
                                                                            title={draft ? 'Turno en borrador, todavía sin confirmar' : replacement ? 'Cubre a un empleado ausente (vacaciones/incapacidad)' : undefined}
                                                                        >
                                                                            {draft ? 'X?' : 'X'}
                                                                        </span>
                                                                        {canEdit && (
                                                                            <button
                                                                                type="button"
                                                                                title="Cambiar turno"
                                                                                onClick={(e) => {
                                                                                    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                                                                                    setEditPicker({ programationId: programation.id, dayISO, rect: { top: rect.top, bottom: rect.bottom, left: rect.left, width: rect.width } });
                                                                                }}
                                                                                className="shrink-0 rounded p-0.5 text-gray-300 hover:bg-gray-100 hover:text-[#a81c24]"
                                                                            >
                                                                                <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                    {(() => {
                                                                        const cal = getCalendarForDay(programation, dayISO);
                                                                        const entrada = cal.hora_entrada?.slice(0, 5);
                                                                        const salida = cal.hora_salida?.slice(0, 5);
                                                                        return entrada && salida ? (
                                                                            <span className="text-[9px] text-gray-500 whitespace-nowrap">{entrada}–{salida}</span>
                                                                        ) : null;
                                                                    })()}
                                                                    {cutoffExit && (
                                                                        <span className="text-[9px] font-semibold text-amber-600" title={`Sale a las ${cutoffExit} (parque cerrado)`}>
                                                                            hasta {cutoffExit}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            )}
                                                            {!programation && absenceFor(employee.uid, dayISO) && (
                                                                <AbsenceBadge type={absenceFor(employee.uid, dayISO)!} short />
                                                            )}
                                                        </>
                                                    )}
                                                </td>
                                            );
                                        })}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {loading && <div className="mx-5 mb-4 text-sm text-gray-500">Cargando…</div>}

            <EmployeeProfileModal uid={profileUid} onClose={() => setProfileUid(null)} />

            {/* Toast de confirmación de guardado */}
            {successToast && createPortal(
                <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 flex items-center gap-2 rounded-lg bg-[#5e7a15] px-4 py-2.5 text-sm font-semibold text-white shadow-lg">
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                    {successToast}
                </div>,
                document.body,
            )}

            {/* Picker de edición de turno individual */}
            {editPicker && (
                <ShiftPickerPopover
                    rect={editPicker.rect}
                    calendars={areaCalendars}
                    shiftLabel={(c) => `${(c.hora_entrada ?? '').slice(0, 5)}–${(c.hora_salida ?? '').slice(0, 5)}`}
                    shiftBadgeLetter={(c) => c.shift_type ?? 'D'}
                    dayLabel={dayjs(editPicker.dayISO).format('dddd D [de] MMMM')}
                    onPick={(calId) => { if (!savingOverride) saveOverride(calId); }}
                    onClear={() => setEditPicker(null)}
                    onClose={() => setEditPicker(null)}
                />
            )}
        </div>
    );
}
