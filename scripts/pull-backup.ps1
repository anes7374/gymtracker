# Zweiter Backup-Ort: holt die neueste Sicherung vom Pi auf den PC.
# Laeuft per Windows-Aufgabenplanung (abends + bei Anmeldung), nur im Heimnetz.
# Ziel: %USERPROFILE%\GymTracker-Backups (bewusst NICHT in OneDrive), behaelt 60 Dateien.
# Einrichten: scripts\pull-backup.ps1 -Install
param([switch]$Install, [string]$Pi = 'anes@192.168.7.121')

$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:USERPROFILE 'GymTracker-Backups'
$log = Join-Path $dir 'pull.log'
$keep = 60
New-Item -ItemType Directory -Force $dir | Out-Null

function Write-Log($msg) {
  $line = '{0:yyyy-MM-dd HH:mm}  {1}' -f (Get-Date), $msg
  Add-Content -Path $log -Value $line -Encoding UTF8
  # Log kurz halten
  $all = Get-Content $log -Encoding UTF8
  if ($all.Count -gt 300) { $all | Select-Object -Last 200 | Set-Content $log -Encoding UTF8 }
  Write-Output $line
}

if ($Install) {
  $ps = "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"
  $arg = "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSCommandPath`""
  $action = New-ScheduledTaskAction -Execute $ps -Argument $arg
  $triggers = @(
    (New-ScheduledTaskTrigger -Daily -At '21:00'),
    (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME)
  )
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew
  $settings.RunOnlyIfNetworkAvailable = $true
  Register-ScheduledTask -TaskName 'GymTracker Backup holen' -Action $action -Trigger $triggers -Settings $settings `
    -Description 'Holt die neueste GymTracker-Sicherung vom Raspberry Pi (nur im Heimnetz).' -Force | Out-Null
  Write-Output "Aufgabe 'GymTracker Backup holen' eingerichtet (taeglich 21:00 und bei Anmeldung)."
  exit 0
}

$ssh = "$env:WINDIR\System32\OpenSSH\ssh.exe"
$src = '/var/lib/private/gymtracker/backups'
try {
  # Name der neuesten Sicherung
  $name = & $ssh -o BatchMode=yes -o ConnectTimeout=8 $Pi "sudo sh -c 'ls -1 $src | grep -E ^backup-.*\.json$ | tail -n 1'" 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $name) { Write-Log 'Pi nicht erreichbar (nicht im Heimnetz?) - naechstes Mal.'; exit 0 }
  $name = "$name".Trim()
  if ($name -notmatch '^backup-[0-9TZ:\-]+\.json$') { Write-Log "Unerwarteter Dateiname: $name"; exit 1 }
  $dest = Join-Path $dir $name
  if (Test-Path $dest) { Write-Log "Schon da: $name"; exit 0 }

  # Als Base64 holen, damit Umlaute unterwegs nicht kaputtgehen
  $b64 = & $ssh -o BatchMode=yes -o ConnectTimeout=8 $Pi "sudo base64 -w0 $src/$name" 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $b64) { Write-Log 'Abholen fehlgeschlagen.'; exit 1 }
  $bytes = [Convert]::FromBase64String(("$b64").Trim())
  $text = [Text.Encoding]::UTF8.GetString($bytes)
  $json = $text | ConvertFrom-Json
  if ($json.format -ne 'gymtracker-backup') { Write-Log 'Datei ist kein GymTracker-Backup - verworfen.'; exit 1 }

  $tmp = "$dest.part"
  [IO.File]::WriteAllBytes($tmp, $bytes)
  Move-Item -Force $tmp $dest

  # Alte aufraeumen
  Get-ChildItem $dir -Filter 'backup-*.json' | Sort-Object Name -Descending | Select-Object -Skip $keep | Remove-Item -Force
  Write-Log ("Geholt: {0} ({1:N0} KB)" -f $name, ($bytes.Length / 1KB))
} catch {
  Write-Log "Fehler: $($_.Exception.Message)"
  exit 1
}
