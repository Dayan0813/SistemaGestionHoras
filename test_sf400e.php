<?php
require __DIR__ . '/vendor/autoload.php';

use Jmrashed\Zkteco\Lib\ZKTeco;

$zk = new ZKTeco('192.168.0.248', 4370);
$zk->connect();

$uid     = 812;
$userid  = 'TestUser14';  // usar un userid string unico
$name    = 'Test Nuevo';
$priv    = 0;

// Formato pyzk repack73: pack("<BHB8s24sIB7sx24s", 2, uid, privilege, password, name, card, 1, group_id, user_id)
// B = unsigned char (1 byte)
// H = unsigned short little-endian (2 bytes)
// s = char[]
// I = unsigned int (4 bytes)
// x = pad byte

$marker   = chr(2);                          // B: marker = 0x02
$uid_le   = pack('v', $uid);                 // H: uid little-endian 2 bytes
$priv_b   = chr($priv);                      // B: privilege
$password = str_pad('', 8, chr(0));          // 8s: password
$name_p   = str_pad(substr($name,0,24), 24, chr(0)); // 24s: name
$card     = pack('V', 0);                    // I: card number 4 bytes
$grp      = chr(1);                          // B: group_id = 1
$pad7     = str_repeat(chr(0), 7);           // 7x: 7 pad bytes
$pad1     = chr(0);                          // x: 1 pad byte
$userid_p = str_pad(substr($userid,0,24), 24, chr(0)); // 24s: user_id

$cmd73 = $marker . $uid_le . $priv_b . $password . $name_p . $card . $grp . $pad7 . $pad1 . $userid_p;

echo "Tamano paquete repack73: " . strlen($cmd73) . " bytes\n";
echo "Intentando uid=$uid, userid='$userid'...\n";

$r = $zk->_command(8, $cmd73);
$raw = $zk->_data_recv;
$cmdResp = strlen($raw) >= 2 ? ord($raw[0]) + ord($raw[1]) * 256 : 0;
echo "Respuesta: $cmdResp (2000=OK, 2001=ERROR)\n";

$zk->disconnect();

// Verificar
sleep(1);
$zk2 = new ZKTeco('192.168.0.248', 4370);
$zk2->connect();
$users = $zk2->getUser();
$zk2->disconnect();
$found = false;
foreach ($users as $u) {
    if ((int)$u['uid'] === $uid || trim($u['userid']) === $userid) {
        echo "ENCONTRADO: uid=" . $u['uid'] . ", userid=" . $u['userid'] . ", nombre=" . $u['name'] . "\n";
        $found = true;
    }
}
if (!$found) echo "NO registrado\n";
