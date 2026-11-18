<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class ShiftSwap extends Model
{
    protected $fillable = ['employee_uid', 'cover_uid', 'swap_date', 'notes', 'registered_by'];

    protected $casts = ['swap_date' => 'date'];

    public function employee()
    {
        return $this->belongsTo(Employee::class, 'employee_uid', 'uid');
    }

    public function cover()
    {
        return $this->belongsTo(Employee::class, 'cover_uid', 'uid');
    }

    public function registeredBy()
    {
        return $this->belongsTo(User::class, 'registered_by');
    }
}
