$c = Get-NetTCPConnection -LocalPort 8420 -State Listen -ErrorAction SilentlyContinue
foreach($x in $c){ $p = Get-Process -Id $x.OwningProcess -ErrorAction SilentlyContinue; if($p){ '{0} pid={1} start={2:yyyy-MM-dd HH:mm:ss}' -f '8420', $p.Id, $p.StartTime } }
$q = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*src/gateway/server.ts*' }
foreach($x in $q){ 'node server.ts pid=' + $x.ProcessId + ' created=' + $x.CreationDate }