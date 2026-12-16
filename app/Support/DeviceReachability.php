<?php

namespace App\Support;

use App\Models\Device;
use Jmrashed\Zkteco\Lib\ZKTeco;

/**
 * Comprobación previa de alcanzabilidad de un huellero.
 *
 * La librería ZKTeco usa UDP y, cuando el equipo está apagado o con el
 * servicio caído, connect() no lanza excepción: espera el timeout completo
 * (~60s medidos en 192.168.0.248) y devuelve false. En un stream SSE eso
 * significa un minuto sin enviar un solo byte, así que Apache corta la
 * conexión y el navegador muestra "Se perdió la conexión".
 *
 * Un sondeo TCP corto al mismo puerto descarta un equipo muerto en ~2s.
 */
class DeviceReachability
{
    /** Segundos de espera del sondeo previo. */
    public const TIMEOUT = 2;

    /** Sondeos antes de dar un huellero por inalcanzable (UDP pierde paquetes). */
    public const INTENTOS = 2;

    /**
     * Segundos de espera para las lecturas de una descarga ya en marcha.
     *
     * Más generoso que el sondeo (bajar miles de marcaciones son muchas
     * lecturas seguidas), pero muy lejos de los 60,5s que pone la librería en
     * ZKTeco::__construct: con ese valor un equipo que deja de contestar a
     * mitad de la descarga bloquea el proceso un minuto por lectura, agota el
     * tiempo del servidor web y tumba la sincronización de los demás equipos.
     */
    public const TIMEOUT_LECTURA = 10;

    /**
     * Acorta la espera de lectura del socket que abre la librería.
     *
     * La librería fija 60,5s en el constructor (ZKTeco::__construct) y no
     * ofrece forma de cambiarlo, así que se ajusta sobre el socket ya creado.
     */
    public static function ajustarTimeout(ZKTeco $zk, int $segundos = self::TIMEOUT_LECTURA): void
    {
        if (isset($zk->_zkclient) && $zk->_zkclient) {
            @socket_set_option($zk->_zkclient, SOL_SOCKET, SO_RCVTIMEO,
                ['sec' => $segundos, 'usec' => 0]);
        }
    }

    /**
     * ¿Responde el huellero en su puerto antes de intentar el protocolo ZK?
     */
    public static function alcanzable(Device $device, int $timeout = self::TIMEOUT, int $intentos = self::INTENTOS): bool
    {
        /*
         * El sondeo va por UDP, que no garantiza entrega: un datagrama perdido
         * en un equipo sano daba un "no se pudo conectar" falso. Se reintenta
         * antes de darlo por inalcanzable; con el equipo realmente caído el
         * coste añadido es de unos pocos segundos, no del minuto de la
         * librería.
         */
        for ($i = 1; $i < $intentos; $i++) {
            if (self::sondear($device, $timeout)) {
                return true;
            }
        }

        return self::sondear($device, $timeout);
    }

    /**
     * Un único sondeo UDP al huellero.
     */
    private static function sondear(Device $device, int $timeout): bool
    {
        /*
         * El protocolo ZK viaja por UDP (ver ZKTeco::__construct), así que el
         * sondeo tiene que hablar UDP: un fsockopen TCP al 4370 comprueba un
         * canal que el huellero ni siquiera usa — puede dar por caído un
         * aparato sano, o por vivo uno cuyo servicio ZK está colgado.
         *
         * Se usa la propia librería en vez de armar el paquete a mano: la
         * cabecera lleva un checksum calculado (Util::createHeader) y un
         * CMD_CONNECT sin él no obtiene respuesta, lo que daría un falso
         * negativo sobre un huellero perfectamente sano.
         *
         * La sesión se cierra siempre: el aparato admite una sola a la vez y
         * una sesión colgada deja fuera a las descargas siguientes.
         */
        $zk = new ZKTeco($device->ip, (int) ($device->port ?? 4370));

        // El socket de la librería espera 60s; para un sondeo es demasiado.
        self::ajustarTimeout($zk, $timeout);

        $conectado = false;

        try {
            $conectado = (bool) @$zk->connect();

            return $conectado;

        } catch (\Throwable $e) {
            return false;

        } finally {
            if ($conectado) {
                try {
                    @$zk->disconnect();
                } catch (\Throwable $errorCierre) {
                    // Sondeo: un fallo al cerrar no cambia el veredicto.
                }
            }
        }
    }

    /**
     * Mensaje uniforme para cuando el equipo no contesta.
     */
    public static function mensajeInalcanzable(Device $device): string
    {
        return "No se pudo conectar a {$device->ip}:" . ($device->port ?? 4370)
            . " (sin respuesta en " . self::TIMEOUT . "s). "
            . "Verifique que el huellero esté encendido y en red.";
    }
}
