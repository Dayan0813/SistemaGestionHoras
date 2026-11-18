<?php
require __DIR__ . '/vendor/autoload.php';

$zk = new \Jmrashed\Zkteco\Lib\ZKTeco('192.168.0.248', 4370);

echo "Conectando...\n";
$conn = $zk->connect();
var_dump($conn);

if ($conn) {
    echo "\nVersion del dispositivo:\n";
    var_dump($zk->version());

    echo "\nPlataforma:\n";
    var_dump($zk->platform());

    echo "\nNombre del dispositivo:\n";
    var_dump($zk->deviceName());

    echo "\nUsuarios existentes:\n";
    $users = $zk->getUser();
    print_r($users);

    $zk->disconnect();
}
