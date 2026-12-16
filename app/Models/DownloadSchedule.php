<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class DownloadSchedule extends Model
{
    protected $fillable = [
        'hora', 'activo', 'device_id', 'ultima_ejecucion', 'ultimo_resultado',
    ];

    protected $casts = [
        'activo' => 'boolean',
        'ultima_ejecucion' => 'datetime',
    ];

    public function device()
    {
        return $this->belongsTo(Device::class);
    }

    /** Hora normalizada a HH:MM, que es la precisión del planificador. */
    public function getHoraCortaAttribute(): string
    {
        return substr((string) $this->hora, 0, 5);
    }
}
