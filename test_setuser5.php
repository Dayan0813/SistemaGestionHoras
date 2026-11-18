<?php
require __DIR__ . '/vendor/autoload.php';

use Jmrashed\Zkteco\Lib\ZKTeco;

$zk = new ZKTeco('192.168.0.248', 4370);
$conn = $zk->connect();
if (!$conn) die("No conecta\n");

// Intentar registrar uid=812
$zk->setUser(812, '812', 'TestVerif', '', 0, 0);
echo "setUser enviado\n";

$zk->disconnect();

// Reconectar y verificar si quedó registrado
sleep(1);
$zk2 = new ZKTeco('192.168.0.248', 4370);
$zk2->connect();
$users = $zk2->getUser();
$zk2->disconnect();

$encontrado = false;
foreach ($users as $u) {
    if ((int)$u['uid'] === 812) {
        echo "ENCONTRADO uid=812: nombre=" . $u['name'] . ", userid=" . $u['userid'] . "\n";
        $encontrado = true;
        break;
    }
}
if (!$encontrado) {
    echo "uid=812 NO quedó registrado\n";
}
