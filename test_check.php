<?php
require __DIR__ . '/vendor/autoload.php';

use Jmrashed\Zkteco\Lib\ZKTeco;

$zk = new ZKTeco('192.168.0.248', 4370);
$zk->connect();
$users = $zk->getUser();
$zk->disconnect();

$uid_buscar = 813;
echo "Buscando uid=$uid_buscar:\n";
foreach ($users as $u) {
    if ((int)$u['uid'] === $uid_buscar) {
        echo "EXISTE: uid=" . $u['uid'] . ", userid=" . $u['userid'] . ", nombre=" . $u['name'] . "\n";
    }
}

// Tambien buscar uid=812 (el del test anterior)
foreach ($users as $u) {
    if ((int)$u['uid'] === 812) {
        echo "uid=812 existe: userid=" . $u['userid'] . ", nombre=" . $u['name'] . "\n";
    }
}

// Mostrar los 5 ultimos uids numericos mas altos (menores a 1000)
$normales = array_filter($users, fn($u) => (int)$u['uid'] < 1000);
usort($normales, fn($a,$b) => (int)$b['uid'] - (int)$a['uid']);
echo "\nUltimos 5 uids < 1000:\n";
foreach (array_slice($normales, 0, 5) as $u) {
    echo "  uid=" . $u['uid'] . ", userid=" . $u['userid'] . ", nombre=" . $u['name'] . "\n";
}
