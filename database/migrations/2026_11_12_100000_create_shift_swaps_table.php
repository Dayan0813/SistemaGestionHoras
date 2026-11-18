<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('shift_swaps', function (Blueprint $table) {
            $table->id();
            // Empleado que cede su turno
            $table->string('employee_uid');
            $table->foreign('employee_uid')->references('uid')->on('employees')->onDelete('cascade');
            // Empleado que cubre el turno
            $table->string('cover_uid');
            $table->foreign('cover_uid')->references('uid')->on('employees')->onDelete('cascade');
            // Fecha del turno original
            $table->date('swap_date');
            // Notas opcionales del coordinador
            $table->text('notes')->nullable();
            // Quién registró el cambio
            $table->foreignId('registered_by')->nullable()->constrained('users')->onDelete('set null');
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('shift_swaps');
    }
};
