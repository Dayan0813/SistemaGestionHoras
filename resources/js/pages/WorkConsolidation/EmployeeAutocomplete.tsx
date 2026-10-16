import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface AutocompleteProps<T> {
    items: T[];
    getLabel: (item: T) => string;
    getSubLabel?: (item: T) => string;
    onSelect: (item: T) => void;
    placeholder?: string;
    value?: T | null;
}

export default function Autocomplete<T>({ items, getLabel, getSubLabel, onSelect, placeholder = 'Buscar...', value }: AutocompleteProps<T>) {
    const [query, setQuery] = useState('');
    const [open, setOpen] = useState(false);
    const [dropdownStyle, setDropdownStyle] = useState<React.CSSProperties>({});
    const inputRef = useRef<HTMLInputElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);

    const filtered = items.filter((item) => getLabel(item).toLowerCase().includes(query.toLowerCase()));

    // Calcular posición del dropdown en coordenadas de viewport para el portal
    const updateDropdownPosition = () => {
        if (!inputRef.current) return;
        const rect = inputRef.current.getBoundingClientRect();
        setDropdownStyle({
            position: 'fixed',
            top: rect.bottom + 8,
            left: rect.left,
            width: rect.width,
            zIndex: 9999,
        });
    };

    const handleFocus = () => {
        updateDropdownPosition();
        setOpen(true);
    };

    // cerrar al hacer click fuera
    useEffect(() => {
        const handler = (e: MouseEvent) => {
            if (
                !containerRef.current?.contains(e.target as Node) &&
                !(e.target as Element)?.closest('[data-autocomplete-dropdown]')
            ) {
                setOpen(false);
            }
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, []);

    // Actualizar posición al hacer scroll o resize
    useEffect(() => {
        if (!open) return;
        const update = () => updateDropdownPosition();
        window.addEventListener('scroll', update, true);
        window.addEventListener('resize', update);
        return () => {
            window.removeEventListener('scroll', update, true);
            window.removeEventListener('resize', update);
        };
    }, [open]);

    return (
        <div ref={containerRef} className="relative">
            <input
                ref={inputRef}
                type="text"
                value={value ? getLabel(value) : query}
                onChange={(e) => {
                    setQuery(e.target.value);
                    updateDropdownPosition();
                    setOpen(true);
                }}
                onFocus={handleFocus}
                placeholder={placeholder}
                className="w-full rounded-lg border border-gray-300 px-4 py-2.5 text-sm text-gray-800 focus:border-[#a81c24] focus:ring-2 focus:ring-[#a81c24]/30 focus:outline-none"
            />

            {open && createPortal(
                <div
                    data-autocomplete-dropdown
                    style={dropdownStyle}
                    className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-xl"
                >
                    <div className="max-h-80 space-y-0.5 overflow-y-auto p-2">
                        {filtered.length === 0 && <div className="px-3 py-4 text-center text-sm text-gray-400">Sin resultados</div>}

                        {filtered.map((item, index) => (
                            <div
                                key={index}
                                onMouseDown={(e) => {
                                    // Usar mousedown para que se ejecute antes del blur/close
                                    e.preventDefault();
                                    onSelect(item);
                                    setQuery('');
                                    setOpen(false);
                                }}
                                className="cursor-pointer rounded-lg px-3.5 py-2.5 transition-colors hover:bg-[#eaf3d3]"
                            >
                                <div className="text-sm font-semibold text-gray-900">{getLabel(item)}</div>

                                {getSubLabel && <div className="mt-0.5 text-xs text-gray-500">{getSubLabel(item)}</div>}
                            </div>
                        ))}
                    </div>
                </div>,
                document.body,
            )}
        </div>
    );
}
