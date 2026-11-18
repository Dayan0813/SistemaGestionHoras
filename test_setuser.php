<?php
require __DIR__ . '/vendor/autoload.php';

$zk = new \Jmrashed\Zkteco\Lib\ZKTeco('192.168.0.248', 4370);

echo "Conectando...\n";
$conn = $zk->connect();
var_dump($conn);

if ($conn) {
    echo "\nUsuarios existentes (primeros 5):\n";
    $users = $zk->getUser();
    $uids = [];
    foreach ($users as $u) {
        $uids[] = (int) $u['uid'];
    }
    sort($uids);
    echo "Total usuarios: " . count($uids) . "\n";
    echo "Primeros UIDs: " . implode(', ', array_slice($uids, 0, 10)) . "\n";
    echo "Ultimos UIDs: " . implode(', ', array_slice($uids, -10)) . "\n";

    // Buscar primer UID libre
    $uid = 1;
    while (in_array($uid, $uids)) { $uid++; }
    echo "\nPrimer UID libre: $uid\n";

    echo "\nIntentando setUser con uid=$uid...\n";
    $result = $zk->setUser($uid, (string)$uid, 'TestPHP', '', 0, 0);
    echo "Resultado setUser: ";
    var_dump($result);

    $zk->disconnect();
}
