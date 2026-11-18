<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Device extends Model
{
    protected $fillable = ['name', 'ip', 'port', 'State'];

    protected $casts = [
        'State' => 'boolean',
        'port' => 'integer'
    ];

    // El frontend usa `state` (minúscula); la columna BD es `State`.
    // Este accesor expone ambos como el mismo valor.
    protected $appends = ['state'];

    public function getStateAttribute(): bool
    {
        return (bool) ($this->attributes['State'] ?? $this->attributes['state'] ?? false);
    }
}

