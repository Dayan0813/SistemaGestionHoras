<?php
require __DIR__ . '/vendor/autoload.php';

use Jmrashed\Zkteco\Lib\ZKTeco;

$zk = new ZKTeco('192.168.0.248', 4370);
if (!$zk->connect()) die("No conecta\n");

$uid    = 812;
$userid = '812';
$name   = 'Test';

$byte1 = chr($uid % 256);
$byte2 = chr($uid >> 8);

// Paquete extendido de 72 bytes (formato ZLM60/SF400)
// Ref: https://github.com/dnaextrim/python_zklib
$cmd = implode('', [
    $byte1, $byte2,           // uid (2 bytes)
    chr(0),                   // privilege/role
    str_pad('', 8, chr(0)),   // password (8 bytes)
    str_pad($name, 24, chr(0)), // name (24 bytes)
    str_repeat(chr(0), 4),    // card number (4 bytes)
    chr(1),                   // group no
    chr(0),                   // user time zone enabled
    str_pad('', 28, chr(0)),  // time zones (28 bytes)
    str_pad($userid, 9, chr(0)), // userid (9 bytes)
    str_repeat(chr(0), 15),   // padding
]);

echo "Tamano paquete: " . strlen($cmd) . " bytes\n";
echo "Formato extendido ZLM60: ";
$r = $zk->_command(8, $cmd);
var_dump($r);

$raw = $zk->_data_recv;
if (strlen($raw) >= 2) {
    $cmdResp = ord($raw[0]) + ord($raw[1]) * 256;
    echo "Respuesta dispositivo: $cmdResp (2000=OK, 2001=ERROR)\n";
}

$zk->disconnect();

// Verificar
sleep(1);
$zk2 = new ZKTeco('192.168.0.248', 4370);
$zk2->connect();
$users = $zk2->getUser();
$zk2->disconnect();
$found = false;
foreach ($users as $u) {
    if ((int)$u['uid'] === $uid) {
        echo "ENCONTRADO uid=$uid: " . $u['name'] . "\n";
        $found = true;
    }
}
if (!$found) echo "uid=$uid NO registrado\n";
