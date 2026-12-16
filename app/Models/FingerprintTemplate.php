<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Respaldo de un template biométrico (una huella de un dedo) leído de un
 * huellero. El binario se guarda en base64 porque contiene bytes nulos.
 */
class FingerprintTemplate extends Model
{
    protected $fillable = [
        'employee_id',
        'zk_uid',
        'finger_id',
        'template',
        'template_size',
        'device_id',
    ];

    protected $casts = [
        'zk_uid' => 'integer',
        'finger_id' => 'integer',
        'template_size' => 'integer',
    ];

    public function employee(): BelongsTo
    {
        return $this->belongsTo(Employee::class);
    }

    public function device(): BelongsTo
    {
        return $this->belongsTo(Device::class);
    }

    /**
     * El template en binario, tal como lo espera el huellero.
     */
    public function getBinaryAttribute(): string
    {
        return base64_decode($this->template, true) ?: '';
    }

    /**
     * Guarda un template binario codificándolo a base64.
     */
    public function setBinaryAttribute(string $valor): void
    {
        $this->attributes['template'] = base64_encode($valor);
        $this->attributes['template_size'] = strlen($valor);
    }
}
