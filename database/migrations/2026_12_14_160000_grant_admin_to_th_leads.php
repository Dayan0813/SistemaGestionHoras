<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Luis Fernando Hoyos y Santiago Valencia pasan a administradores.
 *
 * Antes se les habían concedido permisos sueltos (dispositivos.gestionar y
 * marcaciones.sincronizar) reutilizando el rol vacío "aux_nomina". Al
 * necesitar acceso total — incluida la creación de usuarios — el rol "admin",
 * que ya agrupa los 20 permisos, sustituye a ese apaño.
 *
 * "roles" es hasMany: el rol previo se conserva, pero "aux_nomina" se limpia
 * porque su nombre no describe lo que se le había cargado.
 */
return new class extends Migration
{
    private const EMAILS = [
        'luis.fernando.hoyos@parquedelcafe.co',
        'santiago.valencia@parquedelcafe.co',
    ];

    public function up(): void
    {
        $ids = DB::table('users')->whereIn('email', self::EMAILS)->pluck('id');

        foreach ($ids as $id) {
            $existe = DB::table('user_roles')
                ->where('user_id', $id)->where('role', 'admin')->exists();

            if (! $existe) {
                DB::table('user_roles')->insert([
                    'user_id'    => $id,
                    'role'       => 'admin',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        }

        // El rol puente ya no hace falta: admin cubre esos permisos.
        DB::table('user_roles')->whereIn('user_id', $ids)->where('role', 'aux_nomina')->delete();
        DB::table('role_permissions')->where('role', 'aux_nomina')->delete();
    }

    public function down(): void
    {
        $ids = DB::table('users')->whereIn('email', self::EMAILS)->pluck('id');

        DB::table('user_roles')->whereIn('user_id', $ids)->where('role', 'admin')->delete();

        // Se restaura el estado anterior: aux_nomina con los dos permisos.
        $permisos = DB::table('permissions')
            ->whereIn('name', ['dispositivos.gestionar', 'marcaciones.sincronizar'])
            ->pluck('id');

        foreach ($permisos as $pid) {
            DB::table('role_permissions')->insert([
                'role'          => 'aux_nomina',
                'permission_id' => $pid,
                'created_at'    => now(),
                'updated_at'    => now(),
            ]);
        }

        foreach ($ids as $id) {
            DB::table('user_roles')->insert([
                'user_id'    => $id,
                'role'       => 'aux_nomina',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }
};
