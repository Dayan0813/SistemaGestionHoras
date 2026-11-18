<?php
require __DIR__ . '/vendor/autoload.php';

use Jmrashed\Zkteco\Lib\Helper\Util;

$uid = 812;
$userid = '812';
$name = 'Test';
$password = '';
$cardno = 0;

echo "uid check (must be 1-65535): " . ((int)$uid === 0 || (int)$uid > 65535 ? 'FALLA' : 'OK') . "\n";
echo "userid length (max 9): " . strlen($userid) . " -> " . (strlen($userid) > 9 ? 'FALLA' : 'OK') . "\n";
echo "name length (max 24): " . strlen($name) . " -> " . (strlen($name) > 24 ? 'FALLA' : 'OK') . "\n";
echo "password length (max 8): " . strlen($password) . " -> " . (strlen($password) > 8 ? 'FALLA' : 'OK') . "\n";
echo "cardno strlen (max 10): " . strlen($cardno) . " -> " . (strlen($cardno) > 10 ? 'FALLA' : 'OK') . "\n";

// Simular lo que hace setUser con cardno
$cardnoHex = dechex($cardno);
echo "\ncardno dechex: '$cardnoHex'\n";
$reversed = Util::reverseHex($cardnoHex);
echo "cardno reverseHex: '$reversed' (len=" . strlen($reversed) . ")\n";

// hex2bin requiere longitud par
if (strlen($reversed) % 2 !== 0) {
    echo "PROBLEMA: reverseHex produce longitud impar -> hex2bin fallara\n";
    $reversed = str_pad($reversed, strlen($reversed) + 1, '0', STR_PAD_LEFT);
    echo "Corregido: '$reversed'\n";
}
$bin = hex2bin($reversed);
echo "hex2bin result: len=" . strlen($bin) . "\n";

// Ahora intentar enviar el comando directamente
$zk = new \Jmrashed\Zkteco\Lib\ZKTeco('192.168.0.248', 4370);
$conn = $zk->connect();
echo "\nConecta: "; var_dump($conn);
if ($conn) {
    // Construir el command_string manualmente igual que User::set pero con cardno corregido
    $byte1 = chr((int)($uid % 256));
    $byte2 = chr((int)($uid >> 8));
    $cardnoBin = hex2bin(str_pad($reversed, 8, '0', STR_PAD_LEFT));

    $command_string = implode('', [
        $byte1,
        $byte2,
        chr(0), // role = user
        str_pad('', 8, chr(0)), // password
        str_pad($name, 24, chr(0)), // name
        str_pad($cardnoBin, 4, chr(0)), // cardno
        str_pad(chr(1), 9, chr(0)),
        str_pad($userid, 9, chr(0)),
        str_repeat(chr(0), 15),
    ]);

    echo "CMD_SET_USER manual: ";
    $r = $zk->_command(8, $command_string);
    var_dump($r);

    $zk->disconnect();
}
