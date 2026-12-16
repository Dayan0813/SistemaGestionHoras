import { X } from 'lucide-react';
import type React from 'react';
import { createPortal } from 'react-dom';
import { shiftColor } from './programaciones.helpers';
import type { AnchorRect, Calendar, WorkPosition } from './programaciones.types';

// Popover del selector de turno por día, montado con un portal en <body> para que no lo recorte
// el contenedor con scroll horizontal de la tabla (el problema que se ve al abrir el selector en
// las últimas columnas: quedaba cortado por el borde del área con overflow-auto).
export default function ShiftPickerPopover({
    rect,
    calendars,
    shiftLabel,
    shiftBadgeLetter,
    workPositionsList,
    currentPositionId,
    onPickPosition,
    onPick,
    onClear,
    onClose,
    dayLabel,
}: {
    rect: AnchorRect;
    calendars: Calendar[];
    shiftLabel: (calendar: Calendar) => string;
    shiftBadgeLetter: (calendar: Calendar) => string;
    workPositionsList?: WorkPosition[];
    currentPositionId?: number | null;
    onPickPosition?: (positionId: number | null) => void;
    onPick: (calendarId: number) => void;
    onClear: () => void;
    onClose: () => void;
    dayLabel?: string;
}) {
    const centerX = rect.left + rect.width / 2;
    const left = Math.min(Math.max(centerX, 70), window.innerWidth - 70);
    const openBelow = rect.bottom + 120 <= window.innerHeight;
    const style: React.CSSProperties = openBelow
        ? { top: rect.bottom + 4, left, transform: 'translateX(-50%)' }
        : { top: rect.top - 4, left, transform: 'translate(-50%, -100%)' };

    const activePositions = workPositionsList?.filter((wp) => wp.active) ?? [];

    return createPortal(
        <>
            <div className="fixed inset-0 z-40" onClick={onClose} />
            <div
                style={{ position: 'fixed', zIndex: 50, ...style }}
                className="rounded-md border border-gray-200 bg-white p-2 shadow-lg"
            >
                {dayLabel && (
                    <p className="mb-2 text-[11px] font-bold text-gray-700">{dayLabel}</p>
                )}
                {activePositions.length > 0 && onPickPosition && (
                    <div className="mb-2">
                        <p className="mb-1 text-[10px] font-semibold text-gray-400 uppercase tracking-wide">Puesto</p>
                        <select
                            value={currentPositionId ?? ''}
                            onChange={(ev) => onPickPosition(ev.target.value ? Number(ev.target.value) : null)}
                            onClick={(ev) => ev.stopPropagation()}
                            className="w-full rounded border border-gray-300 px-2 py-1 text-xs text-gray-700 focus:border-[#a81c24] focus:outline-none"
                        >
                            <option value="">Sin puesto</option>
                            {activePositions.map((wp) => (
                                <option key={wp.id} value={wp.id}>
                                    {wp.attraction ? `${wp.attraction} · ${wp.name}` : wp.name}
                                </option>
                            ))}
                        </select>
                    </div>
                )}
                <p className="mb-1 text-[10px] font-semibold text-gray-400 uppercase tracking-wide">Turno</p>
                <div className="flex flex-col gap-1">
                    {calendars.map((cal) => {
                        // Inferir diurno/nocturno por hora de entrada si shift_type no está definido
                        const entryHour = cal.hora_entrada ? parseInt(cal.hora_entrada.slice(0, 2), 10) : 6;
                        const isNight = cal.shift_type === 'N' || (cal.shift_type == null && (entryHour >= 18 || entryHour < 6));
                        const colors = isNight
                            ? 'bg-slate-700 hover:bg-slate-600'
                            : 'bg-[#95c020] hover:bg-[#7ea018]';
                        const letter = isNight ? 'N' : 'D';
                        return (
                            <button
                                key={cal.id}
                                title={shiftLabel(cal)}
                                onClick={() => onPick(cal.id)}
                                className={`flex items-center gap-2 rounded px-2 py-1.5 text-left text-white ${colors}`}
                            >
                                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/25 text-[10px] font-bold">
                                    {letter}
                                </span>
                                <span className="text-xs font-semibold">{shiftLabel(cal)}</span>
                            </button>
                        );
                    })}
                    <button
                        title="Sin asignar"
                        onClick={onClear}
                        className="flex items-center gap-2 rounded border border-gray-300 px-2 py-1.5 text-xs text-gray-500 hover:bg-gray-50"
                    >
                        <X size={13} />
                        <span>Sin turno</span>
                    </button>
                </div>
            </div>
        </>,
        document.body,
    );
}
