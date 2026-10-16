<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('day_type_staffing', function (Blueprint $table) {
            $table->foreignId('work_position_id')
                ->nullable()
                ->after('day_type_id')
                ->constrained('work_positions')
                ->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('day_type_staffing', function (Blueprint $table) {
            $table->dropForeign(['work_position_id']);
            $table->dropColumn('work_position_id');
        });
    }
};
