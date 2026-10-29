$ErrorActionPreference = 'Stop'
if ($env:CI -ne 'true' -or -not $env:RUNNER_TEMP) { throw 'Run only on a disposable CI Windows machine.' }
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9222 --remote-debugging-address=127.0.0.1'
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $env:RUNNER_TEMP 'clipbridge-upgrade-webview'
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
$baselineVersion = (Get-Item $exe).VersionInfo.ProductVersion
$expectedVersion = (Invoke-RestMethod 'https://clipbridge.duckdns.org/updates/latest.json').version
if (-not $baselineVersion.StartsWith('0.3.2')) { throw 'Unexpected baseline version.' }
Write-Output "Baseline version: $baselineVersion"
Get-Process clipbridge -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.Id -Force; $_.WaitForExit(10000) | Out-Null }
$start = [System.Diagnostics.ProcessStartInfo]::new($exe)
$start.UseShellExecute = $false
$start.Environment['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'] = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
$start.Environment['WEBVIEW2_USER_DATA_FOLDER'] = $env:WEBVIEW2_USER_DATA_FOLDER
$app = [System.Diagnostics.Process]::Start($start)
try {
  $windowDeadline = (Get-Date).AddSeconds(45)
  do {
    Start-Sleep -Milliseconds 500
    $app.Refresh()
    if ($app.HasExited) { throw "Baseline app exited: $($app.ExitCode)" }
  } until ($app.MainWindowHandle -ne 0 -or (Get-Date) -ge $windowDeadline)
  Write-Output "Baseline window: $($app.MainWindowTitle)"
  $webviews = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'")
  Write-Output "WebView processes: $($webviews.Count); debugger flag present: $([bool]($webviews | Where-Object { $_.CommandLine -like '*remote-debugging-port=9222*' }))"
  $result = Join-Path $env:RUNNER_TEMP 'windows-upgrade-result.json'
  node (Join-Path $PSScriptRoot 'windows-updater-probe.mjs') $result
  if ($LASTEXITCODE -ne 0) { throw 'Native updater returned an error; inspect windows-upgrade-result.json.' }
  $deadline = (Get-Date).AddSeconds(90)
  do {
    Start-Sleep -Seconds 1
    $version = if (Test-Path $exe) { (Get-Item $exe).VersionInfo.ProductVersion } else { $null }
  } until (($version -and $version -ne $baselineVersion) -or (Get-Date) -ge $deadline)
  if (-not $version -or -not $version.StartsWith($expectedVersion)) { throw "Installer did not replace the baseline executable with $expectedVersion; found $version" }
  Write-Output "Installed version after native upgrade: $version"
} finally {
  Get-Process clipbridge -ErrorAction SilentlyContinue | Stop-Process -Force
}
