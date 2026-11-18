<?php
require __DIR__ . '/vendor/autoload.php';

use Jmrashed\Zkteco\Lib\ZKTeco;
use Jmrashed\Zkteco\Lib\Helper\Util;

$zk = new ZKTeco('192.168.0.248', 4370);
$conn = $zk->connect();
echo "Conecta: "; var_dump($conn);
if (!$conn) die();

// Enviar CMD_DISABLE_DEVICE (1003) manualmente antes de setUser
echo "Disable device: ";
$result = $zk->_command(1003, chr(0));
var_dump($result);

echo "setUser uid=812: ";
var_dump($zk->setUser(812, '812', 'Test', '', 0, 0));

// Rehabilitar con CMD_ENABLE_DEVICE (1002)
echo "Enable device: ";
$result2 = $zk->_command(1002, '');
var_dump($result2);

$zk->disconnect();
