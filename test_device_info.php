<?php
require __DIR__ . '/vendor/autoload.php';

$zk = new \Jmrashed\Zkteco\Lib\ZKTeco('192.168.0.248', 4370);
$conn = $zk->connect();
if (!$conn) die("No conecta\n");

echo "version: ";      var_dump($zk->version());
echo "platform: ";     var_dump($zk->platform());
echo "fmVersion: ";    var_dump($zk->fmVersion());
echo "deviceName: ";   var_dump($zk->deviceName());
echo "serialNumber: "; var_dump($zk->serialNumber());
echo "osVersion: ";    var_dump($zk->osVersion());

$zk->disconnect();
