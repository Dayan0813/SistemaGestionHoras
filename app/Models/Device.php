<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Collection;

class Device extends Model
{
    protected $fillable = [
        'name',
        'ip',
        'port',
        'State',
        'serial_number',
        'firmware_version',
        'platform',
        'fingerprint_algorithm',
        'hardware_synced_at',
    ];

    protected $casts = [
        'State' => 'boolean',
        'port' => 'integer',
        'hardware_synced_at' => 'datetime',
    ];

    // El frontend usa `state` (minúscula); la columna BD es `State`.
    // Este accesor expone ambos como el mismo valor.
    protected $appends = ['state', 'algorithm_family'];

    public function getStateAttribute(): bool
    {
        return (bool) ($this->attributes['State'] ?? $this->attributes['state'] ?? false);
    }

    /**
     * Familia del algoritmo de huella: lo único que decide si un template
     * escrito en este equipo sirve en otro.
     *
     * Los equipos reportan cadenas como "10", "10.0", "ZKFinger VX10.0" o
     * "Ver 9.0". Sólo importa el número mayor: 9 y 10 son incompatibles entre
     * sí, pero 10.0 y 10.5 no lo son.
     *
     * @return string|null null si el equipo aún no ha sido consultado.
     */
    public function getAlgorithmFamilyAttribute(): ?string
    {
        $crudo = $this->attributes['fingerprint_algorithm'] ?? null;

        if ($crudo === null || trim((string) $crudo) === '') {
            return null;
        }

        // Primer número de la cadena: la versión mayor del algoritmo.
        if (preg_match('/(\d+)/', (string) $crudo, $m)) {
            return $m[1];
        }

        return null;
    }

    /**
     * ¿Se pueden intercambiar huellas entre este equipo y otro?
     *
     * Devuelve null cuando falta el dato de alguno de los dos: no se puede
     * afirmar ni negar, y eso se debe mostrar distinto de "incompatible".
     */
    public function esCompatibleCon(Device $otro): ?bool
    {
        $mia = $this->algorithm_family;
        $suya = $otro->algorithm_family;

        if ($mia === null || $suya === null) {
            return null;
        }

        return $mia === $suya;
    }

    /**
     * Revisa el parque de huelleros activos y describe si las huellas podrán
     * propagarse entre ellos.
     *
     * @return array{estado: string, message: string, familias: array, sin_datos: array}
     *         estado: compatible | incompatible | desconocido | insuficiente
     */
    public static function diagnosticoCompatibilidad(): array
    {
        $devices = static::where('State', true)->orderBy('name')->get();

        if ($devices->count() < 2) {
            return [
                'estado' => 'insuficiente',
                'message' => 'Se necesitan al menos dos dispositivos activos para propagar huellas.',
                'familias' => [],
                'sin_datos' => [],
            ];
        }

        $sinDatos = $devices->filter(fn(Device $d) => $d->algorithm_family === null);

        // Agrupar los que sí tienen dato por familia de algoritmo.
        $familias = $devices
            ->filter(fn(Device $d) => $d->algorithm_family !== null)
            ->groupBy(fn(Device $d) => $d->algorithm_family)
            ->map(fn(Collection $grupo) => $grupo->pluck('name')->values()->all())
            ->all();

        if (count($familias) > 1) {
            $detalle = collect($familias)
                ->map(fn(array $nombres, string $familia) => "v{$familia}: " . implode(', ', $nombres))
                ->implode(' | ');

            return [
                'estado' => 'incompatible',
                'message' => 'Los huelleros activos usan algoritmos de huella distintos, '
                    . 'así que las huellas NO se pueden copiar entre ellos. ' . $detalle
                    . '. Cada empleado deberá enrolar su dedo en cada familia por separado.',
                'familias' => $familias,
                'sin_datos' => $sinDatos->pluck('name')->values()->all(),
            ];
        }

        if ($sinDatos->isNotEmpty()) {
            return [
                'estado' => 'desconocido',
                'message' => 'Falta leer el algoritmo de huella de: '
                    . $sinDatos->pluck('name')->implode(', ')
                    . '. Use "Comprobar hardware" para confirmar la compatibilidad.',
                'familias' => $familias,
                'sin_datos' => $sinDatos->pluck('name')->values()->all(),
            ];
        }

        return [
            'estado' => 'compatible',
            'message' => 'Todos los huelleros activos comparten el algoritmo de huella '
                . 'v' . array_key_first($familias) . '. Las huellas se pueden propagar entre ellos.',
            'familias' => $familias,
            'sin_datos' => [],
        ];
    }
}
