<?php
require __DIR__ . '/vendor/autoload.php';

use Jmrashed\Zkteco\Lib\ZKTeco;

$zk = new ZKTeco('192.168.0.248', 4370);
$zk->connect();
$users = $zk->getUser();
$zk->disconnect();

// Buscar si userid "812" ya existe con otro uid
echo "Buscando userid='812' en el dispositivo:\n";
foreach ($users as $u) {
    if (trim($u['userid']) === '812') {
        echo "ENCONTRADO: uid=" . $u['uid'] . ", userid=" . $u['userid'] . ", nombre=" . $u['name'] . "\n";
    }
}

// Mostrar todos los userids numericos alrededor de 812
echo "\nUserids numericos entre 800-820:\n";
foreach ($users as $u) {
    $uid_num = (int) trim($u['userid']);
    if ($uid_num >= 800 && $uid_num <= 820) {
        echo "  uid=" . $u['uid'] . ", userid=" . $u['userid'] . ", nombre=" . $u['name'] . "\n";
    }
}

// Intentar con userid que no exista — usar un string unico
$zk2 = new ZKTeco('192.168.0.248', 4370);
$zk2->connect();

$uid = 812;
$userid = '99999'; // userid que probablemente no existe
$name = 'TestNuevo';
$byte1 = chr($uid % 256);
$byte2 = chr($uid >> 8);
$cmd = implode('', [
    $byte1, $byte2, chr(0),
    str_pad('', 8, chr(0)),
    str_pad($name, 24, chr(0)),
    str_repeat(chr(0), 4),
    chr(1), chr(0),
    str_pad('', 28, chr(0)),
    str_pad($userid, 9, chr(0)),
    str_repeat(chr(0), 15),
]);
$r = $zk2->_command(8, $cmd);
$raw = $zk2->_data_recv;
$cmdResp = strlen($raw) >= 2 ? ord($raw[0]) + ord($raw[1]) * 256 : 0;
echo "\nTest con userid='99999', uid=812: respuesta=$cmdResp (2000=OK)\n";
$zk2->disconnect();
