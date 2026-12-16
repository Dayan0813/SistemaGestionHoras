<?php

namespace Database\Seeders;

use App\Models\area;
use Illuminate\Database\Seeder;

class AreaGrupoSeeder extends Seeder
{
    public function run(): void
    {
        $grupos = [
            // Alimentos
            'Comidas rapidas'        => 'Alimentos',
            'Guadual Plaza'          => 'Alimentos',
            'Heladería Bomberos'     => 'Alimentos',
            'Heladería Krater'       => 'Alimentos',
            'Heladeria Montañas'     => 'Alimentos',
            'Heladería Yippe'        => 'Alimentos',
            'Pandebonos del Parque'  => 'Alimentos',
            'Parrilla Caballerizas'  => 'Alimentos',
            'Parrilla Orquídeas'     => 'Alimentos',
            'Parrilla Plaza'         => 'Alimentos',
            'Subway'                 => 'Alimentos',

            // Administración
            'Almacenes'              => 'Administración',
            'Asistente de Gerencia'  => 'Administración',
            'Compras'                => 'Administración',
            'Contabilidad'           => 'Administración',
            'Control Interno'        => 'Administración',
            'Dirección Administrativa' => 'Administración',
            'Gerencia General'       => 'Administración',
            'Gestión Humana'         => 'Administración',
            'Mensajería'             => 'Administración',
            'Publicidad'             => 'Administración',
            'Secretaría'             => 'Administración',
            'Sistema'                => 'Administración',
            'Tesorería'              => 'Administración',
            'Ventas en linea'        => 'Administración',
            'Operaciones'            => 'Administración',

            // Atracciones
            'Atencion al visitante'  => 'Atracciones',
            'Barca del Café'         => 'Atracciones',
            'Barón Rojo'             => 'Atracciones',
            'Botes Chocones'         => 'Atracciones',
            'Cafeteritos'            => 'Atracciones',
            'Carros Chocones'        => 'Atracciones',
            'Carrusel'               => 'Atracciones',
            'Ciclón'                 => 'Atracciones',
            'Cumbre'                 => 'Atracciones',
            'Informadores'           => 'Atracciones',
            'Karts'                  => 'Atracciones',
            'Karts Doble'            => 'Atracciones',
            'Locomotora a Vapor'     => 'Atracciones',
            'Locomotora Porter'      => 'Atracciones',
            'Minishows del Café'     => 'Atracciones',
            'Montaña Acuática'       => 'Atracciones',
            'Montaña Rusa'           => 'Atracciones',
            'Museos'                 => 'Atracciones',
            'P. Cafeteritos'         => 'Atracciones',
            'Panorámica'             => 'Atracciones',
            'Primeros Auxilios'      => 'Atracciones',
            'Pulpo'                  => 'Atracciones',
            'Rápidos'                => 'Atracciones',
            'Rin Rin'                => 'Atracciones',
            'Sendero del Café'       => 'Atracciones',
            'Show de las Orquídeas'  => 'Atracciones',
            'Show del Café'          => 'Atracciones',
            'Taquillas'              => 'Atracciones',
            'Teleférico'             => 'Atracciones',
            'Teleférico Bambusario'  => 'Atracciones',
            'Telesillas'             => 'Atracciones',
            'Tren'                   => 'Atracciones',
            'Tren Marianita'         => 'Atracciones',
            'Yippe Montaña Rusa'     => 'Atracciones',

            // Mantenimiento
            'Fontanería'             => 'Mantenimiento',
            'Mantenimiento General'  => 'Mantenimiento',
            'Obras Civiles'          => 'Mantenimiento',
            'Pintura'                => 'Mantenimiento',
            'Servicios Generales'    => 'Mantenimiento',

            'Camino del Arriero'     => 'Atracciones',

            // Independiente (null)
            'Aprendices SENA'        => null,
        ];

        foreach ($grupos as $nombre => $grupo) {
            area::where('nombre', $nombre)->update(['grupo' => $grupo]);
        }
    }
}
