$ErrorActionPreference = 'Stop'
if ($env:CI -ne 'true' -or -not $env:RUNNER_TEMP) { throw 'Run only on a disposable CI Windows machine.' }
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9222 --remote-debugging-address=127.0.0.1'
$installer = Join-Path $PSScriptRoot '..\..\site\downloads\Clipbridge_0.3.2_x64-setup.exe'
$installed = Start-Process -FilePath $installer -ArgumentList '/S' -PassThru -Wait
if ($installed.ExitCode -ne 0) { throw "Baseline installer failed: $($installed.ExitCode)" }
$registration = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' | Where-Object { $_.DisplayName -eq 'Clipbridge' } | Select-Object -First 1
$candidates = @(
  (Join-Path $env:LOCALAPPDATA 'Clipbridge\clipbridge.exe'),
  (Join-Path $env:LOCALAPPDATA 'Programs\Clipbridge\clipbridge.exe')
)
if ($registration.InstallLocation) { $candidates += Join-Path $registration.InstallLocation.Trim('"') 'clipbridge.exe' }
$exe = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $exe) { throw 'Installed Clipbridge executable not found.' }
Write-Output "Baseline version: $((Get-Item $exe).VersionInfo.ProductVersion)"
Get-Process clipbridge -ErrorAction SilentlyContinue | Stop-Process -Force
$app = Start-Process -FilePath $exe -PassThru
try {
  $result = Join-Path $env:RUNNER_TEMP 'windows-upgrade-result.json'
  node (Join-Path $PSScriptRoot 'windows-updater-probe.mjs') $result
  if ($LASTEXITCODE -ne 0) { throw 'Native updater returned an error; inspect windows-upgrade-result.json.' }
  $deadline = (Get-Date).AddSeconds(90)
  do {
    Start-Sleep -Seconds 1
    $version = (Get-Item $exe).VersionInfo.ProductVersion
  } until ($version -ne '0.3.2' -or (Get-Date) -ge $deadline)
  if ($version -eq '0.3.2') { throw 'Installer did not replace the 0.3.2 executable.' }
  Write-Output "Installed version after native upgrade: $version"
} finally {
  Get-Process clipbridge -ErrorAction SilentlyContinue | Stop-Process -Force
}
