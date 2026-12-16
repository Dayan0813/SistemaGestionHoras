import axios from 'axios';
import { useEffect, useState } from 'react';

// Devuelve un Set con las fechas ISO ('YYYY-MM-DD') que son festivos dentro del rango [from, to].
export function useHolidays(from: string | null, to: string | null): Set<string> {
    const [holidays, setHolidays] = useState<Set<string>>(new Set());

    useEffect(() => {
        if (!from || !to) return;
        let cancelled = false;
        axios
            .get(route('holidays.range'), { params: { from, to }, validateStatus: (s) => s < 600 })
            .then((res) => {
                if (!cancelled) {
                    const dates: string[] = (res.data?.holidays ?? []).map((h: { date: string }) => h.date);
                    setHolidays(new Set(dates));
                }
            })
            .catch(() => {
                if (!cancelled) setHolidays(new Set());
            });
        return () => {
            cancelled = true;
        };
    }, [from, to]);

    return holidays;
}
