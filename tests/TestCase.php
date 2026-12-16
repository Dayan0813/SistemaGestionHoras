<?php

namespace Tests;

use Illuminate\Foundation\Testing\TestCase as BaseTestCase;

abstract class TestCase extends BaseTestCase
{
    /**
     * Red de seguridad: aborta si los tests apuntan a una base que no sea la
     * de pruebas.
     *
     * Los <env> de phpunit.xml no sobrescriben variables ya presentes en el
     * entorno salvo que lleven force="true". Sin esa protección, los tests que
     * usan RefreshDatabase corren contra la conexión del .env y BORRAN la base
     * de producción. Ya ocurrió una vez; esta comprobación evita que se repita
     * aunque alguien toque phpunit.xml o exporte DB_* en su shell.
     */
    protected function setUp(): void
    {
        parent::setUp();

        $this->garantizarBaseDeDatosDePruebas();
    }

    /**
     * Se ejecuta justo después de crear la aplicación y ANTES de que los
     * traits de setUp (RefreshDatabase entre ellos) toquen la base de datos.
     * Es el único punto donde comprobarlo llega a tiempo.
     */
    protected function setUpTraits()
    {
        $this->garantizarBaseDeDatosDePruebas();

        return parent::setUpTraits();
    }

    private function garantizarBaseDeDatosDePruebas(): void
    {
        $conexion = config('database.default');
        $base = (string) config("database.connections.{$conexion}.database");

        // Lo esperado: sqlite en memoria o un fichero de pruebas.
        if ($conexion === 'sqlite' && ($base === ':memory:' || $base === '' || str_contains($base, 'test'))) {
            return;
        }

        // Cualquier otra cosa (mysql, pgsql, o un sqlite con nombre real) sólo
        // se admite si el nombre deja claro que es desechable.
        if (preg_match('/(^|[_\-.])test/i', $base)) {
            return;
        }

        $this->fail(
            "Los tests están apuntando a la base de datos '{$base}' por la conexión '{$conexion}', "
            . "que no parece una base de pruebas. Ejecutarlos la BORRARÍA. "
            . 'Revise que phpunit.xml fije DB_CONNECTION y DB_DATABASE con force="true", '
            . 'y que no haya variables DB_* exportadas en el entorno.'
        );
    }
}
