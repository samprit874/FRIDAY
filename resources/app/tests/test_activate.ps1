$w = New-Object -ComObject WScript.Shell
$s1 = $w.AppActivate('Spotify Free')
Write-Host "AppActivate 'Spotify Free': $s1"

$s2 = $w.AppActivate(21912)
Write-Host "AppActivate PID 21912: $s2"
