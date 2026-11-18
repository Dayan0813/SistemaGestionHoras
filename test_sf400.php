<?php
require __DIR__ . '/vendor/autoload.php';

use Jmrashed\Zkteco\Lib\ZKTeco;

$zk = new ZKTeco('192.168.0.248', 4370);
if (!$zk->connect()) die("No conecta\n");

$uid    = 812;
$userid = '812';
$name   = 'Test';

// SF400 / ZLM60: algunos firmwares esperan el userid como numero en 2 bytes little-endian
// en lugar de string ASCII en los ultimos 9 bytes

// Formato alternativo 1: userid como los 2 bytes del uid
$byte1 = chr($uid % 256);
$byte2 = chr($uid >> 8);

$cmd1 = implode('', [
    $byte1, $byte2,
    chr(0),                      // role
    str_pad('', 8, chr(0)),      // password
    str_pad($name, 24, chr(0)),  // name
    str_pad('', 4, chr(0)),      // cardno
    str_pad(chr(1), 9, chr(0)),  // unknown
    str_pad($userid, 9, chr(0)), // userid como string
    str_repeat(chr(0), 15),
]);

echo "Formato original (userid=string): ";
$r = $zk->_command(8, $cmd1);
var_dump($r);
echo "data_recv cmd: " . (strlen($zk->_data_recv) >= 2 ? hexdec(bin2hex(substr($zk->_data_recv,0,1)).bin2hex(substr($zk->_data_recv,1,1))) : 'n/a') . "\n";

sleep(1);

// Formato alternativo 2: sin el chr(1) en el campo unknown
$cmd2 = implode('', [
    $byte1, $byte2,
    chr(0),
    str_pad('', 8, chr(0)),
    str_pad($name, 24, chr(0)),
    str_pad('', 4, chr(0)),
    str_repeat(chr(0), 9),       // unknown todo en ceros
    str_pad($userid, 9, chr(0)),
    str_repeat(chr(0), 15),
]);

echo "\nFormato sin chr(1): ";
$r2 = $zk->_command(8, $cmd2);
var_dump($r2);
echo "data_recv cmd: " . (strlen($zk->_data_recv) >= 2 ? hexdec(bin2hex(substr($zk->_data_recv,0,1)).bin2hex(substr($zk->_data_recv,1,1))) : 'n/a') . "\n";

$zk->disconnect();

// Verificar si quedó algo
sleep(1);
$zk2 = new ZKTeco('192.168.0.248', 4370);
$zk2->connect();
$users = $zk2->getUser();
$zk2->disconnect();
foreach ($users as $u) {
    if ((int)$u['uid'] === 812) {
        echo "\nENCONTRADO uid=812: nombre=" . $u['name'] . "\n";
        break;
    }
}
