import ConfirmModal from '@/Components/confirmModal';
import MainLayout from '@/Layouts/MainLayout';
import { router, usePage } from '@inertiajs/react';
import axios from 'axios';
import { Briefcase, Check, ChevronLeft, ChevronRight, Edit3, FileSpreadsheet, Plus, Search, Trash2, Upload, X } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AlreadyScheduledPanel, { type SavedAssignment } from './Programations/AlreadyScheduledPanel';
import AreaScheduleGrid from './Programations/AreaScheduleGrid';
import { AbsenceBadge, useAreaAbsences } from './Programations/useAreaAbsences';
import DayAssignmentCalendar from './Programations/DayAssignmentCalendar';
import {
    batchCoversDay,
    contractTextColor,
    durationOptions,
    formatDay,
    formatHours,
    formatRangeLabel,
    getCalendarForDay,
    getProgramationForDay,
    getWorkPositionIdForDay,
    initials,
    mondayOf,
    normalizeDuration,
    isoWeekday,
    monthCalendar,
    monthKey,
    newBatchId,
    shiftColor,
    toDate,
    toIsoDate,
    weeksOfMonth,
    isParkClosed,
    DEFAULT_CLOSED_DAY_EXIT_TIMES,
} from './Programations/programaciones.helpers';
import ShiftPickerPopover from './Programations/ShiftPickerPopover';
import StaffingIssuesPanel, { type StaffingIssue } from './Programations/StaffingIssuesPanel';
import WorkPositionsManager from './Programations/WorkPositionsManager';
import { DayTypeBadge, DayTypeCorner, StaffingCount, useOperatingDays } from './Programations/useOperatingDays';
import type {
    AnchorRect,
    Calendar,
    DraftBatch,
    DraftState,
    Employee,
    EmployeeSchedule,
    WorkPosition,
} from './Programations/programaciones.types';

// Turnos de la plantilla Excel de áreas fijas — deben coincidir con AreaScheduleTemplateExport::SHIFT_NAMES.
const TEMPLATE_SHIFTS = [
    { key: 'APERTURA', label: 'Apertura' },
    { key: 'NORMAL', label: 'Normal' },
    { key: 'CIERRE', label: 'Cierre' },
] as const;
type TemplateShift = (typeof TEMPLATE_SHIFTS)[number]['key'];

