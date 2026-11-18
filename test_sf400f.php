<?php
require __DIR__ . '/vendor/autoload.php';

use Jmrashed\Zkteco\Lib\ZKTeco;

$zk = new ZKTeco('192.168.0.248', 4370);
$zk->connect();

$uid    = 812;
$userid = 14;   // numerico, primer libre
$name   = 'Test';

// Formato pyzk repack29: pack("<BHB5s8sIxBhI", 2, uid, privilege, password, name, card, group_id, 0, user_id)
// B(1) H(2) B(1) 5s(5) 8s(8) I(4) x(1) B(1) h(2) I(4) = 29 bytes
$cmd29 = pack('C', 2)           // marker 0x02
       . pack('v', $uid)         // uid little-endian 2 bytes
       . pack('C', 0)            // privilege
       . str_pad('', 5, chr(0))  // password 5 bytes
       . str_pad($name, 8, chr(0)) // name 8 bytes
       . pack('V', 0)            // card 4 bytes
       . chr(0)                  // pad x
       . pack('C', 1)            // group_id B
       . pack('v', 0)            // unknown h (2 bytes signed = use v unsigned)
       . pack('V', $userid);     // user_id I (4 bytes)

echo "Tamano repack29: " . strlen($cmd29) . " bytes\n";
$r = $zk->_command(8, $cmd29);
$raw = $zk->_data_recv;
$resp = strlen($raw) >= 2 ? ord($raw[0]) + ord($raw[1]) * 256 : 0;
echo "Respuesta repack29: $resp\n";

// Tambien probar el formato original de 56 bytes (el que usa jmrashed actualmente)
$byte1 = chr($uid % 256);
$byte2 = chr($uid >> 8);
$cmd56 = implode('', [
    $byte1, $byte2, chr(0),
    str_pad('', 8, chr(0)),
    str_pad($name, 24, chr(0)),
    str_pad(chr(0), 4, chr(0)),
    str_pad(chr(1), 9, chr(0)),
    str_pad((string)$userid, 9, chr(0)),
    str_repeat(chr(0), 15),
]);
echo "Tamano original: " . strlen($cmd56) . " bytes\n";
$r2 = $zk->_command(8, $cmd56);
$raw2 = $zk->_data_recv;
$resp2 = strlen($raw2) >= 2 ? ord($raw2[0]) + ord($raw2[1]) * 256 : 0;
echo "Respuesta original: $resp2\n";

$zk->disconnect();

// Verificar
sleep(1);
$zk2 = new ZKTeco('192.168.0.248', 4370);
$zk2->connect();
$users = $zk2->getUser();
$zk2->disconnect();
foreach ($users as $u) {
    if ((int)$u['uid'] === $uid) {
        echo "ENCONTRADO uid=$uid: userid=" . $u['userid'] . ", nombre=" . $u['name'] . "\n";
    }
}
