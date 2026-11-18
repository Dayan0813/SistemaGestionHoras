<?php
require __DIR__ . '/vendor/autoload.php';

// Probar sin contraseña
echo "=== Sin contrasena ===\n";
$zk = new \Jmrashed\Zkteco\Lib\ZKTeco('192.168.0.248', 4370);
$conn = $zk->connect();
echo "Conecta: "; var_dump($conn);
if ($conn) {
    echo "setUser uid=812: "; var_dump($zk->setUser(812, '812', 'Test', '', 0, 0));
    $zk->disconnect();
}

// Probar con coding-libs con shouldPing=true
echo "\n=== Con coding-libs (con ping) ===\n";
$zk2 = new \CodingLibs\ZktecoPhp\Libs\ZKTeco('192.168.0.248', 4370, true);
$conn2 = $zk2->connect();
echo "Conecta: "; var_dump($conn2);
if ($conn2) {
    echo "setUser uid=812: "; var_dump($zk2->setUser(812, '812', 'Test', '', 0, 0));
    $zk2->disconnect();
}