export default function Programaciones() {
    const { auth, allAreas } = usePage().props as any;
    const isAdmin: boolean = auth?.user?.roles?.includes('admin') ?? false;
    const isCoordinator: boolean = auth?.user?.roles?.includes('coordinator') ?? false;

    // Áreas asignadas al coordinador desde coordinator_areas (puede ser más de una).
    const coordinatorAreas: { id: number; nombre: string; scheduling_mode: string }[] =
        auth?.user?.coordinator_areas ?? [];
    const isMultiAreaCoordinator = isCoordinator && coordinatorAreas.length > 1;

    // Área activa: para coordinadores con varias áreas se elige con un selector;
    // para el resto sigue siendo el área única del employee.
    const [selectedCoordinatorAreaId, setSelectedCoordinatorAreaId] = useState<number | null>(
        coordinatorAreas.length > 0 ? coordinatorAreas[0].id : null,
    );

    const activeCoordinatorArea = isMultiAreaCoordinator
        ? coordinatorAreas.find((a) => a.id === selectedCoordinatorAreaId) ?? coordinatorAreas[0]
        : null;

    const areaId: number | null = isMultiAreaCoordinator
        ? (activeCoordinatorArea?.id ?? null)
        : isCoordinator && coordinatorAreas.length === 1
            ? coordinatorAreas[0].id
            : (auth?.user?.area_id ?? null);
    const areaName: string = isMultiAreaCoordinator
        ? (activeCoordinatorArea?.nombre ?? 'Sin área asignada')
        : isCoordinator && coordinatorAreas.length === 1
            ? (coordinatorAreas[0].nombre ?? 'Sin área asignada')
            : (auth?.user?.area_name ?? 'Sin área asignada');
    const schedulingMode: 'fijo' | 'variable' = isMultiAreaCoordinator
        ? (activeCoordinatorArea?.scheduling_mode === 'variable' ? 'variable' : 'fijo')
        : isCoordinator && coordinatorAreas.length === 1
            ? (coordinatorAreas[0].scheduling_mode === 'variable' ? 'variable' : 'fijo')
            : (auth?.user?.area_scheduling_mode === 'variable' ? 'variable' : 'fijo');

    // aux_th tiene "programaciones.ver" pero no "programaciones.crear": ve
    // únicamente la consulta de solo lectura por área, nunca el asistente de creación.
    const canCreate: boolean = !isAdmin && (auth?.user?.permissions?.includes('programaciones.crear') ?? false);
    // Coordinador / aux_admin_th: crear, editar, activar-desactivar y eliminar puestos de su área.
    const canManagePositions: boolean = auth?.user?.permissions?.includes('work_positions.gestionar') ?? false;

    // Estado del flujo de plantilla Excel (descargar en blanco / subir diligenciada) — ver
    // ProgramationsController::downloadTemplate/uploadTemplate.
    const [templateFile, setTemplateFile] = useState<File | null>(null);
    // Áreas variables: la plantilla solo asigna empleados a puestos; el horario de todos los turnos se elige aquí.
    const [templateCalendarId, setTemplateCalendarId] = useState<number | null>(null);
    // Áreas fijas: la plantilla marca cada día como Apertura, Normal o Cierre; aquí se elige el horario de cada uno
    // (solo hace falta el de los turnos que se usen en el archivo; la importación avisa si falta alguno).
    const [templateShiftCalendars, setTemplateShiftCalendars] = useState<Record<TemplateShift, number | null>>({
        APERTURA: null,
        NORMAL: null,
        CIERRE: null,
    });
    const [uploadingTemplate, setUploadingTemplate] = useState(false);
    // "Exportar todas las áreas": '' = mes actual completo, o el lunes ('YYYY-MM-DD') de una de sus semanas.
    const [exportAllWeekStart, setExportAllWeekStart] = useState('');
    const currentMonthWeeks = useMemo(() => weeksOfMonth(new Date().getFullYear(), new Date().getMonth() + 1), []);
    const [templateResult, setTemplateResult] = useState<{ type: 'success' | 'error'; message: string; errors?: string[] } | null>(null);
    const [confirmingDraft , setConfirmingDraft] = useState(false);

    // Solo llega para aux_admin_th: le permite consultar (solo lectura) lo que subió
    // el coordinador de CUALQUIER área, sin depender de tener un área propia asignada.
    const [otherAreaId, setOtherAreaId] = useState('');

    // La clave incluye el id del usuario (no solo el área): si más adelante
    // se asigna a otro coordinador a la misma área, no debe heredar el
    // borrador sin guardar del anterior en un computador compartido.
    const draftKey = areaId && auth?.user?.id ? `programaciones-draft-${auth.user.id}-${areaId}` : null;
    const draftMaxAgeMs = 24 * 60 * 60 * 1000; // 24 horas
    const initialDraft: Partial<DraftState> = (() => {
        if (!draftKey) return {};
        try {
            const raw = window.localStorage.getItem(draftKey);
            if (!raw) return {};
            const parsed = JSON.parse(raw);
            if (typeof parsed.savedAt === 'number' && Date.now() - parsed.savedAt > draftMaxAgeMs) {
                window.localStorage.removeItem(draftKey);
                return {};
            }
            // Descarta batches degenerados (sin empleados, o en modo fijo sin
            // ningún día marcado) que hayan quedado guardados de una sesión vieja.
            if (Array.isArray(parsed.batches)) {
                parsed.batches = parsed.batches
                    .filter((b: DraftBatch) => b.employeeUids?.length > 0 && (!b.workDays || b.workDays.length > 0))
                    // Borradores guardados antes de que existiera el puesto de trabajo no traen workPositionId.
                    .map((b: DraftBatch) => ({ ...b, workPositionId: b.workPositionId ?? null }));
            }
            return parsed;
        } catch {
            return {};
        }
    })();

    const [calendars, setCalendars] = useState<Calendar[]>([]);
    const [employeesList, setEmployeesList] = useState<Employee[]>([]);
    const [workPositionsList, setWorkPositionsList] = useState<WorkPosition[]>([]);
    // Áreas con puestos activos usan plantilla variable (horario único); áreas fijas puras usan turnos.
    const templateUsesPositions = workPositionsList.length > 0;
    const templateShiftsChosen = templateUsesPositions
        ? templateCalendarId !== null
        : Object.values(templateShiftCalendars).some((id) => id !== null);
    const [scheduleByEmployee, setScheduleByEmployee] = useState<Record<string, EmployeeSchedule>>({});
    const [selectedWeekdays, setSelectedWeekdays] = useState<number[]>(initialDraft.selectedWeekdays ?? [1, 2, 3, 4, 5, 6, 7]);
    const [batches, setBatches] = useState<DraftBatch[]>(initialDraft.batches ?? []);
    const [selectedAttraction, setSelectedAttraction] = useState<string | null>(initialDraft.selectedAttraction ?? null);
    const [selectedWorkPositionId, setSelectedWorkPositionId] = useState<number | null>(initialDraft.selectedWorkPositionId ?? null);
    const [creatingPosition, setCreatingPosition] = useState(false);
    const [newPositionNames, setNewPositionNames] = useState<string[]>(['']);
    const [editingPosition, setEditingPosition] = useState<number | null>(null);
    const [deletingPosition, setDeletingPosition] = useState<number | null>(null);
    const [managingPositions, setManagingPositions] = useState(false);
    const [filter, setFilter] = useState('all');
    const [contractFilter, setContractFilter] = useState<'all' | 'fijo' | 'temporal'>('all');
    // Puesto elegido por empleado en el modo sin puestos (tabla fija).
    const [employeePositionId, setEmployeePositionId] = useState<Record<string, number | null>>({});
    // Empleados añadidos a un puesto manualmente pero sin turno asignado aún (uid -> Set<positionId>).
    const [addedToPosition, setAddedToPosition] = useState<Record<string, Set<number>>>({});
    const [openDayPicker, setOpenDayPicker] = useState<{ uid: string; dayISO: string; rect: AnchorRect; positionId: number | null } | null>(null);
    const [search, setSearch] = useState('');
    const [editing, setEditing] = useState<number | null>(null);
    const [creatingCalendar, setCreatingCalendar] = useState(false);
    const [deletingCalendar, setDeletingCalendar] = useState<number | null>(null);
    const [discardingDraft, setDiscardingDraft] = useState(false);
    const [toast, setToast] = useState('');
    // El período siempre arranca un lunes y dura semanas completas (ver durationOptions).
    const [duration, setDuration] = useState(normalizeDuration(initialDraft.duration ?? 7));
    const [startDate, setStartDate] = useState(mondayOf(initialDraft.startDate ?? toIsoDate(new Date())));
    // Semana elegida como "Semana N de <mes>": el mes es el de su jueves, así "28 sep – 4 oct"
    // cuenta como semana 1 de octubre (mismo criterio que weeksOfMonth()).
    const startWeek = useMemo(() => {
        const thursday = toDate(startDate);
        thursday.setDate(thursday.getDate() + 3);
        const weeks = weeksOfMonth(thursday.getFullYear(), thursday.getMonth() + 1);
        return {
            number: Math.max(weeks.findIndex((week) => week.start === startDate), 0) + 1,
            monthName: thursday.toLocaleDateString('es-CO', { month: 'long' }),
        };
    }, [startDate]);
    const shiftStartWeek = (delta: number) => {
        const monday = toDate(startDate);
        monday.setDate(monday.getDate() + delta * 7);
        setStartDate(toIsoDate(monday));
    };
    // Semana visible (de a 7 días) de la tabla de asignación en modo fijo.
    const [weekIndex, setWeekIndex] = useState(0);
    const [savingProgress, setSavingProgress] = useState<{ done: number; total: number } | null>(null);
    // Reglas de contrato (fijos/temporales) que no cumple lo que se intentó subir, sea el borrador
    // (uploadDraft) o la plantilla (uploadTemplate); mientras haya, no se guarda nada.
    const [staffingIssues, setStaffingIssues] = useState<StaffingIssue[]>([]);
    const staffingIssuesRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (staffingIssues.length > 0) staffingIssuesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, [staffingIssues]);

    // Persiste el borrador (días elegidos + asignaciones pendientes) en este navegador,
    // para que recargar la página o cerrar la pestaña por accidente no lo pierda.
    useEffect(() => {
        if (!draftKey) return;
        try {
            const draft: DraftState = {
                startDate,
                duration,
                selectedWeekdays,
                batches,
                selectedAttraction,
                selectedWorkPositionId,
                savedAt: Date.now(),
            };
            window.localStorage.setItem(draftKey, JSON.stringify(draft));
        } catch {
            // localStorage lleno o bloqueado: el borrador no persiste esta vez, pero la página sigue funcionando.
        }
    }, [
        draftKey,
        startDate,
        duration,
        selectedWeekdays,
        batches,
        selectedAttraction,
        selectedWorkPositionId,
    ]);

    // Orden por hora de entrada: en modo fijo el turno más temprano es "Apertura" y el más
    // tardío "Cierre" (así lo pidió el coordinador); en modo variable se numeran como
    // "Calendario A", "B", "C"... en ese mismo orden. shift_type (D/N) no cambia: sigue
    // alimentando lo que ya dependa de él (nómina/recargos); esto es solo la etiqueta visible.
    const sortedCalendars = useMemo(
        () => [...calendars].sort((a, b) => (a.hora_entrada ?? '').localeCompare(b.hora_entrada ?? '')),
        [calendars],
    );
    // "Apertura"/"Cierre" solo tiene sentido con exactamente 2 turnos (el caso normal en modo
    // fijo). Si alguna vez se crea un tercero, colapsaría con "Cierre" — mejor pasar a letras
    // (A, B, C...) igual que modo variable en vez de mostrar dos turnos distintos como "Cierre".
    const shiftLabel = (calendar: Calendar) => {
        const index = sortedCalendars.findIndex((c) => c.id === calendar.id);
        if (index === -1) return calendar.shift_type === 'D' ? 'Turno Diurno' : 'Turno Nocturno';
        if (schedulingMode === 'fijo' && sortedCalendars.length <= 2) return index === 0 ? 'Apertura' : 'Cierre';
        return `Calendario ${String.fromCharCode(65 + index)}`;
    };
    const shiftBadgeLetter = (calendar: Calendar) => {
        const index = sortedCalendars.findIndex((c) => c.id === calendar.id);
        if (index === -1) return calendar.shift_type;
        if (schedulingMode === 'fijo' && sortedCalendars.length <= 2) return index === 0 ? 'A' : 'C';
        return String.fromCharCode(65 + index);
    };

    // Atracciones disponibles en el área (valores distintos de work_positions.attraction).
    const attractions = useMemo(
        () => [...new Set(workPositionsList.map((wp) => wp.attraction).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
        [workPositionsList],
    );
    const positionPendingDeletion = workPositionsList.find((wp) => wp.id === deletingPosition) ?? null;

    // Deja siempre una pestaña de atracción activa, como una navegación real (no un <select> vacío).
    useEffect(() => {
        if (attractions.length > 0 && (!selectedAttraction || !attractions.includes(selectedAttraction))) {
            setSelectedAttraction(attractions[0]);
            setSelectedWorkPositionId(null);
        }
    }, [attractions, selectedAttraction]);

    const rangeDates = useMemo(
        () =>
            Array.from({ length: duration }, (_, index) => {
                const date = toDate(startDate);
                date.setDate(date.getDate() + index);
                return date;
            }),
        [duration, startDate],
    );

    // La tabla de asignación (modo fijo) navega, de a 7 días, el mismo período elegido en el Paso 1
    // (Desde + Duración) — con "1 semana" es la única página; con "15 días"/"1 mes"/"2 meses"
    // se recorre en bloques de 7 con las flechas < >.
    const visibleDates = useMemo(() => rangeDates.slice(weekIndex * 7, weekIndex * 7 + 7), [rangeDates, weekIndex]);
    const totalWeeks = Math.max(Math.ceil(duration / 7), 1);
    // Si cambia el período (Desde o Duración), vuelve a la primera página en vez de quedarse
    // en una página que puede ya no existir para el nuevo rango.
    useEffect(() => setWeekIndex(0), [startDate, duration]);
    const calendarMonths = useMemo(() => [...new Set(rangeDates.map(monthKey))], [rangeDates]);
    // Tipo de día (AA, A, B, C...) del calendario operativo en el período que se está programando,
    // con el personal mínimo que pide esta área cada día (para mostrar "programados / requeridos").
    const operatingDays = useOperatingDays(
        rangeDates.length ? toIsoDate(rangeDates[0]) : null,
        rangeDates.length ? toIsoDate(rangeDates[rangeDates.length - 1]) : null,
        areaId,
    );
    // Vacaciones e incapacidades activas del área (se muestran en vez de dejar el día en blanco).
    const { absenceFor } = useAreaAbsences(areaId);
    const calendarPendingDeletion = calendars.find((c) => c.id === deletingCalendar) ?? null;
    const pendingCount = batches.reduce((sum, b) => sum + b.employeeUids.length, 0);

    // Un solo temporizador compartido: si dos toasts se muestran a menos de 3s
    // de diferencia, el del primero ya no puede ocultar antes de tiempo al segundo.
    const toastTimeoutRef = useRef<number | null>(null);
    const notify = (message: string) => {
        if (toastTimeoutRef.current) window.clearTimeout(toastTimeoutRef.current);
        setToast(message);
        toastTimeoutRef.current = window.setTimeout(() => setToast(''), 3000);
    };

    // Alerta cuando se supera el personal mínimo de un puesto en algún día visible.
    const lastOverKeyRef = useRef<string>('');
    useEffect(() => {
        if (!workPositionsList.length || !Object.keys(operatingDays).length) return;
        const visibleISOs = visibleDates.filter((d) => selectedWeekdays.includes(isoWeekday(d))).map(toIsoDate);
        for (const wp of workPositionsList.filter((w) => w.active)) {
            for (const dayISO of visibleISOs) {
                const required = operatingDays[dayISO]?.min_staff_by_position?.[wp.id] ?? null;
                if (required === null) continue;
                const scheduled = assignableEmployees.filter((emp) =>
                    batches.some((b) => b.workPositionId === wp.id && b.employeeUids.includes(emp.uid) && batchCoversDay(b, dayISO))
                ).length;
                if (scheduled > required) {
                    const key = `${wp.id}:${dayISO}:${scheduled}`;
                    if (lastOverKeyRef.current !== key) {
                        lastOverKeyRef.current = key;
                        notify(`⚠️ ${wp.name}: ${scheduled} personas programadas el ${new Date(`${dayISO}T00:00:00`).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'short' })} — el mínimo es ${required}`);
                    }
                    return;
                }
            }
        }
        lastOverKeyRef.current = '';
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [batches, visibleDates, selectedWeekdays, operatingDays, workPositionsList]);

    useEffect(() => {
        if (!areaId) return;
        setAddedToPosition({});
        setEmployeePositionId({});
        setCalendars([]);
        setEmployeesList([]);
        setWorkPositionsList([]);
        axios
            .get(route('calendars.byArea', areaId))
            .then((res) => {
                const catalog: Calendar[] = res.data.filter((c: Calendar) => !c.is_custom);
                setCalendars(catalog);
            })
            .catch(() => notify('No se pudieron cargar los turnos del área.'));
        axios
            .get(route('programations.employees'), { params: { area_id: areaId } })
            .then((res) => {
                setEmployeesList(res.data);
            })
            .catch(() => notify('No se pudo cargar la lista de empleados.'));
        axios
            .get(route('workPositions.byArea', areaId))
            .then((res) => setWorkPositionsList(res.data))
            .catch(() => notify('No se pudieron cargar los puestos de trabajo del área.'));
    }, [areaId]);

    const fetchSchedule = useMemo(
        () => () => {
            if (!areaId) return;
            const months = new Map<string, { year: number; month: number }>();
            const addMonth = (date: Date) => {
                const key = monthKey(date);
                if (!months.has(key)) months.set(key, { year: date.getFullYear(), month: date.getMonth() + 1 });
            };
            // La grilla de asignación usa el período
            // (Desde + Duración del Paso 1), así que basta con cubrir esos meses.
            rangeDates.forEach(addMonth);
            addMonth(new Date());
            Promise.all(
                [...months.values()].map(({ year, month }) =>
                    axios.get(route('programations.dinamicDetails', areaId), { params: { year, month } }).then((res) => res.data.employees),

                ),
            ).then((results: EmployeeSchedule[][]) => {
                const merged: Record<string, EmployeeSchedule> = {};
                results.flat().forEach((employeeSchedule) => {
                    const existing = merged[employeeSchedule.uid];
                    merged[employeeSchedule.uid] = existing
                        ? { uid: employeeSchedule.uid, programations: [...existing.programations, ...employeeSchedule.programations] }
                        : employeeSchedule;
                });
                setScheduleByEmployee(merged);
            })
           .catch(() => notify('No se pudo cargar la programación del área.'));


        },
        [areaId, rangeDates],
    );

    useEffect(() => {
        fetchSchedule();
    }, [fetchSchedule]);

    const todayISO = toIsoDate(new Date());
    const currentCalendarFor = useCallback(
        (uid: string): Calendar | null => {
            const programation = getProgramationForDay(scheduleByEmployee[uid], todayISO);
            return programation ? getCalendarForDay(programation, todayISO) : null;
        },
        [scheduleByEmployee, todayISO],
    );

    // A qué puesto/turno queda un empleado un día concreto, con el borrador mandando sobre lo ya
    // guardado — se usa para contar cuántas personas van programadas cada día (calendario operativo).
    const resolvePreviewAssignment = useCallback(
        (dayISO: string, uid: string): { workPositionId: number | null; calendarId: number | null; isDraft: boolean } => {
            const batch = batches.find((b) => b.employeeUids.includes(uid) && batchCoversDay(b, dayISO));
            if (batch) return { workPositionId: batch.workPositionId, calendarId: batch.calendarId, isDraft: true };
            const programation = getProgramationForDay(scheduleByEmployee[uid], dayISO);
            if (programation) return { workPositionId: programation.work_position_id, calendarId: getCalendarForDay(programation, dayISO).id, isDraft: false };
            return { workPositionId: null, calendarId: null, isDraft: false };
        },
        [batches, scheduleByEmployee],
    );

    // Turnos ya guardados (sin contar el borrador) en cada día del período elegido: alimenta el
    // aviso de "estas fechas ya tienen programación".
    const savedByDay = useMemo(() => {
        const result: [string, SavedAssignment[]][] = [];
        rangeDates.forEach((date) => {
            const iso = toIsoDate(date);
            const rows: SavedAssignment[] = [];
            employeesList.forEach((employee) => {
                const programation = getProgramationForDay(scheduleByEmployee[employee.uid], iso);
                if (!programation) return;
                const positionId = getWorkPositionIdForDay(programation, iso);
                const position = positionId ? workPositionsList.find((p) => p.id === positionId) : null;
                rows.push({
                    uid: employee.uid,
                    name: employee.name,
                    position: position ? [position.attraction, position.name].filter(Boolean).join(' · ') : null,
                    calendar: getCalendarForDay(programation, iso),
                    isDraft: programation.status === 'Borrador',
                });
            });
            if (rows.length > 0) result.push([iso, rows.sort((a, b) => a.name.localeCompare(b.name))]);
        });
        return result;
    }, [rangeDates, employeesList, scheduleByEmployee, workPositionsList]);

    const previewAssignmentsForDay = useCallback(
        (dayISO: string) =>
            employeesList
                .map((employee) => ({ employee, ...resolvePreviewAssignment(dayISO, employee.uid) }))
                .filter((row): row is { employee: Employee; workPositionId: number | null; calendarId: number; isDraft: boolean } => row.calendarId !== null),
        [employeesList, resolvePreviewAssignment],
    );

    // Turno pendiente (sin subir) para un empleado en una fecha ISO concreta — modo variable.
    // Solo mira los batches del puesto activo: cambiar de puesto no debe mostrar pintados de otro.
    const draftedCalendarForDate = useCallback(
        (uid: string, dayISO: string): Calendar | null => {
            const batch = batches.find(
                (b) => b.employeeUids.includes(uid) && b.workPositionId === selectedWorkPositionId && batchCoversDay(b, dayISO),
            );
            return batch ? (calendars.find((c) => c.id === batch.calendarId) ?? null) : null;
        },
        [batches, calendars, selectedWorkPositionId],
    );

    // Saca una fecha concreta del rango de un batch, partiéndolo en lo que quede antes y
    // después (puede devolver 0, 1 o 2 pedazos según dónde caiga la fecha dentro del rango).
    const splitOutDate = (batch: DraftBatch, dayISO: string): DraftBatch[] => {
        const pieces: DraftBatch[] = [];
        if (batch.startDate < dayISO) {
            const before = toDate(dayISO);
            before.setDate(before.getDate() - 1);
            pieces.push({ ...batch, id: newBatchId(), endDate: toIsoDate(before) });
        }
        if (batch.endDate > dayISO) {
            const after = toDate(dayISO);
            after.setDate(after.getDate() + 1);
            pieces.push({ ...batch, id: newBatchId(), startDate: toIsoDate(after) });
        }
        return pieces;
    };

    // Pone (o quita, si calendarId es null) el turno de UN empleado en UNA fecha concreta —
    // modo variable —, sin tocar sus otras fechas ni a los demás empleados de un batch compartido.
    const setEmployeeDate = (uid: string, dayISO: string, calendarId: number | null, positionId?: number | null) => {
        const wpId = positionId !== undefined ? positionId : selectedWorkPositionId;
        setBatches((current) => {
            const next: DraftBatch[] = [];
            for (const b of current) {
                if (!b.employeeUids.includes(uid) || b.workPositionId !== wpId || !batchCoversDay(b, dayISO)) {
                    next.push(b);
                    continue;
                }
                const others = b.employeeUids.filter((id) => id !== uid);
                if (others.length) next.push({ ...b, employeeUids: others });
                next.push(...splitOutDate(b, dayISO).map((piece) => ({ ...piece, employeeUids: [uid] })));
            }
            if (calendarId === null) return next;
            return [
                ...next,
                { id: newBatchId(), calendarId, workPositionId: wpId, employeeUids: [uid], startDate: dayISO, endDate: dayISO },
            ];
        });
    };

    // Atajo modo fijo: pone (o quita) el mismo turno en TODAS las fechas reales visibles para
    // un empleado de una sola vez. Acepta positionId opcional para usarse desde la tabla de puestos.
    const setEmployeeAllSelectedWeekdays = (uid: string, calendarId: number | null, positionId?: number | null) => {
        rangeDates
            .filter((date) => selectedWeekdays.includes(isoWeekday(date)))
            .forEach((date) => setEmployeeDate(uid, toIsoDate(date), calendarId, positionId));
    };

    // Un empleado "tiene" un turno si ya está guardado de verdad (hoy) O si lo tiene pendiente
    // en el borrador (en cualquier día) — así los filtros por calendario también encuentran lo
    // que acabas de armar y todavía no has subido.
    const hasDraft = useCallback((uid: string, calendarId?: number) => batches.some((b) => b.employeeUids.includes(uid) && (calendarId === undefined || b.calendarId === calendarId)), [batches]);

    // Modo fijo: se asigna directo sobre todos los empleados del área (no hay atracción/puesto).
    const assignableEmployees = employeesList;

    const employees = useMemo(
        () =>
            assignableEmployees.filter((e) => {
                const current = currentCalendarFor(e.uid);
                const matchesFilter = filter === 'all' || (filter === 'none' && !current && !hasDraft(e.uid));
                const matchesContract =
                    contractFilter === 'all' ||
                    (contractFilter === 'fijo' && e.contrato?.name.toLowerCase() === 'fijo') ||
                    (contractFilter === 'temporal' && e.contrato?.name.toLowerCase() !== 'fijo');
                return matchesFilter && matchesContract && e.name.toLowerCase().includes(search.toLowerCase());
            }),
        [assignableEmployees, filter, contractFilter, search, currentCalendarFor, hasDraft],
    );

    // Envía todo el borrador al servidor, un batch a la vez. Los que fallan se quedan en el
    // borrador (no se pierden), pero ya NO frenan a los siguientes: un batch roto (ej. quedó
    // huérfano porque su puesto se eliminó) antes solo bloqueaba toda la cola detrás de él.
    const uploadDraft = async () => {
        if (!areaId) return;
        setStaffingIssues([]);

        // Blindaje: nunca enviar un batch sin empleados o (en modo fijo) sin
        // ningún día de la semana marcado — eso sería una "programación
        // vacía" que no debería llegar a guardarse.
        const validBatches = batches.filter((b) => b.employeeUids.length > 0 && (!b.workDays || b.workDays.length > 0));

        if (validBatches.length === 0) {
            notify('No hay ninguna programación con empleados y turno asignado para subir.');
            if (validBatches.length !== batches.length) setBatches([]);
            return;
        }

        if (validBatches.length !== batches.length) {
            setBatches(validBatches);
        }

        // Antes de subir nada: los fijos deben cumplir su mínimo semanal de horas y los
        // temporales solo cubrir días en que falta un fijo (ProgramationsController::validateDraft).
        // Si algo no cumple, no se sube ningún bloque y el borrador queda intacto para corregirlo.
        try {
            const res = await axios.post(route('programations.validateDraft'), {
                area_id: areaId,
                batches: validBatches.map((b) => ({
                    calendar_id: b.calendarId,
                    start_date: b.startDate,
                    end_date: b.endDate,
                    employees: b.employeeUids,
                    work_days: b.workDays ?? null,
                })),
            });
            if (res.data.issues?.length) {
                setStaffingIssues(res.data.issues);
                return;
            }
        } catch {
            notify('No se pudo validar la programación. Intenta de nuevo.');
            return;
        }

        setSavingProgress({ done: 0, total: validBatches.length });
        let failedCount = 0;
        const sendNext = (index: number) => {
            if (index >= validBatches.length) {
                setSavingProgress(null);
                const succeeded = validBatches.length - failedCount;
                notify(
                    failedCount > 0
                        ? `Se subieron ${succeeded} de ${validBatches.length} bloques. ${failedCount} qued${failedCount === 1 ? 'ó' : 'aron'} en el borrador por error.`
                        : 'Programación subida correctamente',
                );

                // La vista previa arranca mostrando la primera página (el inicio del período
                // del Paso 1): si lo que se subió empieza más adelante dentro de ese mismo
                // período, saltar ahí para que se vea de inmediato — si no, parece que "no se
                // guardó" cuando en realidad solo hay que navegar a esa semana.
                const earliestStart = validBatches.reduce((min, b) => (b.startDate < min ? b.startDate : min), validBatches[0].startDate);
                const daysFromRangeStart = Math.round((toDate(earliestStart).getTime() - toDate(startDate).getTime()) / 86400000);
                if (daysFromRangeStart >= 0) {
                    setWeekIndex(Math.min(Math.floor(daysFromRangeStart / 7), totalWeeks - 1));
                }

                fetchSchedule();
                return;
            }
            const batch = validBatches[index];
            router.post(
                route('programationsStore'),
                {
                    area_id: areaId,
                    calendar_id: batch.calendarId,
                    work_position_id: batch.workPositionId ?? null,
                    start_date: batch.startDate,
                    end_date: batch.endDate,
                    employees: batch.employeeUids,
                    work_days: batch.workDays ?? null,
                },
                {
                    preserveState: true,
                    preserveScroll: true,
                    onSuccess: (page) => {
                        setBatches((current) => current.filter((b) => b.id !== batch.id));
                        setSavingProgress({ done: index + 1, total: validBatches.length });
                        const warning = (page.props as any)?.flash?.warning;
                        if (warning) notify(warning);
                        sendNext(index + 1);
                    },
                    onError: () => {
                        failedCount++;
                        setSavingProgress({ done: index + 1, total: validBatches.length });
                        sendNext(index + 1);
                    },
                },
            );
        };
        sendNext(0);
    };

    const discardDraft = () => {
        setBatches([]);
        setDiscardingDraft(false);
        notify('Borrador descartado');
    };

    const save = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!editing) return;
        const form = new FormData(event.currentTarget);
        const current = calendars.find((c) => c.id === editing);
        if (!current) return;
        try {
            const res = await axios.put(route('calendars.update', editing), {
                hora_entrada: String(form.get('start')),
                hora_salida: String(form.get('end')),
                shift_type: current.shift_type,
            });
            setCalendars((cs) => cs.map((c) => (c.id === editing ? res.data : c)));
            notify('Horario del turno actualizado');
        } catch (err: any) {
            notify(err?.response?.data?.message ?? 'No se pudo actualizar el turno');
        }
        setEditing(null);
    };

    const createCalendar = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!areaId) return;
        const form = new FormData(event.currentTarget);
        try {
            const res = await axios.post(route('calendars.store'), {
                area_id: areaId,
                hora_entrada: String(form.get('start')),
                hora_salida: String(form.get('end')),
                shift_type: String(form.get('shift_type')),
            });
            setCalendars((cs) => [...cs, res.data]);
            notify('Turno creado correctamente');
            setCreatingCalendar(false);
        } catch (err: any) {
            notify(err?.response?.data?.message ?? 'No se pudo crear el turno');
        }
    };

    const deleteCalendar = async () => {
        if (!deletingCalendar) return;
        try {
            await axios.delete(route('calendars.destroy', deletingCalendar));
            setCalendars((cs) => cs.filter((c) => c.id !== deletingCalendar));
            notify('Turno eliminado correctamente');
        } catch (err: any) {
            notify(err?.response?.data?.message ?? 'No se pudo eliminar el turno');
        }
        setDeletingCalendar(null);
    };

    const uploadTemplate = async (file : File) => {
        console.log('uploadTemplate llamado, areaId =', areaId, 'file =', file.name);
        if (!areaId) return;
        if (!templateShiftsChosen) {
            setTemplateResult({
                type: 'error',
                message: templateUsesPositions
                    ? 'Elige el horario de la plantilla antes de subir el archivo.'
                    : 'Elige el horario de al menos un turno (Apertura, Normal o Cierre) antes de subir el archivo.',
            });
            setTemplateFile(null);
            return;
        }

        setUploadingTemplate(true);
        setTemplateResult(null);
        setStaffingIssues([]);

        const formData = new FormData();
        formData.append('file', file);
        formData.append('year', String(new Date().getFullYear()));
        formData.append('month', String(new Date().getMonth() + 1));
        if (templateUsesPositions && templateCalendarId) {
            formData.append('calendar_id', String(templateCalendarId));
        }
        if (!templateUsesPositions) {
            TEMPLATE_SHIFTS.forEach(({ key }) => {
                const calendarId = templateShiftCalendars[key];
                if (calendarId !== null) formData.append(`shift_calendars[${key}]`, String(calendarId));
            });
        }

        try {
            const res = await axios.post(route('programations.uploadTemplate', areaId), formData);
            setTemplateResult({ type: 'success', message: res.data.message });
            setTemplateFile(null);
            fetchSchedule();
        } catch (err: unknown) {
            const axiosErr = err as {
                response?: { status?: number; data?: { message?: string; errors?: string[]; issues?: StaffingIssue[] } };
            };
            if (axiosErr.response?.status === 422 && axiosErr.response.data?.issues?.length) {
                // Problemas de contrato: se muestran agrupados en el panel de abajo, a todo el ancho.
                setStaffingIssues(axiosErr.response.data.issues);
            } else if (axiosErr.response?.status === 422 && axiosErr.response.data?.errors) {
                setTemplateResult({
                    type: 'error',
                    message: axiosErr.response.data.message ?? 'El archivo tiene errores.',
                    errors: axiosErr.response.data.errors,
                });
            } else {
                setTemplateResult({ type: 'error', message: axiosErr.response?.data?.message ?? 'No se pudo subir el archivo' });
            }
        }

        setUploadingTemplate(false);
    };
    const confirmTemplateDraft = async ()=>{
        if (!areaId) return;
        setConfirmingDraft(true);
    try{
        const res = await axios.post(route('programations.confirmTemplateDraft', areaId));
        setTemplateResult(null);
        notify(res.data.message);
        fetchSchedule();

    }catch (err: unknown){
        const axiosErr = err as {response?: {data?: {message ?: string}}};
        notify(axiosErr.response?.data?.message ?? 'No se pudo confirmar la programacion');
    }
    setConfirmingDraft(false);

    };

    const discardTemplateDraft = async() =>{
        if(!areaId) return;
        setConfirmingDraft(true);
        try{
            const res = await axios.post(route('programations.discardTemplateDraft', areaId));
            setTemplateResult(null);
            notify(res.data.message);
            fetchSchedule();
        }catch (err: unknown){
            const axiosErr = err as {response ?: {data?:{ message?: string }}};
            notify(axiosErr.response?.data?.message ?? ' No se puede descartar la programacion');
        }
        setConfirmingDraft(false);
    }

    const createPosition = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!areaId) return;
        const form = new FormData(event.currentTarget);
        const attraction = String(form.get('attraction')).trim();
        // Nombres únicos y no vacíos: permite crear varios puestos de una atracción de una sola vez.
        const names = [...new Set(newPositionNames.map((n) => n.trim()).filter(Boolean))];
        if (!names.length) return;

        let created = 0;
        let lastCreated: WorkPosition | null = null;
        try {
            for (const name of names) {
                const res = await axios.post(route('workPositions.store'), {
                    area_id: areaId,
                    attraction,
                    name,
                    active: true,
                });
                setWorkPositionsList((ps) => [...ps, res.data]);
                lastCreated = res.data;
                created++;
            }
            setSelectedAttraction(attraction);
            if (lastCreated) setSelectedWorkPositionId(lastCreated.id);
            notify(created > 1 ? `${created} puestos creados correctamente` : 'Puesto creado correctamente');
            setCreatingPosition(false);
        } catch (err: any) {
            // Los ya creados en este lote quedan (setWorkPositionsList ya corrió para esos); solo
            // se avisa del que falló para que el usuario corrija ese nombre y reintente.
            notify(err?.response?.data?.message ?? 'No se pudo crear el puesto');
        }
    };

    const savePosition = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!editingPosition) return;
        const form = new FormData(event.currentTarget);
        try {
            const res = await axios.put(route('workPositions.update', editingPosition), {
                attraction: String(form.get('attraction')).trim(),
                name: String(form.get('name')).trim(),
                active: form.get('active') === 'on',
            });
            setWorkPositionsList((ps) => ps.map((p) => (p.id === editingPosition ? res.data : p)));
            notify('Puesto actualizado correctamente');
        } catch (err: any) {
            notify(err?.response?.data?.message ?? 'No se pudo actualizar el puesto');
        }
        setEditingPosition(null);
    };

    // Activar / desactivar un puesto desde "Puestos de trabajo" sin abrir el formulario de edición.
    const togglePositionActive = async (position: WorkPosition) => {
        try {
            const res = await axios.put(route('workPositions.update', position.id), {
                attraction: position.attraction,
                name: position.name,
                active: !position.active,
            });
            setWorkPositionsList((ps) => ps.map((p) => (p.id === position.id ? res.data : p)));
            notify(position.active ? 'Puesto desactivado' : 'Puesto activado');
        } catch (err: unknown) {
            const axiosErr = err as { response?: { data?: { message?: string } } };
            notify(axiosErr.response?.data?.message ?? 'No se pudo cambiar el estado del puesto');
        }
    };

    const openCreatePosition = () => {
        setNewPositionNames(['']);
        setCreatingPosition(true);
    };

    const deletePosition = async () => {
        if (!deletingPosition) return;
        try {
            await axios.delete(route('workPositions.destroy', deletingPosition));
            setWorkPositionsList((ps) => ps.filter((p) => p.id !== deletingPosition));
            if (selectedWorkPositionId === deletingPosition) setSelectedWorkPositionId(null);
            // El backend solo bloquea el borrado si hay Programations YA guardadas — no sabe
            // nada de este borrador local. Si había turnos pintados (sin subir) bajo este
            // puesto, hay que descartarlos aquí: si no, quedarían "huérfanos" (imposibles de
            // editar, porque su acordeón ya no existe) y trabarían la subida del resto para
            // siempre, porque el backend los rechazaría uno y otra vez (work_position_id ya
            // no existe).
            const orphanedBatches = batches.filter((b) => b.workPositionId === deletingPosition);
            const discardedEmployees = orphanedBatches.reduce((sum, b) => sum + b.employeeUids.length, 0);
            if (orphanedBatches.length > 0) {
                setBatches((current) => current.filter((b) => b.workPositionId !== deletingPosition));
            }
            notify(
                discardedEmployees > 0
                    ? `Puesto eliminado. Se descartaron ${discardedEmployees} asignación${discardedEmployees === 1 ? '' : 'es'} sin subir que tenía pendientes.`
                    : 'Puesto eliminado correctamente',
            );
        } catch (err: any) {
            notify(err?.response?.data?.message ?? 'No se pudo eliminar el puesto');
        }
        setDeletingPosition(null);
    };

    const otherAreasSection = allAreas ? (
        <section className="rounded-xl border border-[#a81c24]/30 bg-white p-4 shadow-sm">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                    <p className="text-xs font-bold tracking-widest text-gray-400 uppercase">Consulta por área</p>
                    <h2 className="text-lg font-semibold text-gray-900">Programación subida por los coordinadores</h2>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    <label className="text-xs font-semibold text-gray-500">
                        Área
                        <select
                            value={otherAreaId}
                            onChange={(event) => setOtherAreaId(event.target.value)}
                            className="ml-2 rounded-md border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-800 focus:border-[#a81c24] focus:ring-2 focus:ring-[#a81c24]/30 focus:outline-none"
                        >
                            <option value="">Selecciona un área</option>
                            {allAreas.map((area: { id: number; nombre: string }) => (
                                <option key={area.id} value={area.id}>
                                    {area.nombre}
                                </option>
                            ))}
                        </select>
                    </label>
                    <select
                        value={exportAllWeekStart}
                        onChange={(event) => setExportAllWeekStart(event.target.value)}
                        title="Periodo a exportar"
                        className="rounded-md border border-gray-300 px-2 py-1.5 text-xs"
                    >
                        <option value="">Mes completo</option>
                        {currentMonthWeeks.map((week) => (
                            <option key={week.start} value={week.start}>
                                {week.label}
                            </option>
                        ))}
                    </select>
                    <a
                        href={route('programations.exportAllAreas', {
                            year: new Date().getFullYear(),
                            month: new Date().getMonth() + 1,
                            ...(exportAllWeekStart ? { week_start: exportAllWeekStart } : {}),
                        })}
                        title="Descarga un Excel con todas las áreas, del mes actual o de la semana elegida"
                        className="flex items-center gap-1.5 rounded-md border border-[#95c020] px-3 py-1.5 text-xs font-semibold text-[#95c020] hover:bg-[#95c020] hover:text-white"
                    >
                        <FileSpreadsheet size={14} /> Exportar todas las áreas
                    </a>
                </div>
            </div>
            {otherAreaId ? (
                <AreaScheduleGrid areaId={Number(otherAreaId)} />
            ) : (
                <p className="px-1 text-sm text-gray-500">Elige un área para ver la programación que subió su coordinador.</p>
            )}
        </section>
    ) : null;

    // Rol de solo lectura (aux_th): nunca ve el asistente de creación, solo
    // la consulta por área — ni siquiera necesita tener un área propia.
    if (!canCreate) {
        return (
            <div className="mx-auto max-w-6xl space-y-8 px-6 py-10">
                <header>
                    <p className="mb-1 text-xs font-bold tracking-widest text-[#5e7a15] uppercase">Consulta</p>
                    <h1 className="text-2xl font-semibold text-[#a81c24]">Programaciones</h1>
                </header>
                {otherAreasSection ?? (
                    <p className="text-sm text-gray-500">No hay áreas disponibles para consultar.</p>
                )}
            </div>
        );
    }

    if (!areaId) {
        return (
            <div className="mx-auto max-w-6xl space-y-8 px-6 py-10">
                {otherAreasSection}
                <div className="mx-auto max-w-2xl px-6 py-16 text-center">
                    <p className="text-lg font-semibold text-gray-800">No tienes un área asignada</p>
                    <p className="mt-2 text-sm text-gray-500">Contacta a un administrador para que te asocie a un área y puedas programar turnos.</p>
                </div>
            </div>
        );
    }

    // Cuerpo de "Asigna el horario" del modo fijo (sin atracción/puesto de por medio). El modo
    // variable usa <DayAssignmentCalendar /> en su lugar (Paso 02 en ese modo, ver más abajo).
   const renderAssignmentBody = () => {
    // Cabecera de días compartida entre ambos modos de tabla
    const dayHeaders = (
        <>
            {totalWeeks > 1 && (
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md bg-gray-50 px-3 py-2.5">
                    <p className="m-0 text-xs text-gray-500">
                        Semana{' '}
                        <strong className="text-gray-800">
                            {weekIndex + 1} de {totalWeeks}
                        </strong>{' '}
                        ({formatRangeLabel(visibleDates)}).
                    </p>
                    <div className="flex items-center gap-1">
                        <button
                            onClick={() => setWeekIndex((p) => Math.max(p - 1, 0))}
                            disabled={weekIndex === 0}
                            className="flex h-7 w-7 items-center justify-center rounded border border-gray-300 text-gray-600 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                            <ChevronLeft size={14} />
                        </button>
                        <button
                            onClick={() => setWeekIndex((p) => Math.min(p + 1, totalWeeks - 1))}
                            disabled={weekIndex >= totalWeeks - 1}
                            className="flex h-7 w-7 items-center justify-center rounded border border-gray-300 text-gray-600 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                            <ChevronRight size={14} />
                        </button>
                    </div>
                </div>
            )}
        </>
    );

    const thDays = visibleDates
        .filter((date) => selectedWeekdays.includes(isoWeekday(date)))
        .map((date) => (
            <th
                key={toIsoDate(date)}
                className="border-b border-gray-100 bg-gray-50 px-1.5 py-3 text-center text-[10px] font-bold text-gray-500 uppercase"
            >
                {date.toLocaleDateString('es-CO', { weekday: 'short' }).replace('.', '')}
                <small className="mt-1 block font-mono text-[9px] font-normal normal-case text-gray-400">
                    {formatDay(date)}
                </small>
                {operatingDays[toIsoDate(date)] && (
                    <span className="mt-1 flex items-center justify-center gap-1 normal-case">
                        <DayTypeBadge type={operatingDays[toIsoDate(date)]} />
                        <StaffingCount
                            type={operatingDays[toIsoDate(date)]}
                            scheduled={previewAssignmentsForDay(toIsoDate(date)).length}
                            size="xs"
                        />
                    </span>
                )}
            </th>
        ));

    // Celdas de días para una fila de empleado
    const renderDayCells = (e: Employee, positionId: number | null) => visibleDates
        .filter((date) => selectedWeekdays.includes(isoWeekday(date)))
        .map((date) => {
            const dayISO = toIsoDate(date);
            const dayCalendar = batches.find(
                (b) => b.employeeUids.includes(e.uid) && b.workPositionId === positionId && batchCoversDay(b, dayISO),
            ) ? calendars.find((c) => c.id === batches.find(
                (b) => b.employeeUids.includes(e.uid) && b.workPositionId === positionId && batchCoversDay(b, dayISO),
            )!.calendarId) ?? null : null;
            const dayColor = dayCalendar ? shiftColor(dayCalendar.shift_type) : null;
            const isOpen = openDayPicker?.uid === e.uid && openDayPicker?.dayISO === dayISO;
            const absence = absenceFor(e.uid, dayISO);
            if (absence && !dayCalendar) {
                return (
                    <td key={dayISO} className="border-b border-gray-100 px-1.5 py-2 text-center">
                        <AbsenceBadge type={absence} short />
                    </td>
                );
            }
            return (
                <td key={dayISO} className="relative border-b border-gray-100 px-1.5 py-2 text-center">
                    <button
                        onClick={(ev) => {
                            if (isOpen) { setOpenDayPicker(null); return; }
                            const r = ev.currentTarget.getBoundingClientRect();
                            setOpenDayPicker({ uid: e.uid, dayISO, rect: { top: r.top, left: r.left, width: r.width, bottom: r.bottom }, positionId });
                        }}
                        title={dayCalendar ? `${formatDay(date)}: ${shiftLabel(dayCalendar)} (clic para cambiar)` : `${formatDay(date)}: Sin asignar`}
                        className={`mx-auto flex h-8 w-8 items-center justify-center rounded text-[11px] font-bold ${
                            dayCalendar && dayColor
                                ? `${dayColor.badge} text-white`
                                : 'border border-dashed border-gray-300 text-gray-400 hover:bg-gray-50'
                        }`}
                    >
                        {dayCalendar ? shiftBadgeLetter(dayCalendar) : '·'}
                    </button>
                    {isOpen && openDayPicker && (
                        <ShiftPickerPopover
                            rect={openDayPicker.rect}
                            calendars={calendars}
                            shiftLabel={shiftLabel}
                            shiftBadgeLetter={shiftBadgeLetter}
                            workPositionsList={workPositionsList}
                            currentPositionId={openDayPicker.positionId}
                            onPickPosition={(posId) => {
                                // Actualiza el puesto del empleado en el estado local y reabre
                                // con el nuevo positionId para que el siguiente clic lo use.
                                if (openDayPicker.positionId !== posId) {
                                    setEmployeePositionId((prev) => ({ ...prev, [e.uid]: posId }));
                                    setOpenDayPicker((prev) => prev ? { ...prev, positionId: posId } : null);
                                }
                            }}
                            onPick={(calId) => { setEmployeeDate(e.uid, dayISO, calId, openDayPicker.positionId); setOpenDayPicker(null); }}
                            onClear={() => { setEmployeeDate(e.uid, dayISO, null, openDayPicker.positionId); setOpenDayPicker(null); }}
                            onClose={() => setOpenDayPicker(null)}
                        />
                    )}
                </td>
            );
        });

    if (employeesList.length === 0) {
        return <p className="rounded-xl border border-dashed border-gray-300 bg-gray-50 p-6 text-center text-sm text-gray-500">No hay empleados activos en esta área.</p>;
    }
    if (selectedWeekdays.length === 0) {
        return <p className="rounded-xl border border-dashed border-gray-300 bg-gray-50 p-6 text-center text-sm text-gray-500">Elige los días en el Paso 1</p>;
    }

    // ── MODO CON PUESTOS: tabla agrupada por atracción → puesto ──────────────
    if (workPositionsList.length > 0) {
        const activeAttractions = [...new Set(workPositionsList.filter((wp) => wp.active).map((wp) => wp.attraction))].sort((a, b) => a.localeCompare(b));
        return (
            <>
                <div className="mb-5 flex flex-wrap items-center justify-end gap-3">
                    <div className="flex rounded-md border border-gray-300 overflow-hidden text-xs">
                        {(['all', 'fijo', 'temporal'] as const).map((val) => (
                            <button
                                key={val}
                                onClick={() => setContractFilter(val)}
                                className={`px-3 py-2 font-medium transition-colors ${contractFilter === val ? 'bg-[#a81c24] text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}
                            >
                                {val === 'all' ? 'Todos' : val.charAt(0).toUpperCase() + val.slice(1)}
                            </button>
                        ))}
                    </div>
                    <label className="flex items-center gap-2 rounded-md border border-gray-300 px-3 py-2 text-gray-500 focus-within:border-[#a81c24]">
                        <Search size={15} />
                        <input
                            placeholder="Buscar empleado..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            className="w-full max-w-[192px] border-0 bg-transparent text-xs text-gray-700 outline-none"
                        />
                    </label>
                </div>
                {dayHeaders}
                <div className="space-y-6">
                    {activeAttractions.map((attraction) => {
                        const positions = workPositionsList.filter((wp) => wp.attraction === attraction && wp.active);
                        return (
                            <div key={attraction}>
                                <p className="mb-2 text-[11px] font-bold tracking-widest text-gray-400 uppercase">{attraction}</p>
                                <div className="overflow-auto rounded-xl border border-gray-200 bg-white" onScroll={() => setOpenDayPicker(null)}>
                                    <table className="w-full min-w-[950px] border-collapse">
                                        <thead>
                                            <tr>
                                                <th className="border-b border-gray-100 bg-gray-50 px-3 py-3 text-left text-[10px] font-bold text-gray-500 uppercase w-[160px]">
                                                    Puesto
                                                </th>
                                                <th className="border-b border-gray-100 bg-gray-50 px-3 py-3 text-left text-[10px] font-bold text-gray-500 uppercase">
                                                    Empleado
                                                </th>
                                                <th className="border-b border-gray-100 bg-gray-50 px-3 py-3 text-left text-[10px] font-bold text-gray-500 uppercase">
                                                    Contrato
                                                </th>
                                                <th className="border-b border-gray-100 bg-gray-50 px-2 py-3 text-center text-[10px] font-bold text-gray-500 uppercase whitespace-nowrap">
                                                    Todos los días
                                                </th>
                                                {thDays}
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {positions.map((wp) => {
                                                // Empleados con borrador primero, luego los añadidos sin turno — ambos filtrados por búsqueda
                                                const isFijo = (e: Employee) => e.contrato?.name.toLowerCase() === 'fijo';
                                                const matchesContract = (e: Employee) =>
                                                    contractFilter === 'all' ||
                                                    (contractFilter === 'fijo' && isFijo(e)) ||
                                                    (contractFilter === 'temporal' && !isFijo(e));
                                                const matchesSearch = (e: Employee) =>
                                                    !search || e.name.toLowerCase().includes(search.toLowerCase());

                                                const withBatch = assignableEmployees.filter((e) =>
                                                    batches.some((b) => b.workPositionId === wp.id && b.employeeUids.includes(e.uid)) &&
                                                    matchesContract(e) && matchesSearch(e),
                                                );
                                                const withBatchUids = new Set(withBatch.map((e) => e.uid));
                                                const addedOnly = assignableEmployees.filter((e) =>
                                                    addedToPosition[e.uid]?.has(wp.id) &&
                                                    !withBatchUids.has(e.uid) &&
                                                    matchesContract(e) && matchesSearch(e),
                                                );
                                                // Fijos primero, temporales después
                                                const sortFijosFirst = (arr: Employee[]) => [
                                                    ...arr.filter(isFijo),
                                                    ...arr.filter((e) => !isFijo(e)),
                                                ];
                                                const assignedEmps = sortFijosFirst([...withBatch, ...addedOnly]);
                                                // Selector de disponibles: fijos primero, luego otros — sin importar filtro activo
                                                const assignedUids = new Set(assignedEmps.map((e) => e.uid));
                                                const baseAvailable = assignableEmployees.filter((e) => !assignedUids.has(e.uid));
                                                const matchingFijos = baseAvailable.filter((e) => isFijo(e) && e.cargo?.name.toLowerCase() === wp.name.toLowerCase());
                                                const matchingTemporales = baseAvailable.filter((e) => !isFijo(e) && e.cargo?.name.toLowerCase() === wp.name.toLowerCase());
                                                const otherFijos = baseAvailable.filter((e) => isFijo(e) && e.cargo?.name.toLowerCase() !== wp.name.toLowerCase());
                                                const otherTemporales = baseAvailable.filter((e) => !isFijo(e) && e.cargo?.name.toLowerCase() !== wp.name.toLowerCase());
                                                // Filas: una por empleado asignado + siempre una vacía al final para agregar más
                                                const rows: (Employee | null)[] = [...assignedEmps, null];
                                                const empRows = rows.map((e, rowIdx) => (
                                                    <tr key={e ? e.uid : `empty-${wp.id}`} className="group hover:bg-gray-50/60">
                                                        {/* Nombre del puesto solo en primera fila */}
                                                        {rowIdx === 0 && (() => {
                                                            // Mínimos distintos por tipo de día visible
                                                            const minsByDayType = new Map<number, { typeName: string; color: string; min: number }>();
                                                            visibleDates
                                                                .filter((d) => selectedWeekdays.includes(isoWeekday(d)))
                                                                .forEach((d) => {
                                                                    const op = operatingDays[toIsoDate(d)];
                                                                    if (!op) return;
                                                                    const m = op.min_staff_by_position?.[wp.id];
                                                                    if (m == null) return;
                                                                    if (!minsByDayType.has(op.id))
                                                                        minsByDayType.set(op.id, { typeName: op.name.replace(/^calendario\s+/i, ''), color: op.color, min: m });
                                                                });
                                                            return (
                                                                <td
                                                                    rowSpan={rows.length}
                                                                    className="border-b border-gray-100 px-3 py-2 align-middle text-sm"
                                                                >
                                                                    <span className="font-medium text-gray-800">{wp.name}</span>
                                                                    {minsByDayType.size > 0 && (
                                                                        <span className="ml-2 text-[10px] text-gray-400">
                                                                            {[...minsByDayType.values()].map(({ typeName, min }, i) => (
                                                                                <span key={typeName}>
                                                                                    {i > 0 && <span className="mx-1 text-gray-300">·</span>}
                                                                                    {typeName}:{min}
                                                                                </span>
                                                                            ))}
                                                                        </span>
                                                                    )}
                                                                </td>
                                                            );
                                                        })()}
                                                        {/* Empleado */}
                                                        <td className="border-b border-gray-100 px-3 py-2">
                                                            {e ? (
                                                                <div className="flex items-center gap-2">
                                                                    <span className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-gray-100 text-[11px] font-semibold text-gray-500">
                                                                        {initials(e.name)}
                                                                    </span>
                                                                    <span className="text-sm font-medium text-gray-900">{e.name}</span>
                                                                    {e.cargo?.name && <span className="text-xs text-gray-400">{e.cargo.name}</span>}
                                                                </div>
                                                            ) : (
                                                                <select
                                                                    defaultValue=""
                                                                    onChange={(ev) => {
                                                                        if (!ev.target.value) return;
                                                                        const uid = ev.target.value;
                                                                        setAddedToPosition((prev) => {
                                                                            const s = new Set(prev[uid] ?? []);
                                                                            s.add(wp.id);
                                                                            return { ...prev, [uid]: s };
                                                                        });
                                                                        ev.target.value = '';
                                                                    }}
                                                                    className="rounded-md border border-dashed border-gray-300 bg-white px-2 py-1.5 text-xs text-gray-500 focus:border-[#a81c24] focus:outline-none"
                                                                >
                                                                    <option value="">+ Agregar empleado…</option>
                                                                    {matchingFijos.length > 0 && (
                                                                        <optgroup label={`${wp.name} — Fijos`}>
                                                                            {matchingFijos.map((emp) => (
                                                                                <option key={emp.uid} value={emp.uid}>{emp.name}</option>
                                                                            ))}
                                                                        </optgroup>
                                                                    )}
                                                                    {matchingTemporales.length > 0 && (
                                                                        <optgroup label={`${wp.name} — Temporales`}>
                                                                            {matchingTemporales.map((emp) => (
                                                                                <option key={emp.uid} value={emp.uid}>{emp.name}</option>
                                                                            ))}
                                                                        </optgroup>
                                                                    )}
                                                                    {otherFijos.length > 0 && (
                                                                        <optgroup label="Otros — Fijos">
                                                                            {otherFijos.map((emp) => (
                                                                                <option key={emp.uid} value={emp.uid}>{emp.name}</option>
                                                                            ))}
                                                                        </optgroup>
                                                                    )}
                                                                    {otherTemporales.length > 0 && (
                                                                        <optgroup label="Otros — Temporales">
                                                                            {otherTemporales.map((emp) => (
                                                                                <option key={emp.uid} value={emp.uid}>{emp.name}</option>
                                                                            ))}
                                                                        </optgroup>
                                                                    )}
                                                                </select>
                                                            )}
                                                        </td>
                                                        {/* Contrato */}
                                                        <td className="border-b border-gray-100 px-3 py-2 text-sm">
                                                            {e?.contrato?.name ? (
                                                                <span className={contractTextColor(e.contrato.name)}>{e.contrato.name}</span>
                                                            ) : (
                                                                <span className="text-gray-300">—</span>
                                                            )}
                                                        </td>
                                                        {/* Todos los días */}
                                                        <td className="border-b border-gray-100 px-2 py-2 text-center">
                                                            {e && (
                                                                <span className="inline-flex items-center gap-1">
                                                                    {calendars.map((cal) => (
                                                                        <button
                                                                            key={cal.id}
                                                                            title={`Poner ${shiftLabel(cal)} todos los días a ${e.name}`}
                                                                            onClick={() => setEmployeeAllSelectedWeekdays(e.uid, cal.id, wp.id)}
                                                                            className={`flex h-6 w-6 items-center justify-center rounded text-[10px] font-bold text-white hover:opacity-80 ${shiftColor(cal.shift_type).badge}`}
                                                                        >
                                                                            {shiftBadgeLetter(cal)}
                                                                        </button>
                                                                    ))}
                                                                    <button
                                                                        title="Quitar del puesto"
                                                                        onClick={() => {
                                                                            setEmployeeAllSelectedWeekdays(e.uid, null, wp.id);
                                                                            setAddedToPosition((prev) => {
                                                                                const s = new Set(prev[e.uid] ?? []);
                                                                                s.delete(wp.id);
                                                                                return { ...prev, [e.uid]: s };
                                                                            });
                                                                        }}
                                                                        className="flex h-6 w-6 items-center justify-center rounded border border-gray-300 text-gray-400 hover:bg-gray-50"
                                                                    >
                                                                        <X size={11} />
                                                                    </button>
                                                                </span>
                                                            )}
                                                        </td>
                                                        {/* Celdas de días */}
                                                        {e ? renderDayCells(e, wp.id) : visibleDates.filter((d) => selectedWeekdays.includes(isoWeekday(d))).map((d) => (
                                                            <td key={toIsoDate(d)} className="border-b border-gray-100 px-1.5 py-2" />
                                                        ))}
                                                    </tr>
                                                ));
                                                // Fila de totales — solo si el puesto tiene mínimo configurado en algún día visible
                                                const visibleISOs = visibleDates.filter((d) => selectedWeekdays.includes(isoWeekday(d))).map(toIsoDate);
                                                const dayCounts = visibleISOs.map((dayISO) => ({
                                                    dayISO,
                                                    required: operatingDays[dayISO]?.min_staff_by_position?.[wp.id] ?? null,
                                                    scheduled: assignableEmployees.filter((emp) =>
                                                        batches.some((b) => b.workPositionId === wp.id && b.employeeUids.includes(emp.uid) && batchCoversDay(b, dayISO))
                                                    ).length,
                                                }));
                                                const showTotals = dayCounts.some((c) => c.required !== null);
                                                return (
                                                    <React.Fragment key={wp.id}>
                                                        {empRows}
                                                        {showTotals && (
                                                            <tr className="bg-gray-50/60">
                                                                <td className="border-b border-gray-200 px-3 py-1 text-[10px] text-gray-400 italic" colSpan={3}>
                                                                    Programados
                                                                </td>
                                                                <td className="border-b border-gray-200 px-2 py-1" />
                                                                {dayCounts.map(({ dayISO, required, scheduled }) =>
                                                                    required === null ? (
                                                                        <td key={dayISO} className="border-b border-gray-200 px-1.5 py-1" />
                                                                    ) : (
                                                                        <td key={dayISO} className="border-b border-gray-200 px-1.5 py-1 text-center">
                                                                            <span className={`inline-flex items-center rounded-full px-1.5 text-[9px] font-bold leading-[14px] ${scheduled >= required ? 'bg-[#eaf3d3] text-[#5e7a15]' : 'bg-[#fdf0f0] text-[#a81c24]'}`}>
                                                                                {scheduled}/{required}
                                                                            </span>
                                                                        </td>
                                                                    )
                                                                )}
                                                            </tr>
                                                        )}
                                                    </React.Fragment>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </>
        );
    }

    // ── MODO SIN PUESTOS: tabla original por empleado ──────────────────────
    return (
        <>
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-2">
                    <button
                        onClick={() => setFilter('all')}
                        className={`rounded-full border px-3 py-1.5 text-xs font-medium ${
                            filter === 'all' ? 'border-[#a81c24] bg-[#a81c24] text-white' : 'border-gray-300 bg-white text-gray-600 hover:bg-gray-50'
                        }`}
                    >
                        Todos <b className="ml-1 font-mono">{assignableEmployees.length}</b>
                    </button>
                    <button
                        onClick={() => setFilter('none')}
                        className={`rounded-full border px-3 py-1.5 text-xs font-medium ${
                            filter === 'none' ? 'border-[#a81c24] bg-[#a81c24] text-white' : 'border-gray-300 bg-white text-gray-600 hover:bg-gray-50'
                        }`}
                    >
                        Sin asignar{' '}
                        <b className="ml-1 font-mono">
                            {assignableEmployees.filter((e) => !currentCalendarFor(e.uid) && !hasDraft(e.uid)).length}
                        </b>
                    </button>
                </div>
                <label className="flex items-center gap-2 rounded-md border border-gray-300 px-3 py-2 text-gray-500 focus-within:border-[#a81c24]">
                    <Search size={15} />
                    <input
                        placeholder="Buscar empleado..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="w-full max-w-[192px] border-0 bg-transparent text-xs text-gray-700 outline-none"
                    />
                </label>
            </div>
            {dayHeaders}
            <div className="overflow-auto rounded-xl border border-gray-200 bg-white" onScroll={() => setOpenDayPicker(null)}>
                <table className="w-full min-w-[950px] border-collapse">
                    <thead>
                        <tr>
                            <th className="border-b border-gray-100 bg-gray-50 px-3 py-3 text-left text-[10px] font-bold text-gray-500 uppercase">Empleado</th>
                            <th className="border-b border-gray-100 bg-gray-50 px-3 py-3 text-left text-[10px] font-bold text-gray-500 uppercase">Cargo</th>
                            <th className="border-b border-gray-100 bg-gray-50 px-3 py-3 text-left text-[10px] font-bold text-gray-500 uppercase">Contrato</th>
                            {workPositionsList.length > 0 && (
                                <th className="border-b border-gray-100 bg-gray-50 px-3 py-3 text-left text-[10px] font-bold text-gray-500 uppercase">Puesto</th>
                            )}
                            <th className="border-b border-gray-100 bg-gray-50 px-2 py-3 text-center text-[10px] font-bold text-gray-500 uppercase">Todos los días</th>
                            {thDays}
                        </tr>
                    </thead>
                    <tbody>
                        {employees.map((e) => (
                            <tr key={e.uid}>
                                <td className="border-b border-gray-100 px-3 py-2">
                                    <div className="flex items-center gap-2">
                                        <span className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-gray-100 text-[11px] font-semibold text-gray-500">
                                            {initials(e.name)}
                                        </span>
                                        <strong className="text-sm font-medium text-gray-900">{e.name}</strong>
                                    </div>
                                </td>
                                <td className="border-b border-gray-100 px-3 py-2 text-sm text-gray-600">{e.cargo?.name ?? '—'}</td>
                                <td className="border-b border-gray-100 px-3 py-2 text-sm">
                                    {e.contrato?.name ? (
                                        <span className={contractTextColor(e.contrato.name)}>{e.contrato.name}</span>
                                    ) : (
                                        <span className="text-gray-300">—</span>
                                    )}
                                </td>
                                {workPositionsList.length > 0 && (
                                    <td className="border-b border-gray-100 px-3 py-2">
                                        <select
                                            value={employeePositionId[e.uid] ?? ''}
                                            onChange={(ev) => {
                                                const posId = ev.target.value ? Number(ev.target.value) : null;
                                                setEmployeePositionId((prev) => ({ ...prev, [e.uid]: posId }));
                                            }}
                                            className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-700 focus:border-[#a81c24] focus:outline-none"
                                        >
                                            <option value="">Sin puesto</option>
                                            {workPositionsList.filter((wp) => wp.active).map((wp) => (
                                                <option key={wp.id} value={wp.id}>{wp.attraction ? `${wp.attraction} · ${wp.name}` : wp.name}</option>
                                            ))}
                                        </select>
                                    </td>
                                )}
                                <td className="border-b border-gray-100 px-2 py-2 text-center">
                                    <span className="inline-flex items-center gap-1">
                                        {calendars.map((cal) => (
                                            <button
                                                key={cal.id}
                                                title={`Poner ${shiftLabel(cal)} todos los días elegidos a ${e.name}`}
                                                onClick={() => setEmployeeAllSelectedWeekdays(e.uid, cal.id, employeePositionId[e.uid] ?? null)}
                                                className={`flex h-6 w-6 items-center justify-center rounded text-[10px] font-bold text-white hover:opacity-80 ${shiftColor(cal.shift_type).badge}`}
                                            >
                                                {shiftBadgeLetter(cal)}
                                            </button>
                                        ))}
                                        <button
                                            title={`Dejar sin asignar todos los días elegidos a ${e.name}`}
                                            onClick={() => setEmployeeAllSelectedWeekdays(e.uid, null, employeePositionId[e.uid] ?? null)}
                                            className="flex h-6 w-6 items-center justify-center rounded border border-gray-300 text-gray-400 hover:bg-gray-50"
                                        >
                                            <X size={11} />
                                        </button>
                                    </span>
                                </td>
                                {renderDayCells(e, employeePositionId[e.uid] ?? null)}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </>
    );
};

    return (
        <div className="mx-auto max-w-6xl space-y-8 px-6 py-10">
            {otherAreasSection}
            <header className="flex flex-wrap items-start gap-6">
                <div className="min-w-0 flex-1">
                    <h1 className="text-2xl font-semibold text-[#a81c24]">Programación por turnos</h1>

                    {areaId && (
                        <div className="mt-4 flex flex-wrap items-center gap-3">
                            <a
                                // La plantilla arranca en "Desde" y cubre la "Duración" elegidas a la derecha.
                                href={route('programations.downloadTemplate', {
                                    area: areaId,
                                    start_date: startDate,
                                    days: duration,
                                })}
                                title={`Descarga un Excel en blanco con los empleados de tu área para el período ${formatRangeLabel(rangeDates)}`}
                                className="flex items-center gap-1.5 rounded-md border border-[#95c020] px-3 py-1.5 text-xs font-semibold text-[#95c020] hover:bg-[#95c020] hover:text-white"
                            >
                                <FileSpreadsheet size={14} /> Descargar plantilla
                            </a>

                            {templateUsesPositions && (
                                <select
                                    value={templateCalendarId ?? ''}
                                    onChange={(event) => setTemplateCalendarId(event.target.value ? Number(event.target.value) : null)}
                                    disabled={uploadingTemplate}
                                    title="Horario que se aplicará a todos los turnos de la plantilla"
                                    className="rounded-md border border-gray-300 px-2 py-1.5 text-xs"
                                >
                                    <option value="">Horario de la plantilla…</option>
                                    {sortedCalendars.map((calendar) => (
                                        <option key={calendar.id} value={calendar.id}>
                                            {shiftLabel(calendar)} ({calendar.hora_entrada?.slice(0, 5)} - {calendar.hora_salida?.slice(0, 5)})
                                        </option>
                                    ))}
                                </select>
                            )}

                            {!templateUsesPositions &&
                                TEMPLATE_SHIFTS.map(({ key, label }) => (
                                    <select
                                        key={key}
                                        value={templateShiftCalendars[key] ?? ''}
                                        onChange={(event) =>
                                            setTemplateShiftCalendars((current) => ({
                                                ...current,
                                                [key]: event.target.value ? Number(event.target.value) : null,
                                            }))
                                        }
                                        disabled={uploadingTemplate}
                                        title={`Horario que se aplicará a las celdas marcadas como ${label}`}
                                        className="rounded-md border border-gray-300 px-2 py-1.5 text-xs"
                                    >
                                        <option value="">{label}: elegir horario…</option>
                                        {sortedCalendars.map((calendar) => (
                                            <option key={calendar.id} value={calendar.id}>
                                                {label}: {calendar.hora_entrada?.slice(0, 5)} - {calendar.hora_salida?.slice(0, 5)}
                                            </option>
                                        ))}
                                    </select>
                                ))}

                            <label
                                className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold ${
                                    uploadingTemplate || !templateShiftsChosen
                                        ? 'cursor-not-allowed border-gray-300 text-gray-400'
                                        : 'cursor-pointer border-[#a81c24] text-[#a81c24] hover:bg-[#a81c24] hover:text-white'
                                }`}
                            >
                                <Upload size={14} />
                                {templateFile ? templateFile.name   : 'Elegir plantilla diligenciada'}
                                <input
                                    type="file"
                                    accept=".xlsx"
                                    className="hidden"
                                    disabled={uploadingTemplate || !templateShiftsChosen}
                                    onChange={(event) => {
                                        const file = event.target.files?.[0];
                                          setTemplateFile(file ?? null);
                                          if(file) uploadTemplate(file);
                                          event.target.value = '';
                                    }}
                                />
                            </label>
                        </div>
                    )}

                    {templateResult && (
                        <div
                            className={`mt-3 max-w-xl rounded-md border p-3 text-xs ${
                                templateResult.type === 'success'
                                    ? 'border-[#95c020] bg-[#f4faea] text-[#5e7a15]'
                                    : 'border-[#a81c24] bg-[#fdf0f0] text-[#a81c24]'
                            }`}
                        >
                            <p className="font-semibold">{templateResult.message}</p>
                            {templateResult.errors && templateResult.errors.length > 0 && (
                                <>
                                    <p className="mt-1">Se encontraron {templateResult.errors.length} error(es) en el archivo:</p>
                                    <ul className="mt-1 max-h-60 list-disc space-y-0.5 overflow-y-auto pl-4">
                                        {templateResult.errors.map((error, index) => (
                                            <li key={index}>{error}</li>
                                        ))}
                                    </ul>
                                </>
                            )}
                        </div>
                    )}
                </div>
                <div className="w-full shrink-0 self-start rounded-xl border border-[#a81c24] bg-white p-4 sm:w-72">
                    <p className="text-xs font-semibold tracking-wide text-gray-500 uppercase">Área asignada</p>
                    {isMultiAreaCoordinator ? (
                        <select
                            value={selectedCoordinatorAreaId ?? ''}
                            onChange={(e) => setSelectedCoordinatorAreaId(Number(e.target.value))}
                            className="mt-1 w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm font-semibold text-gray-900 focus:border-[#a81c24] focus:ring-2 focus:ring-[#a81c24]/30 focus:outline-none"
                        >
                            {coordinatorAreas.map((a) => (
                                <option key={a.id} value={a.id}>{a.nombre}</option>
                            ))}
                        </select>
                    ) : (
                        <strong className="block text-sm text-gray-900">{areaName}</strong>
                    )}
                    {/* El período se elige (lunes a domingo): las flechas avanzan de a una. */}
                    <div className="mt-3">
                        <span className="text-xs font-semibold text-gray-500">Semana</span>
                        <div className="mt-1 flex items-center gap-1 rounded-md border border-gray-300 px-1 py-1">
                            <button
                                type="button"
                                onClick={() => shiftStartWeek(-1)}
                                title="Semana anterior"
                                className="flex h-7 w-7 flex-none items-center justify-center rounded text-gray-500 hover:bg-gray-100"
                            >
                                <ChevronLeft size={14} />
                            </button>
                            <div className="min-w-0 flex-1 text-center leading-tight">
                                <p className="text-sm font-semibold text-gray-900">
                                    Semana {startWeek.number} de <span className="capitalize">{startWeek.monthName}</span>
                                </p>
                                <p className="text-[11px] text-gray-500">
                                    {formatDay(rangeDates[0])} – {formatDay(rangeDates[rangeDates.length - 1])}
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => shiftStartWeek(1)}
                                title="Semana siguiente"
                                className="flex h-7 w-7 flex-none items-center justify-center rounded text-gray-500 hover:bg-gray-100"
                            >
                                <ChevronRight size={14} />
                            </button>
                        </div>
                    </div>
                    <label className="mt-3 block text-xs font-semibold text-gray-500">
                        Duración
                        <select
                            value={duration}
                            onChange={(event) => setDuration(Number(event.target.value))}
                            className="mt-1 w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm font-medium text-gray-800 focus:border-[#a81c24] focus:ring-2 focus:ring-[#a81c24]/30 focus:outline-none"
                        >
                            {durationOptions.map((option) => (
                                <option key={option.days} value={option.days}>
                                    {option.label}
                                </option>
                            ))}
                        </select>
                    </label>
                </div>
            </header>

            <AlreadyScheduledPanel savedByDay={savedByDay} totalDays={rangeDates.length} operatingDays={operatingDays} />

            {templateResult?.type === 'success' && areaId && (
                <div className="rounded-xl border border-gray-200 bg-white p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                        <p className="m-0 text-xs font-bold tracking-widest text-gray-400 uppercase">Programación resultante</p>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                disabled={confirmingDraft}
                                onClick={discardTemplateDraft}
                                className="rounded-md border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                                Descartar
                            </button>
                            <button
                                type="button"
                                disabled={confirmingDraft}
                                onClick={confirmTemplateDraft}
                                className="rounded-md bg-[#95c020] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#7ea019] disabled:cursor-not-allowed disabled:opacity-40"
                            >
                                {confirmingDraft ? 'Procesando…' : 'Confirmar programación'}
                            </button>
                        </div>
                    </div>
                    <p className="mb-3 text-xs text-gray-500">
                        Los turnos marcados como <span className="font-semibold text-gray-600">Borrador</span> todavía no son definitivos. Revísalos y confirma o descarta.
                    </p>
                    <AreaScheduleGrid areaId={areaId} />
                </div>
            )}

            {/* Con la programación de la plantilla en revisión, se confirma o descarta desde ese
                recuadro: esta barra solo se muestra si además hay cambios a mano por subir. */}
            {(templateResult?.type !== 'success' || pendingCount > 0) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3">
                <p className="m-0 text-sm text-gray-700">
                    {pendingCount > 0 ? (
                        <>
                            <strong>{pendingCount}</strong> empleado{pendingCount > 1 ? 's' : ''} en el borrador, sin subir todavía.
                        </>
                    ) : (
                        'No hay cambios pendientes por subir.'
                    )}
                </p>
                <div className="flex items-center gap-2">
                    <button
                        disabled={!pendingCount}
                        onClick={() => setDiscardingDraft(true)}
                        className="rounded-md border border-gray-300 px-3 py-2 text-xs font-semibold text-gray-600 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                        Descartar
                    </button>
                    <button
                        disabled={(!pendingCount && !templateFile) || !!savingProgress || uploadingTemplate}
                        onClick={() =>{
                            if(templateFile) uploadTemplate(templateFile);
                            if(pendingCount) uploadDraft();
                        }}
                        className="flex items-center gap-1.5 rounded-md bg-[#a81c24] px-4 py-2 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-40"
                    >
                        <Upload size={14} />
                        {savingProgress ? `Subiendo ${savingProgress.done + 1}/${savingProgress.total}…` : uploadingTemplate ? 'Subiendo plantilla ...' : 'subir programacion '}
                    </button>
                </div>
            </div>
            )}

            {staffingIssues.length > 0 && (
                <div ref={staffingIssuesRef} className="scroll-mt-6">
                    <StaffingIssuesPanel issues={staffingIssues} onClose={() => setStaffingIssues([])} />
                </div>
            )}

            {schedulingMode === 'fijo' && (
                <section>
                    <div className="mb-4 flex items-center gap-3">
                        <span className="rounded-md bg-[#eaf3d3] px-2.5 py-1.5 font-mono text-sm font-semibold text-[#5e7a15]">01</span>
                        <div>
                            <p className="text-xs font-bold tracking-widest text-gray-400 uppercase">Primer paso</p>
                            <h2 className="text-lg font-semibold text-gray-900">Elige los días</h2>
                        </div>
                    </div>
                    <p className="mb-3 text-xs text-gray-500">
                        Período seleccionado: <strong className="text-gray-800">{formatRangeLabel(rangeDates)}</strong> ·{' '}
                        {durationOptions.find((option) => option.days === duration)?.label}
                    </p>
                    <div className="space-y-4">
                        <p className="text-xs text-gray-500">
                            Así queda el calendario con los días elegidos abajo (solo referencia, se edita con los botones):
                        </p>
                        <div className="overflow-x-auto">
                        <div className="flex flex-wrap gap-4">
                            {calendarMonths.map((month) => (
                                <div key={month} className="min-w-[280px] flex-1 rounded-xl border border-gray-200 bg-white p-4">
                                    <h3 className="mb-3 text-sm font-semibold text-gray-900 capitalize">
                                        {toDate(`${month}-01`).toLocaleDateString('es-CO', { month: 'long', year: 'numeric' })}
                                    </h3>
                                    <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-gray-400">
                                        {['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((day, index) => (
                                            <span key={`${day}-${index}`}>{day}</span>
                                        ))}
                                    </div>
                                    <div className="grid grid-cols-7 gap-1 text-center">
                                        {monthCalendar(month).map((date, index) => {
                                            if (!date) return <span key={`empty-${index}`} />;
                                            const iso = toIsoDate(date);
                                            const inRange = rangeDates.some((rangeDate) => toIsoDate(rangeDate) === iso);
                                            const isWorkDay = inRange && selectedWeekdays.includes(isoWeekday(date));
                                            const isWeekendDay = isoWeekday(date) === 6 || isoWeekday(date) === 7;
                                            return (
                                                <span
                                                    key={iso}
                                                    className={`relative flex h-8 items-center justify-center rounded-md text-xs font-medium ${
                                                        isWorkDay
                                                            ? isWeekendDay
                                                                ? 'bg-amber-500 text-white'
                                                                : 'bg-[#95c020] text-white'
                                                            : inRange
                                                              ? 'text-gray-700'
                                                              : 'text-gray-300'
                                                    }`}
                                                >
                                                    {date.getDate()}
                                                    {inRange && <DayTypeCorner type={operatingDays[iso]} />}
                                                </span>
                                            );
                                        })}
                                    </div>
                                </div>
                            ))}
                        </div>
                        </div>
                        <div className="rounded-xl border border-gray-200 bg-white p-4">
                            <p className="mb-3 text-xs text-gray-500">
                                Elige los días de la semana que se repiten durante todo el período seleccionado.
                            </p>
                            <div className="flex flex-wrap gap-2">
                                {['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((label, index) => {
                                    const iso = index + 1;
                                    const active = selectedWeekdays.includes(iso);
                                    const isWeekend = iso === 6 || iso === 7;
                                    return (
                                        <button
                                            key={iso}
                                            onClick={() =>
                                                setSelectedWeekdays((current) =>
                                                    current.includes(iso) ? current.filter((d) => d !== iso) : [...current, iso],
                                                )
                                            }
                                            className={`flex h-11 w-11 items-center justify-center rounded-lg text-sm font-bold ${
                                                active
                                                    ? isWeekend
                                                        ? 'bg-amber-500 text-white'
                                                        : 'bg-[#95c020] text-white'
                                                    : 'border border-gray-300 text-gray-600 hover:bg-[#eaf3d3]'
                                            }`}
                                        >
                                            {label}
                                        </button>
                                    );
                                })}
                            </div>
                            <button
                                onClick={() => setSelectedWeekdays([1, 2, 3, 4, 5])}
                                className="mt-3 text-xs font-semibold text-[#a81c24] hover:underline"
                            >
                                Lunes a Viernes
                            </button>
                        </div>
                    </div>
                </section>
            )}

            <section>


                <div className="mb-4 flex flex-wrap items-center gap-3">
                    <span className="rounded-md bg-[#eaf3d3] px-2.5 py-1.5 font-mono text-sm font-semibold text-[#5e7a15]">
                        {schedulingMode === 'variable' ? '01' : '02'}
                    </span>
                    <div>
                        <p className="text-xs font-bold tracking-widest text-gray-400 uppercase">
                            {schedulingMode === 'variable' ? 'Primer paso' : 'Segundo paso'}
                        </p>
                        <h2 className="text-lg font-semibold text-gray-900">Turnos disponibles</h2>
                    </div>
                    <button
                        onClick={() => setCreatingCalendar(true)}
                        className="ml-auto flex items-center gap-1.5 rounded-md border border-[#a81c24] px-3 py-1.5 text-xs font-bold text-[#a81c24] hover:bg-[#a81c24] hover:text-white"
                    >
                        <Plus size={14} /> Nuevo turno
                    </button>
                </div>
                {calendars.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50 p-6 text-center text-sm text-gray-500">
                        <p className="m-0">No hay turnos configurados para esta área todavía.</p>
                        <button
                            onClick={() => setCreatingCalendar(true)}
                            className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-[#a81c24] px-4 py-2 text-xs font-bold text-white"
                        >
                            <Plus size={14} /> Crear el primer turno
                        </button>
                    </div>
                ) : (
                    <div className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
                        {calendars.map((item) => {
                            const color = shiftColor(item.shift_type);
                            return (
                                <div key={item.id} className="group flex items-center gap-3 px-4 py-3">
                                    <span className={`h-2 w-2 flex-none rounded-full ${color.dot}`} />
                                    <span className="w-5 flex-none font-mono text-xs font-bold text-gray-400">{shiftBadgeLetter(item)}</span>
                                    <span className="flex-1 text-sm font-medium text-gray-800">{shiftLabel(item)}</span>
                                    <span className="flex-none font-mono text-xs text-gray-500">{formatHours(item)}</span>
                                    <span className="flex flex-none items-center gap-2 opacity-0 transition-opacity group-hover:opacity-100">
                                        <button onClick={() => setEditing(item.id)} title="Editar">
                                            <Edit3 size={14} className="text-gray-400 hover:text-gray-600" />
                                        </button>
                                        <button onClick={() => setDeletingCalendar(item.id)} title="Eliminar">
                                            <Trash2 size={14} className="text-gray-400 hover:text-red-600" />
                                        </button>
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                )}
            </section>

            <section>
                <div className="mb-4 flex flex-wrap items-center gap-3">
                    <span className="rounded-md bg-[#eaf3d3] px-2.5 py-1.5 font-mono text-sm font-semibold text-[#5e7a15]">
                        {schedulingMode === 'variable' ? '02' : '03'}
                    </span>
                    <div>
                        <p className="text-xs font-bold tracking-widest text-gray-400 uppercase">
                            {schedulingMode === 'variable' ? 'Segundo paso' : 'Tercer paso'}
                        </p>
                        <h2 className="text-lg font-semibold text-gray-900">
                            {schedulingMode === 'variable' ? 'Elige el día y asigna empleados a su puesto' : 'Asigna el horario'}
                        </h2>
                    </div>
                    {canManagePositions && (
                        <div className="ml-auto flex items-center gap-2">
                            <button
                                onClick={() => setManagingPositions(true)}
                                className="flex items-center gap-1.5 rounded-md border border-gray-300 px-3 py-1.5 text-xs font-bold text-gray-700 hover:bg-gray-50"
                            >
                                <Briefcase size={14} /> Puestos de trabajo ({workPositionsList.length})
                            </button>
                            <button
                                onClick={openCreatePosition}
                                className="flex items-center gap-1.5 rounded-md border border-[#a81c24] px-3 py-1.5 text-xs font-bold text-[#a81c24] hover:bg-[#a81c24] hover:text-white"
                            >
                                <Plus size={14} /> Nueva atracción / puesto
                            </button>
                        </div>
                    )}
                </div>
                {schedulingMode === 'variable' && (
                    <p className="mb-3 text-xs text-gray-500">
                        Período: <strong className="text-gray-800">{formatRangeLabel(rangeDates)}</strong> ·{' '}
                        {durationOptions.find((option) => option.days === duration)?.label} — haz clic en un día del calendario para
                        elegir su turno y agregar empleados con su cargo.
                    </p>
                )}
                {schedulingMode === 'fijo' ? (
                    renderAssignmentBody()
                ) : workPositionsList.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50 p-6 text-center text-sm text-gray-500">
                        <p className="m-0">No hay atracciones ni puestos configurados para esta área todavía.</p>
                        <button
                            onClick={openCreatePosition}
                            className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-[#a81c24] px-4 py-2 text-xs font-bold text-white"
                        >
                            <Plus size={14} /> Crear la primera atracción y puesto
                        </button>
                    </div>
                ) : (
                    <DayAssignmentCalendar
                        operatingDays={operatingDays}
                        isClosedDay={(dayISO) =>
                            isParkClosed(dayISO, auth?.user?.area_high_season_ranges ?? [], auth?.user?.park_closed_exit_times ?? DEFAULT_CLOSED_DAY_EXIT_TIMES)
                        }
                        rangeDates={rangeDates}
                        calendarMonths={calendarMonths}
                        calendars={calendars}
                        shiftLabel={shiftLabel}
                        shiftBadgeLetter={shiftBadgeLetter}
                        workPositionsList={workPositionsList}
                        attractions={attractions}
                        selectedAttraction={selectedAttraction}
                        onSelectAttraction={(a) => {
                            setSelectedAttraction(a);
                            setSelectedWorkPositionId(null);
                        }}
                        selectedWorkPositionId={selectedWorkPositionId}
                        onSelectWorkPosition={setSelectedWorkPositionId}
                        onEditPosition={setEditingPosition}
                        onDeletePosition={setDeletingPosition}
                        employeesList={employeesList}
                        batches={batches}
                        scheduleByEmployee={scheduleByEmployee}
                        onSetEmployeeDate={setEmployeeDate}
                        absenceForDay={absenceFor}
                        onEditCalendar={(calendar) => setEditing(calendar)}
                        onCreateCalendar={() => setCreatingCalendar(true)}
                    />
                     )}
            </section>

            {editing !== null && (() => {
                const current = calendars.find((c) => c.id === editing);
                if (!current) return null;
                return (
                    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/40">
                        <form className="relative w-full max-w-md rounded-2xl bg-white p-7 shadow-xl" onSubmit={save}>
                            <button type="button" className="absolute top-4 right-4 text-gray-400 hover:text-gray-600" onClick={() => setEditing(null)}>
                                <X size={18} />
                            </button>
                            <p className="mb-1 text-xs font-bold tracking-widest text-gray-400 uppercase">Configuración del turno</p>
                            <h2 className="text-xl font-semibold text-gray-900">Editar {shiftLabel(current)}</h2>
                            <p className="mt-1 mb-6 text-sm text-gray-500">Actualiza el horario y se reflejará en toda la programación.</p>
                            <div className="grid grid-cols-2 gap-3">
                                <label className="text-xs font-bold text-gray-600">
                                    Hora de inicio
                                    <input
                                        name="start"
                                        type="time"
                                        defaultValue={current.hora_entrada?.slice(0, 5) ?? ''}
                                        required
                                        className="mt-1.5 w-full rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-gray-800 focus:border-[#a81c24] focus:ring-2 focus:ring-[#a81c24]/30 focus:outline-none"
                                    />
                                </label>
                                <label className="text-xs font-bold text-gray-600">
                                    Hora de fin
                                    <input
                                        name="end"
                                        type="time"
                                        defaultValue={current.hora_salida?.slice(0, 5) ?? ''}
                                        required
                                        className="mt-1.5 w-full rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-gray-800 focus:border-[#a81c24] focus:ring-2 focus:ring-[#a81c24]/30 focus:outline-none"
                                    />
                                </label>
                            </div>
                            <div className="mt-6 flex justify-end gap-2">
                                <button
                                    type="button"
                                    onClick={() => setEditing(null)}
                                    className="rounded-md border border-gray-300 px-4 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50"
                                >
                                    Cancelar
                                </button>
                                <button className="rounded-md bg-[#a81c24] px-4 py-2 text-xs font-bold text-white">Guardar cambios</button>
                            </div>
                        </form>
                    </div>
                );
            })()}
            {creatingCalendar && (
                <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/40">
                    <form className="relative w-full max-w-md rounded-2xl bg-white p-7 shadow-xl" onSubmit={createCalendar}>
                        <button
                            type="button"
                            className="absolute top-4 right-4 text-gray-400 hover:text-gray-600"
                            onClick={() => setCreatingCalendar(false)}
                        >
                            <X size={18} />
                        </button>
                        <p className="mb-1 text-xs font-bold tracking-widest text-gray-400 uppercase">Configuración del turno</p>
                        <h2 className="text-xl font-semibold text-gray-900">Nuevo turno</h2>
                        <p className="mt-1 mb-6 text-sm text-gray-500">
                            Define el horario de este turno para {areaName}. Va a quedar disponible para toda el área.
                        </p>
                        <div className="grid grid-cols-2 gap-3">
                            <label className="text-xs font-bold text-gray-600">
                                Hora de inicio
                                <input
                                    name="start"
                                    type="time"
                                    required
                                    className="mt-1.5 w-full rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-gray-800 focus:border-[#a81c24] focus:ring-2 focus:ring-[#a81c24]/30 focus:outline-none"
                                />
                            </label>
                            <label className="text-xs font-bold text-gray-600">
                                Hora de fin
                                <input
                                    name="end"
                                    type="time"
                                    required
                                    className="mt-1.5 w-full rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-gray-800 focus:border-[#a81c24] focus:ring-2 focus:ring-[#a81c24]/30 focus:outline-none"
                                />
                            </label>
                        </div>
                        <label className="mt-3 block text-xs font-bold text-gray-600">
                            Tipo
                            <select
                                name="shift_type"
                                defaultValue="D"
                                required
                                className="mt-1.5 w-full rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-gray-800 focus:border-[#a81c24] focus:ring-2 focus:ring-[#a81c24]/30 focus:outline-none"
                            >
                                <option value="D">Diurno</option>
                                <option value="N">Nocturno</option>
                            </select>
                        </label>
                        <p className="mt-1 text-xs text-gray-400">Diurno/Nocturno alimenta el cálculo de recargos en nómina; no cambia el nombre que ves en pantalla.</p>
                        <div className="mt-6 flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setCreatingCalendar(false)}
                                className="rounded-md border border-gray-300 px-4 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50"
                            >
                                Cancelar
                            </button>
                            <button className="rounded-md bg-[#a81c24] px-4 py-2 text-xs font-bold text-white">Crear turno</button>
                        </div>
                    </form>
                </div>
            )}
            {editingPosition !== null && (() => {
                const current = workPositionsList.find((p) => p.id === editingPosition);
                if (!current) return null;
                return (
                    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/40">
                        <form className="relative w-full max-w-md rounded-2xl bg-white p-7 shadow-xl" onSubmit={savePosition}>
                            <button
                                type="button"
                                className="absolute top-4 right-4 text-gray-400 hover:text-gray-600"
                                onClick={() => setEditingPosition(null)}
                            >
                                <X size={18} />
                            </button>
                            <p className="mb-1 text-xs font-bold tracking-widest text-gray-400 uppercase">Configuración del puesto</p>
                            <h2 className="text-xl font-semibold text-gray-900">Editar {current.name}</h2>
                            <div className="mt-6 space-y-3">
                                <label className="block text-xs font-bold text-gray-600">
                                    Atracción
                                    <input
                                        name="attraction"
                                        list="attractions-list"
                                        defaultValue={current.attraction}
                                        required
                                        className="mt-1.5 w-full rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-gray-800 focus:border-[#a81c24] focus:ring-2 focus:ring-[#a81c24]/30 focus:outline-none"
                                    />
                                </label>
                                <label className="block text-xs font-bold text-gray-600">
                                    Puesto
                                    <input
                                        name="name"
                                        defaultValue={current.name}
                                        required
                                        className="mt-1.5 w-full rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-gray-800 focus:border-[#a81c24] focus:ring-2 focus:ring-[#a81c24]/30 focus:outline-none"
                                    />
                                </label>
                                <label className="flex items-center gap-2 text-xs font-bold text-gray-600">
                                    <input name="active" type="checkbox" defaultChecked={current.active} className="h-4 w-4" />
                                    Activo
                                </label>
                            </div>
                            
                            <div className="mt-6 flex justify-end gap-2">
                                <button
                                    type="button"
                                    onClick={() => setEditingPosition(null)}
                                    className="rounded-md border border-gray-300 px-4 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50"
                                >
                                    Cancelar
                                </button>
                                <button className="rounded-md bg-[#a81c24] px-4 py-2 text-xs font-bold text-white">Guardar cambios</button>
                            </div>
                        </form>

                    
                    </div>
                );
            })()}
            {managingPositions && (
                <WorkPositionsManager
                    positions={workPositionsList}
                    onCreate={openCreatePosition}
                    onEdit={setEditingPosition}
                    onDelete={setDeletingPosition}
                    onToggleActive={togglePositionActive}
                    onClose={() => setManagingPositions(false)}
                />
            )}

            {creatingPosition && (
                <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/40">
                    <form className="relative w-full max-w-md rounded-2xl bg-white p-7 shadow-xl" onSubmit={createPosition}>
                        <button
                            type="button"
                            className="absolute top-4 right-4 text-gray-400 hover:text-gray-600"
                            onClick={() => setCreatingPosition(false)}
                        >
                            <X size={18} />
                        </button>
                        <p className="mb-1 text-xs font-bold tracking-widest text-gray-400 uppercase">Configuración del puesto</p>
                        <h2 className="text-xl font-semibold text-gray-900">Nueva atracción / puesto</h2>
                        <p className="mt-1 mb-6 text-sm text-gray-500">
                            Si la atracción ya existe, escribe el mismo nombre para agrupar el puesto ahí.
                        </p>
                        <div className="space-y-3">
                            <label className="block text-xs font-bold text-gray-600">
                                Atracción
                                <input
                                    name="attraction"
                                    list="attractions-list"
                                    defaultValue={selectedAttraction ?? ''}
                                    required
                                    placeholder="Ej. Zona A"
                                    className="mt-1.5 w-full rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-gray-800 focus:border-[#a81c24] focus:ring-2 focus:ring-[#a81c24]/30 focus:outline-none"
                                />
                                <datalist id="attractions-list">
                                    {attractions.map((a) => (
                                        <option key={a} value={a} />
                                    ))}
                                </datalist>
                            </label>
                            <div>
                                <p className="mb-1.5 text-xs font-bold text-gray-600">Puesto{newPositionNames.length > 1 ? 's' : ''}</p>
                                <div className="space-y-2">
                                    {newPositionNames.map((value, index) => (
                                        <div key={index} className="flex items-center gap-2">
                                            <input
                                                value={value}
                                                onChange={(e) =>
                                                    setNewPositionNames((names) =>
                                                        names.map((n, i) => (i === index ? e.target.value : n)),
                                                    )
                                                }
                                                autoFocus={index === 0}
                                                placeholder={`Ej. Aux${index + 1}`}
                                                className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-gray-800 focus:border-[#a81c24] focus:ring-2 focus:ring-[#a81c24]/30 focus:outline-none"
                                            />
                                            {newPositionNames.length > 1 && (
                                                <button
                                                    type="button"
                                                    onClick={() => setNewPositionNames((names) => names.filter((_, i) => i !== index))}
                                                    title="Quitar este puesto"
                                                    className="flex-none text-gray-400 hover:text-red-600"
                                                >
                                                    <X size={16} />
                                                </button>
                                            )}
                                        </div>
                                    ))}
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setNewPositionNames((names) => [...names, ''])}
                                    className="mt-2 flex items-center gap-1 text-xs font-semibold text-[#a81c24] hover:underline"
                                >
                                    <Plus size={12} /> Agregar otro puesto
                                </button>
                            </div>
                        </div>
                        <div className="mt-6 flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setCreatingPosition(false)}
                                className="rounded-md border border-gray-300 px-4 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50"
                            >
                                Cancelar
                            </button>
                            <button className="rounded-md bg-[#a81c24] px-4 py-2 text-xs font-bold text-white">
                                {newPositionNames.filter((n) => n.trim()).length > 1 ? 'Crear puestos' : 'Crear puesto'}
                            </button>
                        </div>
                    </form>
                </div>
            )}
            {toast && (
                <div className={`fixed bottom-6 left-2 right-2 z-30 flex items-center gap-2 rounded-lg px-4 py-3 text-sm text-white shadow-lg sm:left-auto sm:right-6 sm:max-w-sm ${toast.startsWith('⚠️') ? 'bg-amber-600' : 'bg-[#5e7a15]'}`}>
                    {toast.startsWith('⚠️') ? <span className="text-base leading-none">⚠️</span> : <Check size={16} />}
                    <span>{toast.startsWith('⚠️') ? toast.slice(2).trim() : toast}</span>
                </div>
            )}
            <ConfirmModal
                show={deletingCalendar !== null}
                title="Eliminar turno"
                message={`¿Eliminar "${calendarPendingDeletion ? shiftLabel(calendarPendingDeletion) : 'este turno'}"? Esta acción no se puede deshacer. Si el turno ya tiene programaciones asociadas, no se podrá eliminar.`}
                onConfirm={deleteCalendar}
                onClose={() => setDeletingCalendar(null)}
            />
            <ConfirmModal
                show={discardingDraft}
                title="Descartar borrador"
                message={`Vas a quitar ${pendingCount} empleado${pendingCount === 1 ? '' : 's'} pendientes por subir. Esta acción no se puede deshacer.`}
                onConfirm={discardDraft}
                onClose={() => setDiscardingDraft(false)}
            />
            <ConfirmModal
                show={deletingPosition !== null}
                title="Eliminar puesto"
                message={`¿Eliminar "${positionPendingDeletion ? positionPendingDeletion.name : 'este puesto'}"? Esta acción no se puede deshacer. Si el puesto ya tiene programaciones asociadas, no se podrá eliminar.`}
                onConfirm={deletePosition}
                onClose={() => setDeletingPosition(null)}
            />
        </div>
    );
}
Programaciones.layout = (page: React.ReactNode) => <MainLayout RouteNavbar="programaciones">{page}</MainLayout>;
