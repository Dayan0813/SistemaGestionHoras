<?php
require __DIR__ . '/vendor/autoload.php';

use Jmrashed\Zkteco\Lib\ZKTeco;

$zk = new ZKTeco('192.168.0.248', 4370);
$zk->connect();
$users = $zk->getUser();
$zk->disconnect();

// Mostrar los primeros 10 para entender la relacion uid vs userid
echo "Primeros 10 usuarios (uid vs userid):\n";
$i = 0;
foreach ($users as $u) {
    echo "  uid=" . $u['uid'] . " | userid=" . $u['userid'] . " | nombre=" . $u['name'] . "\n";
    if (++$i >= 10) break;
}

// Encontrar el maximo userid numerico existente
$maxUserid = 0;
$useridsExistentes = [];
foreach ($users as $u) {
    $useridsExistentes[] = (int) trim($u['userid']);
    if ((int)trim($u['userid']) > $maxUserid) {
        $maxUserid = (int)trim($u['userid']);
    }
}
echo "\nMax userid numerico: $maxUserid\n";

// Encontrar el maximo uid
$maxUid = 0;
$uidsExistentes = [];
foreach ($users as $u) {
    $uidsExistentes[] = (int)$u['uid'];
    if ((int)$u['uid'] > $maxUid) $maxUid = (int)$u['uid'];
}
echo "Max uid: $maxUid\n";

// Primer uid libre
$uid = 1;
while (in_array($uid, $uidsExistentes)) $uid++;
echo "Primer uid libre: $uid\n";

// Primer userid libre
$userid = 1;
while (in_array($userid, $useridsExistentes)) $userid++;
echo "Primer userid libre: $userid\n";

// Intentar crear con uid libre Y userid libre (distintos)
echo "\nIntentando: uid=$uid, userid='$userid', nombre=TestNuevo\n";
$zk2 = new ZKTeco('192.168.0.248', 4370);
$zk2->connect();
$byte1 = chr($uid % 256);
$byte2 = chr($uid >> 8);
$useridStr = (string)$userid;
$cmd = implode('', [
    $byte1, $byte2, chr(0),
    str_pad('', 8, chr(0)),
    str_pad('TestNuevo', 24, chr(0)),
    str_repeat(chr(0), 4),
    chr(1), chr(0),
    str_pad('', 28, chr(0)),
    str_pad($useridStr, 9, chr(0)),
    str_repeat(chr(0), 15),
]);
$r = $zk2->_command(8, $cmd);
$raw = $zk2->_data_recv;
$cmdResp = strlen($raw) >= 2 ? ord($raw[0]) + ord($raw[1]) * 256 : 0;
echo "Respuesta: $cmdResp (2000=OK, 2001=ERROR)\n";
$zk2->disconnect();
