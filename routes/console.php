<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;


Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');


/*
 * Barrido general de marcaciones.
 *
 * Va a los minutos :05 y :35 y no a :00 y :30 a propósito: las horas que el
 * usuario programa en pantalla son casi siempre en punto o y media, y este
 * comando tarda unos 35s ocupando los dos huelleros (que admiten una sola
 * sesión a la vez). Compartiendo minuto, la descarga programada se encontraba
 * los aparatos ocupados y se perdía sin dejar rastro.
 */
Schedule::command('app:sync')
    ->cron('5,35 * * * *')
    ->withoutOverlapping();

// Copia a los demás huelleros las huellas de quienes acaban de enrolar su
// dedo. Cada hora basta: sólo procesa a los empleados que aún no tienen
// respaldo, así que no recarga los dispositivos. Va al minuto :15 para no
// coincidir con el barrido de marcaciones ni con las horas en punto o y
// media que se programan desde la pantalla.
Schedule::command('zkteco:fingerprints propagar-todos')
    ->cron('15 * * * *')
    ->withoutOverlapping();

// Descargas a las horas concretas definidas por el usuario en la pantalla
// de dispositivos. Corre cada minuto; el comando decide si toca descargar.
/*
 * El bloqueo dura 10 minutos y no el minuto por defecto: una descarga tarda
 * unos 35s, pero con un huellero lento pasa de 60s y se solaparía con la
 * siguiente, que encontraría los aparatos ocupados. Diez minutos dejan
 * terminar a la que está en marcha y liberan el bloqueo mucho antes de la
 * siguiente hora programada; si el proceso muriera, el bloqueo caduca solo.
 */
Schedule::command('zkteco:descarga-programada')
    ->everyMinute()
    ->withoutOverlapping(10);
