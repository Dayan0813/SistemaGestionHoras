<?php

namespace App\Providers;

use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        $this->configurarLogDelHuellero();
    }

    /**
     * Manda el log interno de la librería ZKTeco a storage/logs.
     *
     * Por defecto escribe en vendor/jmrashed/zkteco/src/logs/error.log. Esa
     * carpeta no viene en el paquete, así que cuando la librería quería anotar
     * una incidencia —una lectura UDP perdida, por ejemplo— el
     * file_put_contents fallaba y la excepción abortaba la descarga del
     * huellero: se veía como "sin respuesta" un equipo que sí contestaba.
     *
     * La propia librería permite redirigirlo con la constante ZK_LIB_LOG (ver
     * Util::logger). Apuntarla a storage/logs resuelve dos cosas: la carpeta
     * existe siempre, y el log queda junto al resto en vez de dentro de
     * vendor/, que composer install borra.
     */
    private function configurarLogDelHuellero(): void
    {
        if (defined('ZK_LIB_LOG')) {
            return;
        }

        define('ZK_LIB_LOG', storage_path('logs/zkteco.log'));
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        //
    }
}
