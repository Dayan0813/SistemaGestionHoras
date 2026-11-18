<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class CoordinatorArea extends Model
{
    protected $table = 'coordinator_areas';

    protected $fillable = ['user_id', 'area_id', 'employee_uid'];

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    public function area()
    {
        return $this->belongsTo(area::class);
    }
}
