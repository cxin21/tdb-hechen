$ErrorActionPreference = 'Continue'
. 'D:\TDB\etc\tdb-services.common.ps1'
$owned = Start-AllTdbServices -HealthTimeoutSeconds 240 -Only 'tdai-core'
Write-Host ('OWNED=' + ($owned | ConvertTo-Json -Compress))
Write-Host ('FAILED=' + ($script:TdbLastStartFailures | ConvertTo-Json -Compress))
curl.exe -s -o NUL -w 'HEALTH=%{http_code}\n' --max-time 3 'http://127.0.0.1:8420/health'