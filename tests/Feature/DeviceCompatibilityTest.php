<?php

namespace Tests\Feature;

use App\Models\Device;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * La propagación de huellas entre huelleros sólo funciona si los equipos
 * comparten la familia del algoritmo (ZKFinger VX 9.0 vs 10.0). Estas pruebas
 * cubren cómo se extrae esa familia y cómo se diagnostica el parque.
 */
class DeviceCompatibilityTest extends TestCase
{
    use RefreshDatabase;

    /** Los equipos reportan la versión en formatos muy distintos. */
    public function test_extrae_la_familia_del_algoritmo_en_distintos_formatos(): void
    {
        $casos = [
            '10' => '10',
            '10.0' => '10',
            '10.5' => '10',
            'ZKFinger VX10.0' => '10',
            'Ver 9.0' => '9',
            '9' => '9',
            '' => null,
            '   ' => null,
            'sin numero' => null,
            null => null,
        ];

        foreach ($casos as $reportado => $esperado) {
            $device = new Device(['fingerprint_algorithm' => $reportado]);

            $this->assertSame(
                $esperado,
                $device->algorithm_family,
                "El equipo reportó '{$reportado}'"
            );
        }
    }

    public function test_misma_familia_es_compatible_aunque_cambie_la_version_menor(): void
    {
        $a = new Device(['fingerprint_algorithm' => '10.0']);
        $b = new Device(['fingerprint_algorithm' => 'ZKFinger VX10.5']);

        $this->assertTrue($a->esCompatibleCon($b));
    }

    public function test_familias_distintas_no_son_compatibles(): void
    {
        $a = new Device(['fingerprint_algorithm' => '10.0']);
        $b = new Device(['fingerprint_algorithm' => '9.0']);

        $this->assertFalse($a->esCompatibleCon($b));
    }

    /** Sin dato no se puede afirmar ni negar: debe ser null, no false. */
    public function test_sin_dato_la_compatibilidad_es_desconocida(): void
    {
        $a = new Device(['fingerprint_algorithm' => '10.0']);
        $sinDato = new Device();

        $this->assertNull($a->esCompatibleCon($sinDato));
        $this->assertNull($sinDato->esCompatibleCon($a));
    }

    public function test_diagnostico_avisa_cuando_hay_menos_de_dos_activos(): void
    {
        Device::create([
            'name' => 'Único',
            'ip' => '10.0.0.1',
            'port' => 4370,
            'State' => true,
            'fingerprint_algorithm' => '10.0',
        ]);

        // Inactivo: no cuenta para la propagación.
        Device::create([
            'name' => 'Apagado',
            'ip' => '10.0.0.2',
            'port' => 4370,
            'State' => false,
            'fingerprint_algorithm' => '9.0',
        ]);

        $this->assertSame('insuficiente', Device::diagnosticoCompatibilidad()['estado']);
    }

    public function test_diagnostico_detecta_parque_compatible(): void
    {
        $this->crearActivo('Recepción', '10.0.0.1', '10.0');
        $this->crearActivo('Planta', '10.0.0.2', 'ZKFinger VX10.5');

        $resultado = Device::diagnosticoCompatibilidad();

        $this->assertSame('compatible', $resultado['estado']);
        $this->assertSame([], $resultado['sin_datos']);
    }

    public function test_diagnostico_detecta_parque_incompatible_y_nombra_los_equipos(): void
    {
        $this->crearActivo('Recepción', '10.0.0.1', '10.0');
        $this->crearActivo('Bodega', '10.0.0.2', '9.0');

        $resultado = Device::diagnosticoCompatibilidad();

        $this->assertSame('incompatible', $resultado['estado']);
        $this->assertStringContainsString('Recepción', $resultado['message']);
        $this->assertStringContainsString('Bodega', $resultado['message']);
    }

    public function test_diagnostico_marca_desconocido_si_falta_leer_algun_equipo(): void
    {
        $this->crearActivo('Recepción', '10.0.0.1', '10.0');
        $this->crearActivo('Nuevo', '10.0.0.2', null);

        $resultado = Device::diagnosticoCompatibilidad();

        $this->assertSame('desconocido', $resultado['estado']);
        $this->assertSame(['Nuevo'], $resultado['sin_datos']);
    }

    private function crearActivo(string $nombre, string $ip, ?string $algoritmo): Device
    {
        return Device::create([
            'name' => $nombre,
            'ip' => $ip,
            'port' => 4370,
            'State' => true,
            'fingerprint_algorithm' => $algoritmo,
        ]);
    }
}
