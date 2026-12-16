import MainLayout from '@/Layouts/MainLayout';
import { usePage } from '@inertiajs/react';
import axios from 'axios';
import dayjs from 'dayjs';
import 'dayjs/locale/es';
import { AlertTriangle, Calendar, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, FileSpreadsheet, Search, Send, Upload, Users, X } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AreaScheduleGrid from './AreaScheduleGrid';
import StaffingIssuesPanel, { type StaffingIssue } from './StaffingIssuesPanel';
import GlobalCalendarsPanel from './GlobalCalendarsPanel';

dayjs.locale('es');

/* ==================== TIPOS ==================== */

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
    active: boolean;
}

interface ProgramationOverride {
    id: number;
    date: string;
    calendar: Calendar;
    work_position_id: number | null;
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
    group_code: string | null;
}

interface Employee {
    uid: string;
    name: string;
    area_id: number;
    contrato?: { name: string } | null;
    programations: Programation[];
}

interface Area {
    id: number;
    nombre: string;
    grupo?: string | null;
    scheduling_mode?: string;
}

/* ==================== HELPERS ==================== */

const isoWeekday = (dateISO: string): number => {
    const d = new Date(`${dateISO}T00:00:00`);
    const day = d.getDay();
    return day === 0 ? 7 : day;
};

const formatHour = (h: string | null | undefined): string => (h ? h.slice(0, 5) : '');
const shiftLabel = (cal: Calendar): string => `${formatHour(cal.hora_entrada)}–${formatHour(cal.hora_salida)}`;

const shiftColorClass = (cal: Calendar | null, des?: boolean): string => {
    if (des) return 'bg-gray-100 text-gray-500';
    if (!cal) return 'bg-gray-50 text-gray-400';
    const h = parseInt((cal.hora_entrada ?? '00').slice(0, 2), 10);
    if (h >= 5 && h < 12) return 'bg-[#e8f4e8] text-[#2d6a2d]';
    if (h >= 12 && h < 18) return 'bg-[#fff3e0] text-[#b35a00]';
    return 'bg-[#ede7f6] text-[#5e35b1]';
};

const shiftDotColor = (cal: Calendar | null): string => {
    if (!cal) return 'bg-gray-300';
    const h = parseInt((cal.hora_entrada ?? '00').slice(0, 2), 10);
    if (h >= 5 && h < 12) return 'bg-[#2d6a2d]';
    if (h >= 12 && h < 18) return 'bg-[#b35a00]';
    return 'bg-[#5e35b1]';
};

