<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Elimina `employees.userid`.
 *
 * Por qué
 * -------
 * `userid` guardaba el número con el que el empleado marca en el huellero, pero
 * ese número ES su `uid` (el código de nómina con el que está enrolado en el
 * aparato). Era una copia del mismo dato en dos columnas, y se desincronizó:
 * de 2947 usuarios del dispositivo, los valores guardados en `userid` apuntaban
 * a la persona equivocada en 2922 casos. Consecuencia: las marcaciones se
 * acreditaban a otro empleado, y las alertas de ausencia eran falsas.
 *
 * Corregir los valores sólo arreglaba el síntoma: mientras existan dos columnas
 * con el mismo dato, se vuelven a desincronizar. Queda `uid` como identificador
 * único, que además es UNIQUE, así que no puede haber ambigüedad.
 *
 * Antes de borrar se verificó contra el huellero que `uid` basta: 2922 de los
 * 2947 identificadores del aparato son un `employees.uid`. Los 25 restantes son
 * enrolamientos sin ficha de nómina (uno de prueba, uno con la cédula en vez del
 * código, y altas recientes), todos con CERO marcaciones registradas.
 *
 * Reversa
 * -------
 * `down()` recrea la columna y la rellena con el `uid`, que es el valor correcto.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasColumn('employees', 'userid')) {
            return;
        }

        /*
         * Respaldo de los valores antes de borrarlos. La tabla queda como
         * registro de lo que había, por si hace falta auditar alguna
         * atribución histórica de marcaciones.
         */
        if (!Schema::hasTable('employees_userid_eliminado')) {
            Schema::create('employees_userid_eliminado', function (Blueprint $table) {
                $table->unsignedBigInteger('employee_id')->primary();
                $table->string('uid')->nullable();
                $table->string('userid')->nullable();
                $table->timestamp('respaldado_en')->useCurrent();
            });

            DB::statement(
                'INSERT INTO employees_userid_eliminado (employee_id, uid, userid)
                 SELECT id, uid, userid FROM employees'
            );
        }

        Schema::table('employees', function (Blueprint $table) {
            $table->dropColumn('userid');
        });
    }

    public function down(): void
    {
        if (Schema::hasColumn('employees', 'userid')) {
            return;
        }

        Schema::table('employees', function (Blueprint $table) {
            $table->string('userid')->nullable()->after('uid');
        });

        // El valor correcto de userid siempre fue el uid.
        DB::statement('UPDATE employees SET userid = uid');
    }
};