const shiftBtnClass = (cal: Calendar | null, active: boolean): string => {
    const base = 'flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ';
    if (!cal) return base + (active ? 'border-gray-500 bg-gray-100 text-gray-700' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-400');
    const h = parseInt((cal.hora_entrada ?? '00').slice(0, 2), 10);
    if (h >= 5 && h < 12) return base + (active ? 'border-[#2d6a2d] bg-[#e8f4e8] text-[#2d6a2d]' : 'border-gray-200 bg-white text-gray-600 hover:border-[#2d6a2d]');
    if (h >= 12 && h < 18) return base + (active ? 'border-[#b35a00] bg-[#fff3e0] text-[#b35a00]' : 'border-gray-200 bg-white text-gray-600 hover:border-[#b35a00]');
    return base + (active ? 'border-[#5e35b1] bg-[#ede7f6] text-[#5e35b1]' : 'border-gray-200 bg-white text-gray-600 hover:border-[#5e35b1]');
};

const WEEKDAY_LABELS = ['', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

/** Cambio pendiente de una celda: descanso, o turno con el puesto elegido AL APLICARLO. */
type PendingValue = 'descanso' | { calendarId: number; positionId: number | null };

type PeriodOption = '1' | '2' | '3' | '4' | 'mes';
const PERIOD_OPTIONS: { value: PeriodOption; label: string }[] = [
    { value: '1', label: 'Esta semana' },
    { value: '2', label: '2 semanas' },
    { value: '3', label: '3 semanas' },
    { value: '4', label: '4 semanas' },
    { value: 'mes', label: 'Mes' },
];

/* ==================== AREA SECTION ==================== */

interface AreaSectionProps {
    area: Area;
    weekStart: string;
    weekDays: dayjs.Dayjs[];
    canCreate: boolean;
    onPendingCountChange: (areaId: number, count: number) => void;
    exportYear: number;
    exportMonth: number;
    notify: (msg: string) => void;
    /** id → nombre de todas las áreas del usuario, para etiquetar el área de origen de cada persona. */
    areaNames: Record<number, string>;
    /** Cambia cuando algo externo (p. ej. la plantilla de grupo) creó o borró turnos: recarga. */
    refreshKey: number;
    /** Abre la pestaña "Ver programación" filtrada a esta área y mes. */
    onViewSchedule: (area: Area, year: number, month: number) => void;
}

function AreaSection({ area, weekStart, weekDays, canCreate, onPendingCountChange, exportYear, exportMonth, notify, areaNames, refreshKey, onViewSchedule }: AreaSectionProps) {
    // Tras publicar o confirmar un borrador: aviso con acceso directo a "Ver programación".
    const [justSaved, setJustSaved] = useState<string | null>(null);
    const [collapsed, setCollapsed] = useState(false);
    const [search, setSearch] = useState('');
    const [showSuggestions, setShowSuggestions] = useState(false);
    const searchContainerRef = useRef<HTMLDivElement>(null);
    const [uploadingTemplate, setUploadingTemplate] = useState(false);
    const [templateResult, setTemplateResult] = useState<{ type: 'success' | 'error'; message: string; errors?: string[]; hasDraft?: boolean } | null>(null);
    const [confirmingDraft, setConfirmingDraft] = useState(false);
    const [employees, setEmployees] = useState<Employee[]>([]);
    const [calendars, setCalendars] = useState<Calendar[]>([]);
    const [workPositions, setWorkPositions] = useState<WorkPosition[]>([]);
    const [loading, setLoading] = useState(false);

    const [selectedCalendarId, setSelectedCalendarId] = useState<number | null>(null);
    const [isDescanso, setIsDescanso] = useState(false);
    const [selectedPositionId, setSelectedPositionId] = useState<number | 'propio'>('propio');

    const [selectedDays, setSelectedDays] = useState<number[]>([]);
    const [selectedEmployees, setSelectedEmployees] = useState<Set<string>>(new Set());
    const [pendingChanges, setPendingChanges] = useState<Map<string, PendingValue>>(new Map());

    const [saving, setSaving] = useState(false);
    const [savingProgress, setSavingProgress] = useState<{ done: number; total: number } | null>(null);
    const [staffingIssues, setStaffingIssues] = useState<StaffingIssue[]>([]);
    const [positionConflict, setPositionConflict] = useState<{ uid: string; dayISO: string; occupiedBy: string } | null>(null);
    const issuesPanelRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (staffingIssues.length > 0) issuesPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, [staffingIssues]);

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
                setShowSuggestions(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    // Notify parent of pending count changes
    useEffect(() => {
        onPendingCountChange(area.id, pendingChanges.size);
    }, [pendingChanges.size]);

    const fetchCalendars = useCallback(async () => {
        try {
            const res = await axios.get(route('calendars.byArea', area.id));
            setCalendars((res.data as Calendar[]).filter((c) => !c.is_custom));
        } catch { setCalendars([]); }
    }, [area.id]);

    // Período al que se aplica la asignación masiva (y la plantilla del área): desde la semana
    // visible, 1-4 semanas, o el mes completo (el mes en que cae el jueves de la semana visible).
    const [period, setPeriod] = useState<PeriodOption>('1');
    const periodDays = useMemo(() => {
        if (period === 'mes') {
            const ref = weekDays[3] ?? weekDays[0];
            const first = ref.startOf('month');
            return Array.from({ length: ref.daysInMonth() }, (_, i) => first.add(i, 'day'));
        }
        const start = dayjs(`${weekStart}T00:00:00`);
        return Array.from({ length: Number(period) * 7 }, (_, i) => start.add(i, 'day'));
    }, [period, weekStart]);
    const periodMonthRef = (weekDays[3] ?? weekDays[0]);
    // La tabla muestra todos los días del período elegido (1-4 semanas o el mes).
    const gridDays = periodDays;
    const gridKey = `${gridDays[0]?.format('YYYY-MM-DD')}|${gridDays[gridDays.length - 1]?.format('YYYY-MM-DD')}`;
    const isWideGrid = gridDays.length > 7;

    const fetchEmployees = useCallback(async () => {
        setLoading(true);
        try {
            // El período puede cruzar meses: se pide cada mes y se unen los turnos por persona.
            const months = new Map<string, { year: number; month: number }>();
            for (const d of gridDays) months.set(d.format('YYYY-MM'), { year: d.year(), month: d.month() + 1 });
            const responses = await Promise.all([...months.values()].map((m) =>
                axios.get(route('programations.dinamicDetails', area.id), {
                    // include_pool: personal de todas las áreas del usuario (no solo el de esta área),
                    // incluidos quienes aún no tienen ningún turno.
                    params: { ...m, include_pool: 1 },
                }).then((r) => (r.data.employees ?? []) as Employee[]),
            ));
            const byUid = new Map<string, Employee>();
            for (const list of responses) {
                for (const emp of list) {
                    const prev = byUid.get(emp.uid);
                    if (!prev) { byUid.set(emp.uid, emp); continue; }
                    const ids = new Set(prev.programations.map((p) => p.id));
                    byUid.set(emp.uid, { ...prev, programations: [...prev.programations, ...emp.programations.filter((p) => !ids.has(p.id))] });
                }
            }
            setEmployees([...byUid.values()]);
        } catch { setEmployees([]); }
        finally { setLoading(false); }
    }, [area.id, gridKey]);

    const fetchPositions = useCallback(async () => {
        try {
            const res = await axios.get(route('workPositions.byArea', { areaId: area.id }));
            setWorkPositions((res.data as WorkPosition[]).filter((p) => p.active));
        } catch { setWorkPositions([]); }
    }, [area.id]);

    useEffect(() => {
        setSelectedEmployees(new Set());
        setSelectedDays([]);
        setPendingChanges(new Map());
        setSelectedCalendarId(null);
        setIsDescanso(false);
        setStaffingIssues([]);
        fetchCalendars();
        fetchEmployees();
        fetchPositions();
        setJustSaved(null);
    }, [area.id, weekStart]);

    // Al cambiar el período (sin cambiar de semana) solo se recargan los turnos; lo pendiente se conserva.
    const firstPeriodRender = useRef(true);
    useEffect(() => {
        if (firstPeriodRender.current) { firstPeriodRender.current = false; return; }
        fetchEmployees();
    }, [period]);

    useEffect(() => {
        if (refreshKey > 0) fetchEmployees();
    }, [refreshKey]);

    const getProgramationForDay = (emp: Employee, dayISO: string): Programation | null => {
        const iwd = isoWeekday(dayISO);
        return emp.programations.find((p) => {
            if (p.overrides?.some((o) => o.date === dayISO)) return true;
            if (dayISO < p.start_date.slice(0, 10) || dayISO > p.end_date.slice(0, 10)) return false;
            if (!p.work_days || p.work_days.length === 0) return true;
            return p.work_days.includes(iwd);
        }) ?? null;
    };

    const getCalendarForDay = (prog: Programation, dayISO: string): Calendar =>
        prog.overrides?.find((o) => o.date === dayISO)?.calendar ?? prog.calendar;

    const getWorkPositionForDay = (prog: Programation, dayISO: string): WorkPosition | null => {
        const ov = prog.overrides?.find((o) => o.date === dayISO);
        if (ov && ov.work_position_id !== null) return null;
        return prog.work_position ?? null;
    };

    const getEffective = useCallback((emp: Employee, dayISO: string): { calendar: Calendar | null; isDescanso: boolean; workPosition: WorkPosition | null } => {
        const pending = pendingChanges.get(`${emp.uid}|${dayISO}`);
        if (pending !== undefined) {
            if (pending === 'descanso') return { calendar: null, isDescanso: true, workPosition: null };
            const wp = pending.positionId !== null ? (workPositions.find((p) => p.id === pending.positionId) ?? null) : null;
            return { calendar: calendars.find((c) => c.id === pending.calendarId) ?? null, isDescanso: false, workPosition: wp };
        }
        const prog = getProgramationForDay(emp, dayISO);
        if (!prog) return { calendar: null, isDescanso: false, workPosition: null };
        return { calendar: getCalendarForDay(prog, dayISO), isDescanso: false, workPosition: getWorkPositionForDay(prog, dayISO) };
    }, [pendingChanges, calendars, employees, workPositions]);

    const alerts = useMemo(() => {
        const result: { employee: string; message: string }[] = [];
        for (const emp of employees) {
            for (let i = 0; i < gridDays.length - 1; i++) {
                const d1 = gridDays[i].format('YYYY-MM-DD');
                const d2 = gridDays[i + 1].format('YYYY-MM-DD');
                const { calendar: c1, isDescanso: des1 } = getEffective(emp, d1);
                const { calendar: c2, isDescanso: des2 } = getEffective(emp, d2);
                if (des1 || des2 || !c1 || !c2 || !c1.hora_salida || !c2.hora_entrada) continue;
                const [sh, sm] = c1.hora_salida.split(':').map(Number);
                const [eh, em] = c2.hora_entrada.split(':').map(Number);
                if ((eh * 60 + em + 1440) - (sh * 60 + sm) < 660) {
                    result.push({ employee: emp.name, message: `Descanso menor a 11 h entre ${gridDays[i].format('ddd D')} y ${gridDays[i + 1].format('ddd D')}` });
                }
            }
        }
        return result;
    }, [employees, gridDays, getEffective]);

    const countPerDay = useMemo(() => {
        const counts: Record<string, number> = {};
        for (const day of gridDays) {
            const iso = day.format('YYYY-MM-DD');
            counts[iso] = employees.filter((e) => { const { calendar, isDescanso: d } = getEffective(e, iso); return calendar && !d; }).length;
        }
        return counts;
    }, [employees, gridDays, getEffective]);

    const filteredEmployees = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return employees;
        return employees.filter((e) => e.name.toLowerCase().includes(q));
    }, [employees, search]);

    const toggleDay = (wd: number) =>
        setSelectedDays((prev) => prev.includes(wd) ? prev.filter((d) => d !== wd) : [...prev, wd]);

    const toggleEmployee = (uid: string) =>
        setSelectedEmployees((prev) => { const n = new Set(prev); n.has(uid) ? n.delete(uid) : n.add(uid); return n; });

    const toggleAll = () =>
        setSelectedEmployees(
            filteredEmployees.every((e) => selectedEmployees.has(e.uid))
                ? new Set([...selectedEmployees].filter((uid) => !filteredEmployees.some((e) => e.uid === uid)))
                : new Set([...selectedEmployees, ...filteredEmployees.map((e) => e.uid)])
        );


    const visibleISOs = useMemo(() => new Set(gridDays.map((d) => d.format('YYYY-MM-DD'))), [gridKey]);
    const pendingOutsideWeek = useMemo(
        () => [...pendingChanges.keys()].filter((k) => !visibleISOs.has(k.split('|')[1])).length,
        [pendingChanges, visibleISOs],
    );

    /** Valor pendiente con lo elegido ahora (turno + puesto) o descanso. */
    const currentValue = (): PendingValue =>
        isDescanso ? 'descanso' : { calendarId: selectedCalendarId!, positionId: selectedPositionId === 'propio' ? null : selectedPositionId };

    /** Puesto que ocupa un empleado ese día (cambio pendiente o turno ya guardado), o null. */
    const positionOn = (emp: Employee, dayISO: string, pending: Map<string, PendingValue>): number | null => {
        const p = pending.get(`${emp.uid}|${dayISO}`);
        if (p !== undefined) return p === 'descanso' ? null : p.positionId;
        const prog = getProgramationForDay(emp, dayISO);
        if (!prog) return null;
        const ov = prog.overrides?.find((o) => o.date === dayISO);
        return ov ? ov.work_position_id : prog.work_position_id;
    };

    // Devuelve el nombre de quien ya ocupa el puesto elegido ese día (guardado o pendiente), o null.
    // Un puesto lo cubre una sola persona por día.
    const findPositionConflict = (uid: string, dayISO: string, pending: Map<string, PendingValue> = pendingChanges): string | null => {
        if (selectedPositionId === 'propio' || isDescanso) return null;
        for (const emp of employees) {
            if (emp.uid === uid) continue;
            if (positionOn(emp, dayISO, pending) === selectedPositionId) return emp.name;
        }
        return null;
    };

    // Con un puesto específico solo se puede aplicar a UNA persona (el puesto es de una sola).
    const positionNeedsSingle = selectedPositionId !== 'propio' && !isDescanso && selectedEmployees.size > 1;

    const applyMassive = () => {
        if ((!selectedCalendarId && !isDescanso) || selectedDays.length === 0 || selectedEmployees.size === 0) return;
        if (positionNeedsSingle) {
            notify('Un puesto lo cubre una sola persona por día. Selecciona una persona, o usa "Su puesto" para varias.');
            return;
        }
        const next = new Map(pendingChanges);
        const skipped: string[] = [];
        for (const uid of selectedEmployees) {
            for (const day of periodDays) {
                const iso = day.format('YYYY-MM-DD');
                if (!selectedDays.includes(isoWeekday(iso))) continue;
                const occupant = findPositionConflict(uid, iso, next);
                if (occupant) { skipped.push(`${day.format('ddd D')} (${occupant})`); continue; }
                next.set(`${uid}|${iso}`, currentValue());
            }
        }
        setPendingChanges(next);
        if (skipped.length > 0) {
            notify(`Puesto ya ocupado, no se asignó: ${skipped.slice(0, 4).join(', ')}${skipped.length > 4 ? ` y ${skipped.length - 4} más` : ''}.`);
        }
    };

    const applyToCell = (uid: string, dayISO: string) => {
        if (!selectedCalendarId && !isDescanso) return;
        const conflict = findPositionConflict(uid, dayISO);
        if (conflict) {
            setPositionConflict({ uid, dayISO, occupiedBy: conflict });
            return;
        }
        setPendingChanges((prev) => { const n = new Map(prev); n.set(`${uid}|${dayISO}`, currentValue()); return n; });
    };

    const confirmPositionConflict = () => {
        if (!positionConflict) return;
        const { uid, dayISO } = positionConflict;
        setPendingChanges((prev) => { const n = new Map(prev); n.set(`${uid}|${dayISO}`, currentValue()); return n; });
        setPositionConflict(null);
    };

    const saveChanges = async () => {
        if (pendingChanges.size === 0) return;
        setSaving(true);
        setStaffingIssues([]);

        type BatchEntry = { calendarId: number; positionId: number | null; uid: string; dates: string[] };
        const batchMap = new Map<string, BatchEntry>();
        for (const [key, val] of pendingChanges.entries()) {
            if (val === 'descanso') continue;
            const [uid, iso] = key.split('|');
            // Cada cambio lleva el turno y el puesto que se eligieron al aplicarlo.
            const mapKey = `${uid}::${val.calendarId}::${val.positionId ?? 'propio'}`;
            if (!batchMap.has(mapKey)) batchMap.set(mapKey, { calendarId: val.calendarId, positionId: val.positionId, uid, dates: [] });
            batchMap.get(mapKey)!.dates.push(iso);
        }
        // Un turno se guarda como rango (inicio–fin) + días de la semana. Para que eso sea exacto
        // cuando hay varias semanas, se parte por semana y se unen semanas seguidas con los
        // mismos días (p. ej. Lun–Vie las 4 semanas del mes = un solo registro).
        const entries: BatchEntry[] = [];
        for (const e of batchMap.values()) {
            const byWeek = new Map<string, string[]>();
            for (const iso of e.dates) {
                const d = dayjs(`${iso}T00:00:00`);
                const monday = d.subtract(isoWeekday(iso) - 1, 'day').format('YYYY-MM-DD');
                (byWeek.get(monday) ?? byWeek.set(monday, []).get(monday)!).push(iso);
            }
            const weeks = [...byWeek.entries()].sort(([a], [b]) => a.localeCompare(b));
            let current: { lastMonday: string; signature: string; dates: string[] } | null = null;
            for (const [monday, dates] of weeks) {
                const signature = dates.map((d) => isoWeekday(d)).sort().join(',');
                const consecutive = current && dayjs(`${current.lastMonday}T00:00:00`).add(7, 'day').format('YYYY-MM-DD') === monday;
                if (current && consecutive && current.signature === signature) {
                    current.dates.push(...dates);
                    current.lastMonday = monday;
                } else {
                    if (current) entries.push({ ...e, dates: current.dates });
                    current = { lastMonday: monday, signature, dates: [...dates] };
                }
            }
            if (current) entries.push({ ...e, dates: current.dates });
        }

        if (entries.length === 0) {
            setPendingChanges(new Map());
            notify('No hay turnos nuevos que guardar (solo descansos).');
            setSaving(false);
            return;
        }

        const batchesPayload = entries.map((e) => {
            const sortedDates = [...e.dates].sort();
            return {
                calendar_id: e.calendarId,
                start_date: sortedDates[0],
                end_date: sortedDates[sortedDates.length - 1],
                employees: [e.uid],
                work_days: sortedDates.map((d) => isoWeekday(d)),
            };
        });

        try {
            const res = await axios.post(route('programations.validateDraft'), {
                area_id: area.id,
                batches: batchesPayload,
            });
            if (res.data.issues?.length) {
                const blockers = (res.data.issues as StaffingIssue[]).filter((i) => i.kind !== 'fijo_hours');
                setStaffingIssues(res.data.issues);
                if (blockers.length > 0) {
                    setSaving(false);
                    return;
                }
            }
        } catch {
            notify('No se pudo validar la programación. Intenta de nuevo.');
            setSaving(false);
            return;
        }

        setSavingProgress({ done: 0, total: entries.length });
        let failed = 0;
        for (let i = 0; i < entries.length; i++) {
            const e = entries[i];
            const sortedDates = [...e.dates].sort();
            try {
                await axios.post(route('programationsStore'), {
                    area_id: area.id,
                    calendar_id: e.calendarId,
                    work_position_id: e.positionId,
                    start_date: sortedDates[0],
                    end_date: sortedDates[sortedDates.length - 1],
                    employees: [e.uid],
                    work_days: sortedDates.map((d) => isoWeekday(d)),
                });
            } catch { failed++; }
            setSavingProgress({ done: i + 1, total: entries.length });
        }

        setSavingProgress(null);
        setSaving(false);
        setPendingChanges(new Map());
        notify(failed > 0
            ? `[${area.nombre}] Se guardaron ${entries.length - failed} de ${entries.length} turnos. ${failed} fallaron.`
            : `✅ [${area.nombre}] Semana publicada correctamente`);
        if (failed < entries.length) setJustSaved(failed > 0 ? `Se guardaron ${entries.length - failed} de ${entries.length} turnos.` : 'Semana publicada.');
        await fetchEmployees();
    };

    const handleTemplateUpload = async (file: File) => {
        setUploadingTemplate(true);
        setTemplateResult(null);
        const formData = new FormData();
        formData.append('file', file);
        formData.append('year', String(exportYear));
        formData.append('month', String(exportMonth));
        try {
            const res = await axios.post(route('programations.uploadTemplate', area.id), formData);
            setTemplateResult({ type: 'success', message: res.data.message, hasDraft: true });
            fetchEmployees();
        } catch (err: unknown) {
            const axiosErr = err as { response?: { data?: { message?: string; errors?: string[] } } };
            setTemplateResult({
                type: 'error',
                message: axiosErr.response?.data?.message ?? 'No se pudo subir el archivo',
                errors: axiosErr.response?.data?.errors,
            });
        }
        setUploadingTemplate(false);
    };

    const confirmDraft = async () => {
        setConfirmingDraft(true);
        try {
            const res = await axios.post(route('programations.confirmTemplateDraft', area.id));
            notify(`✅ [${area.nombre}] ${res.data.message}`);
            setTemplateResult(null);
            setConfirmingDraft(false);
            // Lleva directo a "Ver programación" para revisar lo que se acaba de subir.
            onViewSchedule(area, exportYear, exportMonth);
            return;
        } catch {
            notify(`Error al confirmar la programación de ${area.nombre}`);
        }
        setConfirmingDraft(false);
    };

    const discardDraft = async () => {
        setConfirmingDraft(true);
        try {
            const res = await axios.post(route('programations.discardTemplateDraft', area.id));
            notify(`[${area.nombre}] ${res.data.message}`);
            setTemplateResult(null);
            fetchEmployees();
        } catch {
            notify(`Error al descartar el borrador de ${area.nombre}`);
        }
        setConfirmingDraft(false);
    };

    return (
        <div className="rounded-xl border border-gray-200 bg-white shadow-sm">
            {/* Cabecera del área */}
            <div
                className="flex items-center justify-between px-5 py-3 cursor-pointer select-none border-b border-gray-100 hover:bg-gray-50 transition"
                onClick={() => setCollapsed((v) => !v)}
            >
                <div className="flex items-center gap-3">
                    {collapsed ? <ChevronDown className="h-4 w-4 text-gray-400" /> : <ChevronUp className="h-4 w-4 text-gray-400" />}
                    <span className="text-sm font-bold text-gray-800">{area.nombre}</span>
                    {loading && <span className="text-xs text-gray-400">Cargando…</span>}
                    {!loading && !collapsed && (
                        <span className="text-xs text-gray-400">
                            {search ? `${filteredEmployees.length} de ${employees.length}` : employees.length} persona{employees.length !== 1 ? 's' : ''}
                        </span>
                    )}
                    {pendingChanges.size > 0 && (
                        <span className="rounded-full bg-[#2d6a2d] px-2 py-0.5 text-[10px] font-bold text-white">
                            {pendingChanges.size} pendiente{pendingChanges.size !== 1 ? 's' : ''}
                        </span>
                    )}
                    {alerts.length > 0 && (
                        <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-600">
                            {alerts.length} alerta{alerts.length !== 1 ? 's' : ''}
                        </span>
                    )}
                </div>
                <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                    {/* Buscador con autocomplete */}
                    <div className="relative" ref={searchContainerRef}>
                        <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400 pointer-events-none" />
                        <input
                            type="text"
                            value={search}
                            onChange={(e) => { setSearch(e.target.value); setShowSuggestions(true); }}
                            onFocus={() => setShowSuggestions(true)}
                            placeholder="Buscar persona…"
                            className="rounded-lg border border-gray-200 py-1.5 pl-7 pr-3 text-xs text-gray-700 placeholder-gray-400 focus:border-[#2d6a2d] focus:outline-none w-44"
                        />
                        {search && (
                            <button onClick={() => { setSearch(''); setShowSuggestions(false); }} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                                <X className="h-3 w-3" />
                            </button>
                        )}
                        {showSuggestions && search.trim() && filteredEmployees.length > 0 && filteredEmployees.length < employees.length && (
                            <ul className="absolute left-0 top-full z-50 mt-1 w-56 rounded-lg border border-gray-200 bg-white shadow-lg max-h-48 overflow-y-auto">
                                {filteredEmployees.slice(0, 8).map((e) => (
                                    <li
                                        key={e.uid}
                                        onMouseDown={(ev) => { ev.preventDefault(); setSearch(e.name); setShowSuggestions(false); }}
                                        className="cursor-pointer px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-100"
                                    >
                                        {e.name}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                    {pendingChanges.size > 0 && canCreate && (
                        <button
                            onClick={saveChanges}
                            disabled={saving}
                            className="flex items-center gap-1.5 rounded-lg bg-[#2d6a2d] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1e4d1e] disabled:opacity-60"
                        >
                            <Send className="h-3.5 w-3.5" />
                            {saving
                                ? savingProgress
                                    ? `Guardando ${savingProgress.done}/${savingProgress.total}…`
                                    : 'Validando…'
                                : `Publicar (${pendingChanges.size})`}
                        </button>
                    )}
                    {canCreate && (
                        <>
                            <a
                                href={route('programations.downloadTemplate', period === 'mes'
                                    ? { area: area.id, year: periodMonthRef.year(), month: periodMonthRef.month() + 1 }
                                    : { area: area.id, start_date: weekStart, days: Number(period) * 7 })}
                                title="Descarga una plantilla Excel en blanco para esta área"
                                className="flex items-center gap-1 rounded border border-[#a81c24] px-2 py-1 text-[10px] font-semibold text-[#a81c24] hover:bg-[#a81c24] hover:text-white"
                                onClick={(e) => e.stopPropagation()}
                            >
                                <FileSpreadsheet className="h-3 w-3" /> Plantilla
                            </a>
                            <label
                                className={`flex items-center gap-1 rounded border px-2 py-1 text-[10px] font-semibold ${uploadingTemplate ? 'cursor-not-allowed border-gray-300 text-gray-400' : 'cursor-pointer border-[#a81c24] text-[#a81c24] hover:bg-[#a81c24] hover:text-white'}`}
                                onClick={(e) => e.stopPropagation()}
                            >
                                <Upload className="h-3 w-3" /> {uploadingTemplate ? 'Subiendo…' : 'Importar'}
                                <input
                                    type="file"
                                    accept=".xlsx"
                                    className="hidden"
                                    disabled={uploadingTemplate}
                                    onChange={(e) => { const f = e.target.files?.[0]; if (f) handleTemplateUpload(f); e.target.value = ''; }}
                                />
                            </label>
                        </>
                    )}
                </div>
            </div>
            {justSaved && (
                <div className="mx-5 mt-2 flex items-center gap-3 rounded-lg border border-[#5e7a15]/30 bg-[#f4faea] px-3 py-2 text-xs text-[#5e7a15]">
                    <span className="flex-1 font-semibold">{justSaved}</span>
                    <button
                        type="button"
                        onClick={() => onViewSchedule(area, exportYear, exportMonth)}
                        className="flex items-center gap-1 rounded bg-[#5e7a15] px-2.5 py-1 font-semibold text-white hover:bg-[#4a6110]"
                    >
                        <Calendar className="h-3.5 w-3.5" /> Ver programación
                    </button>
                    <button type="button" onClick={() => setJustSaved(null)} title="Cerrar" className="text-[#5e7a15]/60 hover:text-[#5e7a15]">
                        <X className="h-3.5 w-3.5" />
                    </button>
                </div>
            )}
            {templateResult && (
                <div className={`mx-5 mt-2 rounded border p-3 text-xs ${templateResult.type === 'success' ? 'border-[#5e7a15] bg-[#f4faea] text-[#5e7a15]' : 'border-[#a81c24] bg-[#fdf0f0] text-[#a81c24]'}`}>
                    <p className="font-semibold">{templateResult.message}</p>
                    {templateResult.errors && templateResult.errors.length > 0 && (
                        <ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-4 space-y-0.5">
                            {templateResult.errors.map((err, i) => <li key={i}>{err}</li>)}
                        </ul>
                    )}
                    {templateResult.hasDraft && (
                        <div className="mt-3 flex items-center gap-2">
                            <p className="text-xs text-gray-600 font-medium">Las programaciones se crearon como borrador. ¿Confirmar o descartar?</p>
                            <button
                                type="button"
                                disabled={confirmingDraft}
                                onClick={discardDraft}
                                className="rounded border border-gray-300 px-3 py-1 text-xs font-semibold text-gray-600 hover:bg-gray-50 disabled:opacity-40"
                            >
                                Descartar
                            </button>
                            <button
                                type="button"
                                disabled={confirmingDraft}
                                onClick={confirmDraft}
                                className="rounded bg-[#95c020] px-3 py-1 text-xs font-bold text-white hover:bg-[#7ea019] disabled:opacity-40"
                            >
                                {confirmingDraft ? 'Procesando…' : 'Confirmar programación'}
                            </button>
                        </div>
                    )}
                </div>
            )}

            {!collapsed && (
                <div className="p-5">
                    {/* Paso 1 + 2 */}
                    {canCreate && (
                        <div className="mb-4 rounded-xl border border-gray-100 bg-gray-50 p-4">
                            <div className="flex flex-wrap items-start gap-8">
                                <div>
                                    <p className="mb-2 text-[11px] font-bold tracking-wide text-gray-400 uppercase">1 · Elige turno y puesto</p>
                                    <div className="mb-2 flex flex-wrap gap-1.5">
                                        {calendars.map((cal) => (
                                            <button
                                                key={cal.id}
                                                onClick={() => { setSelectedCalendarId(cal.id); setIsDescanso(false); }}
                                                className={shiftBtnClass(cal, selectedCalendarId === cal.id && !isDescanso)}
                                            >
                                                <span className={`h-2.5 w-2.5 rounded-full ${shiftDotColor(cal)}`} />
                                                {shiftLabel(cal)}
                                            </button>
                                        ))}
                                        <button
                                            onClick={() => { setIsDescanso(true); setSelectedCalendarId(null); }}
                                            className={shiftBtnClass(null, isDescanso)}
                                        >
                                            <span className="h-2.5 w-2.5 rounded-full bg-gray-500" />
                                            Descanso
                                        </button>
                                    </div>
                                    {workPositions.length > 0 && (
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="text-xs font-semibold text-gray-500">Puesto</span>
                                            <button
                                                onClick={() => setSelectedPositionId('propio')}
                                                className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${selectedPositionId === 'propio' ? 'border-[#2d6a2d] bg-[#e8f4e8] text-[#2d6a2d]' : 'border-gray-200 bg-white text-gray-600 hover:border-[#2d6a2d]'}`}
                                            >
                                                Su puesto
                                            </button>
                                            {workPositions.map((wp) => (
                                                <button
                                                    key={wp.id}
                                                    onClick={() => setSelectedPositionId(wp.id)}
                                                    className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${selectedPositionId === wp.id ? 'border-[#2d6a2d] bg-[#e8f4e8] text-[#2d6a2d]' : 'border-gray-200 bg-white text-gray-600 hover:border-[#2d6a2d]'}`}
                                                >
                                                    {wp.name}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                                <div>
                                    <p className="mb-2 text-[11px] font-bold tracking-wide text-gray-400 uppercase">2 · Días y personas</p>
                                    <div className="mb-2 flex gap-1.5">
                                        {[1, 2, 3, 4, 5, 6, 7].map((wd) => (
                                            <button
                                                key={wd}
                                                onClick={() => toggleDay(wd)}
                                                className={`w-10 rounded-lg border py-1.5 text-xs font-semibold transition ${selectedDays.includes(wd) ? 'border-[#2d6a2d] bg-[#2d6a2d] text-white' : 'border-gray-200 bg-white text-gray-600 hover:border-[#2d6a2d]'}`}
                                            >
                                                {WEEKDAY_LABELS[wd]}
                                            </button>
                                        ))}
                                    </div>
                                    <div className="mb-2 flex flex-wrap items-center gap-1.5">
                                        <span className="mr-1 text-[11px] font-semibold text-gray-500">Aplicar en</span>
                                        {PERIOD_OPTIONS.map((opt) => (
                                            <button
                                                key={opt.value}
                                                onClick={() => setPeriod(opt.value)}
                                                className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${period === opt.value ? 'border-[#2d6a2d] bg-[#2d6a2d] text-white' : 'border-gray-200 bg-white text-gray-600 hover:border-[#2d6a2d]'}`}
                                            >
                                                {opt.value === 'mes' ? `Mes de ${periodMonthRef.format('MMMM')}` : opt.label}
                                            </button>
                                        ))}
                                    </div>
                                    {period !== '1' && (
                                        <p className="mb-2 text-[11px] text-gray-500">
                                            Del {periodDays[0].format('D MMM')} al {periodDays[periodDays.length - 1].format('D MMM')} · los días marcados de cada semana.
                                        </p>
                                    )}
                                    <button
                                        onClick={applyMassive}
                                        disabled={(!selectedCalendarId && !isDescanso) || selectedDays.length === 0 || selectedEmployees.size === 0 || positionNeedsSingle}
                                        className="rounded-lg bg-[#2d6a2d] px-4 py-2 text-xs font-bold text-white shadow hover:bg-[#1e4d1e] disabled:cursor-not-allowed disabled:opacity-40"
                                    >
                                        Aplicar a {selectedEmployees.size} seleccionado{selectedEmployees.size !== 1 ? 's' : ''}
                                    </button>
                                    {positionNeedsSingle && (
                                        <p className="mt-2 text-[11px] text-amber-700">
                                            Un puesto lo cubre una sola persona por día: deja seleccionada solo una persona, o elige "Su puesto" para asignar a varias.
                                        </p>
                                    )}
                                </div>
                                {pendingChanges.size > 0 && (
                                    <div className="rounded-xl border border-[#2d6a2d]/30 bg-[#e8f4e8] p-3">
                                        <p className="mb-0.5 text-xs font-bold text-[#2d6a2d]">{pendingChanges.size} cambio{pendingChanges.size !== 1 ? 's' : ''} sin guardar</p>
                                        {pendingOutsideWeek > 0 && (
                                            <p className="mb-0.5 text-[11px] text-[#2d6a2d]/80">{pendingOutsideWeek} fuera de los días que ves · se guardan al publicar (no cambies de semana antes).</p>
                                        )}
                                        <button onClick={() => setPendingChanges(new Map())} className="text-[11px] text-red-500 underline hover:text-red-700">
                                            Descartar
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Tabla semana */}
                    <div className="overflow-x-auto rounded-xl border border-gray-200">
                        <table className={`border-separate border-spacing-0 text-sm ${isWideGrid ? '' : 'w-full'}`}>
                            <thead>
                                <tr>
                                    <th className="sticky left-0 z-20 w-[220px] border-b border-r border-gray-100 bg-gray-50 px-4 py-3 text-left">
                                        {canCreate ? (
                                            <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-gray-500 uppercase">
                                                <input
                                                    type="checkbox"
                                                    checked={filteredEmployees.length > 0 && filteredEmployees.every((e) => selectedEmployees.has(e.uid))}
                                                    onChange={toggleAll}
                                                    className="h-4 w-4 rounded border-gray-300 accent-[#2d6a2d]"
                                                />
                                                Persona
                                            </label>
                                        ) : (
                                            <span className="text-xs font-bold text-gray-500 uppercase">Persona</span>
                                        )}
                                    </th>
                                    {gridDays.map((day) => {
                                        const iso = day.format('YYYY-MM-DD');
                                        const isWe = isoWeekday(iso) >= 6;
                                        const weekEdge = isWideGrid && isoWeekday(iso) === 1;
                                        return (
                                            <th key={iso} className={`${isWideGrid ? 'min-w-[92px]' : 'w-[130px]'} border-b border-gray-100 px-2 py-3 text-center ${isWe ? 'bg-gray-100' : 'bg-gray-50'} ${weekEdge ? 'border-l-2 border-l-gray-300' : ''}`}>
                                                <div className="text-[11px] font-semibold text-gray-400">{WEEKDAY_LABELS[isoWeekday(iso)]}</div>
                                                <div className="mt-0.5 text-sm font-bold text-gray-700">{day.format('D')}</div>
                                                {isWideGrid && (day.date() === 1 || iso === gridDays[0].format('YYYY-MM-DD')) && (
                                                    <div className="text-[10px] font-medium text-gray-400 capitalize">{day.format('MMM')}</div>
                                                )}
                                            </th>
                                        );
                                    })}
                                </tr>
                            </thead>
                            <tbody>
                                {loading && (
                                    <tr><td colSpan={gridDays.length + 1} className="py-10 text-center text-sm text-gray-400">Cargando…</td></tr>
                                )}
                                {!loading && employees.length === 0 && (
                                    <tr><td colSpan={gridDays.length + 1} className="py-6 text-center text-sm text-gray-400">No hay empleados activos en tus áreas.</td></tr>
                                )}
                                {!loading && employees.length > 0 && filteredEmployees.length === 0 && (
                                    <tr><td colSpan={gridDays.length + 1} className="py-6 text-center text-sm text-gray-400">Sin resultados para "<span className="font-semibold">{search}</span>".</td></tr>
                                )}
                                {filteredEmployees.map((emp) => (
                                    <tr key={emp.uid} className={`transition ${selectedEmployees.has(emp.uid) ? 'bg-[#f0f7f0]' : 'hover:bg-gray-50/70'}`}>
                                        <td className="sticky left-0 z-10 border-b border-r border-gray-100 bg-inherit px-4 py-2.5">
                                            {canCreate ? (
                                                <label className="flex cursor-pointer items-center gap-2.5">
                                                    <input type="checkbox" checked={selectedEmployees.has(emp.uid)} onChange={() => toggleEmployee(emp.uid)} className="h-4 w-4 rounded border-gray-300 accent-[#2d6a2d]" />
                                                    <span className="min-w-0">
                                                        <span className="block truncate text-sm font-semibold text-gray-800">{emp.name}</span>
                                                        {emp.area_id !== area.id && (
                                                            <span className="block truncate text-[11px] text-gray-400">{areaNames[emp.area_id] ?? 'Otra área'}</span>
                                                        )}
                                                    </span>
                                                </label>
                                            ) : (
                                                <span className="min-w-0">
                                                    <span className="block truncate text-sm font-semibold text-gray-800">{emp.name}</span>
                                                    {emp.area_id !== area.id && (
                                                        <span className="block truncate text-[11px] text-gray-400">{areaNames[emp.area_id] ?? 'Otra área'}</span>
                                                    )}
                                                </span>
                                            )}
                                        </td>
                                        {gridDays.map((day) => {
                                            const iso = day.format('YYYY-MM-DD');
                                            const { calendar, isDescanso: des, workPosition } = getEffective(emp, iso);
                                            const isPending = pendingChanges.has(`${emp.uid}|${iso}`);
                                            const isWe = isoWeekday(iso) >= 6;
                                            const clickable = canCreate && (!!selectedCalendarId || isDescanso);
                                            return (
                                                <td
                                                    key={iso}
                                                    onClick={() => clickable && applyToCell(emp.uid, iso)}
                                                    className={`border-b border-gray-100 px-2 py-2 text-center ${isWe ? 'bg-gray-50' : ''} ${clickable ? 'cursor-pointer' : ''} ${isWideGrid && isoWeekday(iso) === 1 ? 'border-l-2 border-l-gray-300' : ''}`}
                                                >
                                                    {des ? (
                                                        <span className={`inline-block rounded-lg px-2 py-1 text-xs font-semibold bg-gray-100 text-gray-500 ${isPending ? 'ring-2 ring-offset-1 ring-gray-400' : ''}`}>
                                                            Descanso
                                                        </span>
                                                    ) : calendar ? (
                                                        <div className={`inline-block rounded-lg px-2 py-1 text-xs font-semibold leading-tight ${shiftColorClass(calendar)} ${isPending ? 'ring-2 ring-offset-1 ring-[#2d6a2d]' : ''}`}>
                                                            <div>{shiftLabel(calendar)}</div>
                                                            {workPosition && (
                                                                <div className="mt-0.5 truncate text-[9px] font-medium opacity-70" title={workPosition.name}>
                                                                    {workPosition.name}
                                                                </div>
                                                            )}
                                                        </div>
                                                    ) : (
                                                        <span className="text-[11px] text-gray-200">—</span>
                                                    )}
                                                </td>
                                            );
                                        })}
                                    </tr>
                                ))}
                                {employees.length > 0 && (
                                    <tr className="bg-gray-50">
                                        <td className="sticky left-0 border-t border-gray-200 bg-gray-50 px-4 py-2 text-xs font-bold text-gray-500">En turno</td>
                                        {gridDays.map((day) => {
                                            const iso = day.format('YYYY-MM-DD');
                                            const count = countPerDay[iso] ?? 0;
                                            const total = employees.length;
                                            return (
                                                <td key={iso} className={`border-t border-gray-200 px-2 py-2 text-center text-xs font-bold ${count / total < 0.6 ? 'text-red-500' : 'text-gray-600'}`}>
                                                    {count}/{total}
                                                </td>
                                            );
                                        })}
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>

                    {/* Alertas inline */}
                    {alerts.length > 0 && (
                        <div className="mt-3 space-y-1.5">
                            {alerts.map((a, i) => (
                                <div key={i} className="rounded-lg bg-red-50 px-3 py-2">
                                    <div className="flex items-start gap-1.5">
                                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-500" />
                                        <div>
                                            <span className="text-xs font-bold text-red-700">{a.employee}</span>
                                            <span className="ml-2 text-[11px] text-red-500">{a.message}</span>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}

                    {/* Panel de issues de contrato */}
                    {staffingIssues.length > 0 && (
                        <div ref={issuesPanelRef} className="mt-4 scroll-mt-6">
                            <StaffingIssuesPanel
                                issues={staffingIssues}
                                onClose={() => setStaffingIssues([])}
                                warningOnly={staffingIssues.every((i) => i.kind === 'fijo_hours')}
                            />
                        </div>
                    )}

                    {/* Progreso de guardado */}
                    {savingProgress && (
                        <div className="mt-3 rounded-xl border border-gray-200 bg-white p-3">
                            <p className="mb-2 text-xs font-semibold text-gray-700">Guardando {savingProgress.done}/{savingProgress.total}…</p>
                            <div className="h-2 overflow-hidden rounded-full bg-gray-100">
                                <div
                                    className="h-full rounded-full bg-[#2d6a2d] transition-all"
                                    style={{ width: `${(savingProgress.done / savingProgress.total) * 100}%` }}
                                />
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* Modal advertencia puesto ocupado */}
            {positionConflict && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
                    <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-2xl">
                        <div className="mb-4 flex items-start gap-3">
                            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
                            <div>
                                <p className="font-bold text-gray-900">Puesto ya ocupado</p>
                                <p className="mt-1 text-sm text-gray-600">
                                    <span className="font-semibold text-gray-800">{positionConflict.occupiedBy}</span> ya está asignado a este puesto ese día. ¿Desea reemplazarlo?
                                </p>
                            </div>
                        </div>
                        <div className="flex justify-end gap-2">
                            <button onClick={() => setPositionConflict(null)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-600 hover:bg-gray-50">
                                Cancelar
                            </button>
                            <button onClick={confirmPositionConflict} className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-bold text-white hover:bg-amber-600">
                                Reemplazar
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

/* ==================== PANEL PERSONAL DISPONIBLE ==================== */

/** ¿El empleado tiene algún turno programado ese día? */
function hasShiftOn(emp: Employee, iso: string): boolean {
    const iwd = isoWeekday(iso);
    return emp.programations.some((p) => {
        if (p.overrides?.some((o) => o.date === iso)) return true;
        if (iso < p.start_date.slice(0, 10) || iso > p.end_date.slice(0, 10)) return false;
        if (!p.work_days || p.work_days.length === 0) return true;
        return p.work_days.includes(iwd);
    });
}

function isTemporal(emp: Employee): boolean {
    return emp.contrato?.name?.toLowerCase().includes('temporal') ?? false;
}

function AvailableStaffPanel({ areas, weekDays, weekStart }: { areas: Area[]; weekDays: dayjs.Dayjs[]; weekStart: string }) {
    const [data, setData] = useState<Record<number, Employee[]>>({});
    const [loading, setLoading] = useState(false);
    const [selectedDay, setSelectedDay] = useState<string>(weekDays[0]?.format('YYYY-MM-DD') ?? '');
    const [search, setSearch] = useState('');
    const [openAreas, setOpenAreas] = useState<Set<number>>(new Set());
    // El panel se puede ocultar para dar más espacio a la tabla; se recuerda entre visitas.
    const [hidden, setHidden] = useState<boolean>(() => localStorage.getItem('turnos.availablePanelHidden') === '1');
    useEffect(() => { localStorage.setItem('turnos.availablePanelHidden', hidden ? '1' : '0'); }, [hidden]);

    // Una semana puede cruzar dos meses: se piden ambos y se unen los turnos por empleado.
    const months = useMemo(() => {
        const keys = new Map<string, { year: number; month: number }>();
        for (const d of weekDays) keys.set(d.format('YYYY-MM'), { year: d.year(), month: d.month() + 1 });
        return [...keys.values()];
    }, [weekStart]);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        Promise.all(
            areas.map(async (a) => {
                const responses = await Promise.all(
                    months.map((m) =>
                        axios.get(route('programations.dinamicDetails', a.id), { params: { ...m, include_pool: 1 } })
                            .then((r) => (r.data.employees ?? []) as Employee[])
                            .catch(() => [] as Employee[]),
                    ),
                );
                return responses.flat();
            }),
        ).then((results) => {
            if (cancelled) return;
            // Cada respuesta trae el personal de todas las áreas: se une por persona (con todos
            // sus turnos) y se agrupa por su área de origen, para que nadie salga repetido.
            const byUid = new Map<string, Employee>();
            for (const emp of results.flat()) {
                const prev = byUid.get(emp.uid);
                byUid.set(emp.uid, prev ? { ...prev, programations: [...prev.programations, ...emp.programations] } : emp);
            }
            const map: Record<number, Employee[]> = {};
            for (const emp of byUid.values()) (map[emp.area_id] ??= []).push(emp);
            setData(map);
            setLoading(false);
        });
        return () => { cancelled = true; };
    }, [weekStart, areas.map((a) => a.id).join(',')]);

    useEffect(() => {
        if (!weekDays.some((d) => d.format('YYYY-MM-DD') === selectedDay)) {
            const today = dayjs().format('YYYY-MM-DD');
            const inWeek = weekDays.some((d) => d.format('YYYY-MM-DD') === today);
            setSelectedDay(inWeek ? today : weekDays[0]?.format('YYYY-MM-DD') ?? '');
        }
    }, [weekStart]);

    // Personas únicas sin turno por día (contador bajo cada día).
    const countByDay = useMemo(() => {
        const out: Record<string, number> = {};
        for (const d of weekDays) {
            const iso = d.format('YYYY-MM-DD');
            const uids = new Set<string>();
            for (const a of areas) for (const emp of data[a.id] ?? []) if (!hasShiftOn(emp, iso)) uids.add(emp.uid);
            out[iso] = uids.size;
        }
        return out;
    }, [data, weekStart, areas]);

    const term = search.trim().toLowerCase();

    const groups = useMemo(() => {
        return areas
            .map((area) => ({
                area,
                available: (data[area.id] ?? [])
                    .filter((emp) => !hasShiftOn(emp, selectedDay))
                    .filter((emp) => !term || emp.name.toLowerCase().includes(term))
                    .sort((a, b) => a.name.localeCompare(b.name)),
            }))
            .filter((g) => g.available.length > 0)
            .sort((a, b) => a.area.nombre.localeCompare(b.area.nombre));
    }, [data, selectedDay, areas, term]);

    const toggleArea = (id: number) =>
        setOpenAreas((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });

    const allOpen = groups.length > 0 && groups.every((g) => openAreas.has(g.area.id));
    const total = countByDay[selectedDay] ?? 0;

    // Panel oculto: solo una pestaña delgada para volver a abrirlo.
    if (hidden) {
        return (
            <button
                onClick={() => setHidden(false)}
                title="Mostrar personal disponible"
                className="flex w-10 shrink-0 flex-col items-center gap-2 border-l border-gray-200 bg-white pt-4 text-gray-500 hover:bg-gray-50 hover:text-[#a81c24]"
            >
                <Users className="h-4 w-4" />
                <span className="text-xs font-bold">{loading ? '…' : total}</span>
                <span className="text-[11px] font-semibold [writing-mode:vertical-rl]">Disponibles</span>
            </button>
        );
    }

    return (
        <aside className="flex w-80 shrink-0 flex-col border-l border-gray-200 bg-white">
            {/* Encabezado */}
            <div className="flex items-start justify-between px-5 pt-4 pb-3">
                <div>
                    <p className="text-sm font-semibold text-gray-900">Personal disponible</p>
                    <p className="mt-0.5 text-xs text-gray-500 capitalize">
                        {dayjs(`${selectedDay}T00:00:00`).format('dddd D [de] MMMM')}
                    </p>
                </div>
                <button onClick={() => setHidden(true)} title="Ocultar panel" className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600">
                    <ChevronRight className="h-4 w-4" />
                </button>
            </div>

            {/* Días: número de personas libres debajo */}
            <div className="grid grid-cols-7 gap-1 px-4">
                {weekDays.map((d) => {
                    const iso = d.format('YYYY-MM-DD');
                    const active = selectedDay === iso;
                    return (
                        <button
                            key={iso}
                            onClick={() => setSelectedDay(iso)}
                            className={`rounded-lg py-1.5 text-center transition ${active ? 'bg-[#a81c24] text-white' : 'text-gray-500 hover:bg-gray-100'}`}
                        >
                            <div className="text-[10px] font-medium">{WEEKDAY_LABELS[isoWeekday(iso)].charAt(0)}</div>
                            <div className="text-sm font-semibold leading-tight">{d.format('D')}</div>
                            <div className={`text-[10px] ${active ? 'text-white/80' : 'text-gray-400'}`}>{loading ? '·' : countByDay[iso] ?? 0}</div>
                        </button>
                    );
                })}
            </div>

            {/* Total + búsqueda */}
            <div className="px-5 pt-4 pb-3">
                <p className="text-2xl font-bold text-gray-900">
                    {loading ? '…' : total} <span className="text-sm font-normal text-gray-500">sin turno</span>
                </p>
                <div className="relative mt-3">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
                    <input
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Buscar persona…"
                        className="w-full rounded-lg border border-gray-200 py-1.5 pl-8 pr-3 text-sm text-gray-700 placeholder-gray-400 focus:border-[#a81c24] focus:outline-none"
                    />
                </div>
            </div>

            {/* Áreas plegables */}
            <div className="flex items-center justify-between border-t border-gray-100 px-5 py-2">
                <span className="text-[11px] font-semibold tracking-wide text-gray-400 uppercase">Por área</span>
                {groups.length > 0 && (
                    <button
                        onClick={() => setOpenAreas(allOpen ? new Set() : new Set(groups.map((g) => g.area.id)))}
                        className="text-[11px] font-medium text-gray-500 hover:text-[#a81c24]"
                    >
                        {allOpen ? 'Contraer todo' : 'Expandir todo'}
                    </button>
                )}
            </div>
            <div className="flex-1 overflow-y-auto pb-4">
                {loading && <p className="px-5 py-6 text-center text-xs text-gray-400">Cargando…</p>}
                {!loading && groups.length === 0 && (
                    <p className="px-5 py-6 text-center text-xs text-gray-400">
                        {term ? 'Nadie con ese nombre está libre.' : 'Todos tienen turno este día.'}
                    </p>
                )}
                {!loading && groups.map(({ area, available }) => {
                    const open = openAreas.has(area.id) || !!term;
                    return (
                        <div key={area.id}>
                            <button
                                onClick={() => toggleArea(area.id)}
                                className="flex w-full items-center gap-2 px-5 py-2 text-left hover:bg-gray-50"
                            >
                                <ChevronRight className={`h-3.5 w-3.5 shrink-0 text-gray-400 transition-transform ${open ? 'rotate-90' : ''}`} />
                                <span className="flex-1 truncate text-sm text-gray-700">{area.nombre}</span>
                                <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-600">{available.length}</span>
                            </button>
                            {open && (
                                <ul className="pb-2 pl-11 pr-5">
                                    {available.map((emp) => (
                                        <li key={emp.uid} className="flex items-center gap-2 py-1 text-[13px] text-gray-600">
                                            <span
                                                title={emp.contrato?.name ?? 'Sin contrato'}
                                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${!emp.contrato ? 'bg-gray-300' : isTemporal(emp) ? 'bg-amber-400' : 'bg-[#95c020]'}`}
                                            />
                                            <span className="truncate">{emp.name}</span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    );
                })}
            </div>

            {/* Leyenda */}
            <div className="flex items-center gap-4 border-t border-gray-100 px-5 py-2.5 text-[11px] text-gray-500">
                <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-[#95c020]" /> Fijo</span>
                <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-amber-400" /> Temporal</span>
            </div>
        </aside>
    );
}

/* ==================== COMPONENTE PRINCIPAL ==================== */

export default function TurnosMasivos() {
    const { auth, allAreas } = usePage().props as any;

    const isAdmin: boolean        = auth?.user?.roles?.includes('admin') ?? false;
    const isCoordinator: boolean  = auth?.user?.roles?.includes('coordinator') ?? false;
    const isAuxTh: boolean        = auth?.user?.roles?.includes('aux_admin_th') || auth?.user?.roles?.includes('aux_th') || false;
    const isAdminNomina: boolean  = auth?.user?.roles?.includes('admin_nomina') ?? false;
    const coordinatorAreas: Area[] = auth?.user?.coordinator_areas ?? [];
    const isMultiAreaCoord = isCoordinator && coordinatorAreas.length > 1;
    const canCreate: boolean      = auth?.user?.permissions?.includes('programaciones.crear') ?? false;
    const canExportAll: boolean   = isAdmin || isAuxTh || isAdminNomina || isCoordinator;

    const areas: Area[] = useMemo(() => {
        if (isAdmin || isAuxTh || isAdminNomina) return (allAreas as Area[]) ?? [];
        if (isMultiAreaCoord) return coordinatorAreas;
        if (isCoordinator && coordinatorAreas.length === 1) return coordinatorAreas;
        const areaId: number | null = auth?.user?.area_id ?? null;
        if (areaId) return [{ id: areaId, nombre: auth?.user?.area_name ?? 'Mi área', scheduling_mode: auth?.user?.area_scheduling_mode, grupo: auth?.user?.area_grupo ?? null }];
        return [];
    }, [isAdmin, isAuxTh, isAdminNomina, isCoordinator, isMultiAreaCoord, coordinatorAreas, allAreas, auth]);

    const [weekStart, setWeekStart] = useState<string>(() => {
        const today = dayjs();
        const daysFromMonday = today.day() === 0 ? 6 : today.day() - 1;
        return today.subtract(daysFromMonday, 'day').format('YYYY-MM-DD');
    });

    const weekDays = useMemo(
        () => Array.from({ length: 7 }, (_, i) => dayjs(`${weekStart}T00:00:00`).add(i, 'day')),
        [weekStart],
    );

    const prevWeek = () => setWeekStart(dayjs(`${weekStart}T00:00:00`).subtract(7, 'day').format('YYYY-MM-DD'));
    const nextWeek = () => setWeekStart(dayjs(`${weekStart}T00:00:00`).add(7, 'day').format('YYYY-MM-DD'));

    const weekLabel = useMemo(() => {
        const s = dayjs(`${weekStart}T00:00:00`);
        return `Semana ${s.format('D MMM')} – ${s.add(6, 'day').format('D MMM')}`;
    }, [weekStart]);

    const exportYear  = dayjs(`${weekStart}T00:00:00`).year();
    const exportMonth = dayjs(`${weekStart}T00:00:00`).month() + 1;

    const [allAreasYear, setAllAreasYear]   = useState(dayjs().year());
    const [allAreasMonth, setAllAreasMonth] = useState(dayjs().month() + 1);

    // Track pending changes per area for the global counter
    const [pendingPerArea, setPendingPerArea] = useState<Map<number, number>>(new Map());
    const totalPending = useMemo(() => [...pendingPerArea.values()].reduce((a, b) => a + b, 0), [pendingPerArea]);

    const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
    const toggleGroup = (g: string) =>
        setCollapsedGroups((prev) => { const n = new Set(prev); n.has(g) ? n.delete(g) : n.add(g); return n; });

    // Estado de plantilla por grupo: grupo → { uploading, confirming, result }
    const [groupTemplateState, setGroupTemplateState] = useState<Record<string, {
        uploading: boolean;
        confirming: boolean;
        result: { type: 'success' | 'error'; message: string; errors?: string[]; hasDraft?: boolean; viewable?: boolean } | null;
    }>>({});

    const getGroupState = (grupo: string) => groupTemplateState[grupo] ?? { uploading: false, confirming: false, result: null };

    const setGroupState = (grupo: string, patch: Partial<typeof groupTemplateState[string]>) =>
        setGroupTemplateState((prev) => ({ ...prev, [grupo]: { ...getGroupState(grupo), ...patch } }));

    const handleGroupTemplateUpload = async (grupo: string, file: File) => {
        setGroupState(grupo, { uploading: true, result: null });
        const formData = new FormData();
        formData.append('file', file);
        formData.append('year', String(exportYear));
        formData.append('month', String(exportMonth));
        try {
            const res = await axios.post(route('programations.uploadGroupTemplate', grupo), formData);
            setGroupState(grupo, { uploading: false, result: { type: 'success', message: res.data.message, hasDraft: true } });
            setRefreshKey((k) => k + 1);
        } catch (err: unknown) {
            const axiosErr = err as { response?: { data?: { message?: string; errors?: string[] } } };
            setGroupState(grupo, {
                uploading: false,
                result: {
                    type: 'error',
                    message: axiosErr.response?.data?.message ?? 'No se pudo subir el archivo',
                    errors: axiosErr.response?.data?.errors,
                },
            });
        }
    };

    const handleGroupConfirm = async (grupo: string) => {
        setGroupState(grupo, { confirming: true });
        try {
            const res = await axios.post(route('programations.confirmGroupDraft', grupo));
            notify(`✅ [${grupo}] ${res.data.message}`);
            setGroupState(grupo, { confirming: false, result: null });
            setRefreshKey((k) => k + 1);
            // Lleva directo a "Ver programación" (todas las áreas) para revisar lo subido.
            viewSchedule(null, exportYear, exportMonth);
        } catch {
            notify(`Error al confirmar la programación del grupo ${grupo}`);
            setGroupState(grupo, { confirming: false });
        }
    };

    const handleGroupDiscard = async (grupo: string) => {
        setGroupState(grupo, { confirming: true });
        try {
            const res = await axios.post(route('programations.discardGroupDraft', grupo));
            notify(`[${grupo}] ${res.data.message}`);
            setGroupState(grupo, { confirming: false, result: null });
            setRefreshKey((k) => k + 1);
        } catch {
            notify(`Error al descartar el borrador del grupo ${grupo}`);
            setGroupState(grupo, { confirming: false });
        }
    };

    const handlePendingCountChange = useCallback((areaId: number, count: number) => {
        setPendingPerArea((prev) => { const n = new Map(prev); n.set(areaId, count); return n; });
    }, []);

    const [toast, setToast] = useState('');
    const notify = useCallback((msg: string) => { setToast(msg); setTimeout(() => setToast(''), 3500); }, []);

    const isViewOnly = isAdminNomina || isAuxTh;
    const [activeTab, setActiveTab] = useState<'programar' | 'ver'>(isViewOnly ? 'ver' : 'programar');
    const [viewYear, setViewYear]   = useState(dayjs().year());
    const [viewMonth, setViewMonth] = useState(dayjs().month() + 1);
    const [areaSearch, setAreaSearch] = useState('');
    const [refreshKey, setRefreshKey] = useState(0);
    // Abre "Ver programación" en el mes indicado; con área, filtrada a esa área.
    const contentRef = useRef<HTMLDivElement>(null);
    const viewSchedule = useCallback((area: Area | null, year: number, month: number) => {
        setViewYear(year);
        setViewMonth(month);
        setAreaSearch(area?.nombre ?? '');
        setActiveTab('ver');
        window.scrollTo({ top: 0 });
        contentRef.current?.scrollTo({ top: 0 });
    }, []);
    const areaNames = useMemo(() => Object.fromEntries(areas.map((a) => [a.id, a.nombre])) as Record<number, string>, [areas]);

    return (
        <div className="flex h-full min-h-screen flex-col bg-gray-50">
            {/* Header */}
            <div className="border-b border-gray-200 bg-white px-6">
                <div className="flex items-center justify-between py-3">
                    <div className="flex items-center gap-3 pl-8">
                        <h1 className="text-lg font-bold text-gray-900">Turnos</h1>
                        {totalPending > 0 && (
                            <span className="rounded-full bg-[#2d6a2d] px-2.5 py-0.5 text-xs font-bold text-white">
                                {totalPending} cambio{totalPending !== 1 ? 's' : ''} pendiente{totalPending !== 1 ? 's' : ''}
                            </span>
                        )}
                    </div>
                    {activeTab === 'programar' && (
                        <div className="flex items-center gap-2">
                            <button onClick={prevWeek} className="rounded border border-gray-200 p-1.5 hover:bg-gray-100">
                                <ChevronLeft className="h-4 w-4 text-gray-600" />
                            </button>
                            <span className="text-sm font-semibold text-gray-700">{weekLabel}</span>
                            <button onClick={nextWeek} className="rounded border border-gray-200 p-1.5 hover:bg-gray-100">
                                <ChevronRight className="h-4 w-4 text-gray-600" />
                            </button>
                        </div>
                    )}
                    {activeTab === 'ver' && (
                        <div className="flex items-center gap-2">
                            <div className="relative">
                                <svg xmlns="http://www.w3.org/2000/svg" className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
                                <input
                                    type="text"
                                    placeholder="Buscar área..."
                                    value={areaSearch}
                                    onChange={(e) => setAreaSearch(e.target.value)}
                                    className="rounded border border-gray-200 py-1 pl-7 pr-3 text-sm text-gray-700 focus:border-[#a81c24] focus:outline-none w-44"
                                />
                            </div>
                            <select value={viewMonth} onChange={(e) => setViewMonth(Number(e.target.value))} className="rounded border border-gray-200 px-2 py-1 text-sm text-gray-700">
                                {['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'].map((m, i) => (
                                    <option key={i} value={i + 1}>{m}</option>
                                ))}
                            </select>
                            <select value={viewYear} onChange={(e) => setViewYear(Number(e.target.value))} className="rounded border border-gray-200 px-2 py-1 text-sm text-gray-700">
                                {[viewYear - 1, viewYear, viewYear + 1].map((y) => <option key={y} value={y}>{y}</option>)}
                            </select>
                        </div>
                    )}
                </div>
                {/* Pestañas */}
                <div className="flex gap-1">
                    {!isViewOnly && (
                        <button
                            onClick={() => setActiveTab('programar')}
                            className={`flex items-center gap-1.5 border-b-2 px-4 py-2 text-sm font-semibold transition-colors ${activeTab === 'programar' ? 'border-[#a81c24] text-[#a81c24]' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
                        >
                            <Send className="h-3.5 w-3.5" /> Programar
                        </button>
                    )}
                    <button
                        onClick={() => setActiveTab('ver')}
                        className={`flex items-center gap-1.5 border-b-2 px-4 py-2 text-sm font-semibold transition-colors ${activeTab === 'ver' ? 'border-[#a81c24] text-[#a81c24]' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
                    >
                        <Calendar className="h-3.5 w-3.5" /> Ver programación
                    </button>
                </div>
            </div>

            {/* Contenido */}
            <div className="flex flex-1 overflow-hidden">
            <div ref={contentRef} className={`flex-1 overflow-y-auto space-y-4 ${activeTab === 'ver' ? 'p-2' : 'p-6'}`}>

            {/* ===== PESTAÑA VER PROGRAMACIÓN ===== */}
            {activeTab === 'ver' && (
                <div className="space-y-1">
                {/* Exportar todas las áreas (admin/aux/nómina: todas; coordinador: solo las suyas) */}
                {canExportAll && (
                    <div className="rounded-xl border border-gray-200 bg-white p-5">
                        <p className="mb-3 text-sm font-bold text-gray-700">{isCoordinator && !isAdmin && !isAuxTh && !isAdminNomina ? 'Exportar mis áreas' : 'Exportar todas las áreas'}</p>
                        <div className="flex flex-wrap items-center gap-3">
                            <label className="text-xs font-semibold text-gray-500">
                                Mes
                                <select value={allAreasMonth} onChange={(e) => setAllAreasMonth(Number(e.target.value))} className="ml-2 rounded border border-gray-200 px-2 py-1 text-xs text-gray-700">
                                    {['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'].map((m, i) => (
                                        <option key={i} value={i + 1}>{m}</option>
                                    ))}
                                </select>
                            </label>
                            <label className="text-xs font-semibold text-gray-500">
                                Año
                                <select value={allAreasYear} onChange={(e) => setAllAreasYear(Number(e.target.value))} className="ml-2 rounded border border-gray-200 px-2 py-1 text-xs text-gray-700">
                                    {[allAreasYear - 1, allAreasYear, allAreasYear + 1].map((y) => <option key={y} value={y}>{y}</option>)}
                                </select>
                            </label>
                            <a
                                href={route('programations.exportAllAreas', { year: allAreasYear, month: allAreasMonth })}
                                className="flex items-center gap-1.5 rounded-lg border border-[#5e7a15] px-3 py-1.5 text-xs font-semibold text-[#5e7a15] hover:bg-[#5e7a15] hover:text-white"
                            >
                                <FileSpreadsheet className="h-3.5 w-3.5" /> {isCoordinator && !isAdmin && !isAuxTh && !isAdminNomina ? 'Exportar mis áreas' : 'Exportar todas las áreas'}
                            </a>
                        </div>
                    </div>
                )}
                    {areas.length === 0 && (
                        <div className="rounded-xl border border-gray-200 bg-white p-10 text-center text-sm text-gray-400">
                            No tienes áreas asignadas.
                        </div>
                    )}
                    {areas
                        .filter((a) => !areaSearch.trim() || a.nombre.toLowerCase().includes(areaSearch.trim().toLowerCase()))
                        .map((area) => (
                            <div key={area.id} className="border border-gray-200 bg-white overflow-hidden">
                                <AreaScheduleGrid
                                    areaId={area.id}
                                    areaName={area.nombre}
                                    canEdit={isViewOnly}
                                    externalYear={viewYear}
                                    externalMonth={viewMonth}
                                />
                            </div>
                        ))
                    }
                    {areaSearch.trim() && areas.filter((a) => a.nombre.toLowerCase().includes(areaSearch.trim().toLowerCase())).length === 0 && (
                        <div className="rounded-xl border border-gray-200 bg-white p-10 text-center text-sm text-gray-400">
                            No se encontraron áreas con ese nombre.
                        </div>
                    )}
                </div>
            )}

            {/* ===== PESTAÑA PROGRAMAR ===== */}
            {activeTab === 'programar' && <>

                {areas.length > 0 && <GlobalCalendarsPanel areas={areas.map(a => ({ id: a.id, nombre: a.nombre }))} />}

                {areas.length === 0 && (
                    <div className="rounded-xl border border-gray-200 bg-white p-10 text-center text-sm text-gray-400">
                        No tienes áreas asignadas.
                    </div>
                )}

                {/* Áreas agrupadas por grupo */}
                {(() => {
                    const ORDER = ['Atracciones', 'Alimentos', 'Mantenimiento', 'Administración', 'Seguridad'];
                    const grouped = new Map<string, Area[]>();
                    for (const area of areas) {
                        const g = area.grupo ?? 'Sin grupo';
                        if (!grouped.has(g)) grouped.set(g, []);
                        grouped.get(g)!.push(area);
                    }
                    // Sort groups by ORDER, rest at the end
                    const sortedGroups = [...grouped.keys()].sort((a, b) => {
                        const ia = ORDER.indexOf(a);
                        const ib = ORDER.indexOf(b);
                        if (ia === -1 && ib === -1) return a.localeCompare(b);
                        if (ia === -1) return 1;
                        if (ib === -1) return -1;
                        return ia - ib;
                    });
                    return sortedGroups.map((grupo) => {
                        const isCollapsed = collapsedGroups.has(grupo);
                        const groupAreas = grouped.get(grupo)!;
                        const groupPending = groupAreas.reduce((sum, a) => sum + (pendingPerArea.get(a.id) ?? 0), 0);
                        const gs = getGroupState(grupo);
                        return (
                        <div key={grupo}>
                            <div className="mb-2 flex w-full items-center gap-3">
                                <button onClick={() => toggleGroup(grupo)} className="flex items-center gap-2 shrink-0">
                                    {isCollapsed
                                        ? <ChevronDown className="h-3.5 w-3.5 text-gray-400" />
                                        : <ChevronUp className="h-3.5 w-3.5 text-gray-400" />}
                                    <span className="text-xs font-bold tracking-widest text-gray-400 uppercase">{grupo}</span>
                                </button>
                                <div className="flex-1 border-t border-gray-200" />
                                <span className="text-xs text-gray-400 shrink-0">{groupAreas.length} área{groupAreas.length !== 1 ? 's' : ''}</span>
                                {groupPending > 0 && (
                                    <span className="rounded-full bg-[#2d6a2d] px-2 py-0.5 text-[10px] font-bold text-white shrink-0">
                                        {groupPending} pendiente{groupPending !== 1 ? 's' : ''}
                                    </span>
                                )}
                                {canCreate && grupo !== 'Sin grupo' && (
                                    <>
                                        <a
                                            href={route('programations.downloadGroupTemplate', { grupo, year: exportYear, month: exportMonth })}
                                            title={`Descarga plantilla Excel de todas las áreas de ${grupo}`}
                                            className="flex items-center gap-1 rounded border border-[#a81c24] px-2 py-0.5 text-[10px] font-semibold text-[#a81c24] hover:bg-[#a81c24] hover:text-white shrink-0"
                                            onClick={(e) => e.stopPropagation()}
                                        >
                                            <FileSpreadsheet className="h-3 w-3" /> Plantilla grupo
                                        </a>
                                        <label
                                            className={`flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold shrink-0 ${gs.uploading ? 'cursor-not-allowed border-gray-300 text-gray-400' : 'cursor-pointer border-[#a81c24] text-[#a81c24] hover:bg-[#a81c24] hover:text-white'}`}
                                            onClick={(e) => e.stopPropagation()}
                                        >
                                            <Upload className="h-3 w-3" /> {gs.uploading ? 'Subiendo…' : 'Importar grupo'}
                                            <input type="file" accept=".xlsx" className="hidden" disabled={gs.uploading}
                                                onChange={(e) => { const f = e.target.files?.[0]; if (f) handleGroupTemplateUpload(grupo, f); e.target.value = ''; }} />
                                        </label>
                                    </>
                                )}
                            </div>
                            {gs.result && (
                                <div className={`mb-2 rounded border p-3 text-xs ${gs.result.type === 'success' ? 'border-[#5e7a15] bg-[#f4faea] text-[#5e7a15]' : 'border-[#a81c24] bg-[#fdf0f0] text-[#a81c24]'}`}>
                                    <p className="font-semibold">{gs.result.message}</p>
                                    {gs.result.errors && gs.result.errors.length > 0 && (
                                        <ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-4 space-y-0.5">
                                            {gs.result.errors.map((err, i) => <li key={i}>{err}</li>)}
                                        </ul>
                                    )}
                                    {gs.result.viewable && (
                                        <div className="mt-2 flex items-center gap-2">
                                            <button type="button" onClick={() => viewSchedule(null, exportYear, exportMonth)}
                                                className="flex items-center gap-1 rounded bg-[#5e7a15] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#4a6110]">
                                                <Calendar className="h-3.5 w-3.5" /> Ver programación
                                            </button>
                                            <button type="button" onClick={() => setGroupState(grupo, { result: null })}
                                                className="text-xs text-gray-500 underline hover:text-gray-700">
                                                Cerrar
                                            </button>
                                        </div>
                                    )}
                                    {gs.result.hasDraft && (
                                        <div className="mt-3 flex items-center gap-2 flex-wrap">
                                            <p className="text-xs text-gray-600 font-medium">Programaciones creadas como borrador para todo el grupo. ¿Confirmar o descartar?</p>
                                            <button type="button" disabled={gs.confirming} onClick={() => handleGroupDiscard(grupo)}
                                                className="rounded border border-gray-300 px-3 py-1 text-xs font-semibold text-gray-600 hover:bg-gray-50 disabled:opacity-40">
                                                Descartar todo
                                            </button>
                                            <button type="button" disabled={gs.confirming} onClick={() => handleGroupConfirm(grupo)}
                                                className="rounded bg-[#95c020] px-3 py-1 text-xs font-bold text-white hover:bg-[#7ea019] disabled:opacity-40">
                                                {gs.confirming ? 'Procesando…' : 'Confirmar todo el grupo'}
                                            </button>
                                        </div>
                                    )}
                                </div>
                            )}
                            {!isCollapsed && <div className="space-y-3">
                                {groupAreas.map((area) => (
                                    <AreaSection
                                        key={area.id}
                                        area={area}
                                        weekStart={weekStart}
                                        weekDays={weekDays}
                                        canCreate={canCreate}
                                        onPendingCountChange={handlePendingCountChange}
                                        exportYear={exportYear}
                                        exportMonth={exportMonth}
                                        notify={notify}
                                        areaNames={areaNames}
                                        refreshKey={refreshKey}
                                        onViewSchedule={viewSchedule}
                                    />
                                ))}
                            </div>}
                        </div>
                        );
                    });
                })()}

            </>}

            </div>

            {/* Panel lateral de personal disponible (solo al programar) */}
            {activeTab === 'programar' && !isViewOnly && areas.length > 0 && (
                <AvailableStaffPanel areas={areas} weekDays={weekDays} weekStart={weekStart} />
            )}
            </div>

            {/* Toast */}
            {toast && (
                <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-gray-900 px-5 py-3 text-sm font-semibold text-white shadow-xl">
                    {toast}
                </div>
            )}
        </div>
    );
}

TurnosMasivos.layout = (page: React.ReactNode) => (
    <MainLayout RouteNavbar={(page as any).props.currentRouteName}>{page}</MainLayout>
);
