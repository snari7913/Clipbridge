$ErrorActionPreference = 'Stop'
if ($env:CI -ne 'true' -or -not $env:RUNNER_TEMP) { throw 'Run only on a disposable CI Windows machine.' }
$installer = Join-Path $PSScriptRoot '..\..\site\downloads\Clipbridge_0.3.2_x64-setup.exe'
$installed = Start-Process -FilePath $installer -ArgumentList '/S' -PassThru -Wait
if ($installed.ExitCode -ne 0) { throw "Baseline installer failed: $($installed.ExitCode)" }
$registration = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' | Where-Object { $_.DisplayName -eq 'Clipbridge' } | Select-Object -First 1
$candidates = @((Join-Path $env:LOCALAPPDATA 'Clipbridge\clipbridge.exe'), (Join-Path $env:LOCALAPPDATA 'Programs\Clipbridge\clipbridge.exe'))
if ($registration.InstallLocation) { $candidates += Join-Path $registration.InstallLocation.Trim('"') 'clipbridge.exe' }
$exe = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $exe) { throw 'Installed Clipbridge executable not found.' }
$baselineVersion = (Get-Item $exe).VersionInfo.ProductVersion
$expectedVersion = (Invoke-RestMethod 'https://clipbridge.duckdns.org/updates/latest.json').version
if (-not $baselineVersion.StartsWith('0.3.2')) { throw 'Unexpected baseline version.' }
$trustedKey = (Get-Content (Join-Path $PSScriptRoot '..\..\src-tauri\tauri.conf.json') -Raw | ConvertFrom-Json).plugins.updater.pubkey
$containsKey = [Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($exe)).Contains($trustedKey)
Write-Output "Baseline version: $baselineVersion; baseline contains current updater public key: $containsKey"
Get-Process clipbridge -ErrorAction SilentlyContinue | Stop-Process -Force
$env:TAURI_CONFIG = '{"version":"0.3.2","app":{"windows":[]}}'
$env:CLIPBRIDGE_UPGRADE_RESULT = Join-Path $env:RUNNER_TEMP 'windows-upgrade-result.json'
Add-Content src-tauri/Cargo.toml @'

[features]
updater-smoke = []
[[bin]]
name = "updater-smoke"
path = "../.github/scripts/windows-updater-smoke.rs"
required-features = ["updater-smoke"]
'@
cargo run --locked --manifest-path src-tauri/Cargo.toml --bin updater-smoke --features updater-smoke,tauri/custom-protocol
if ($LASTEXITCODE -ne 0) { throw 'Native updater failed; inspect windows-upgrade-result.json.' }
$deadline = (Get-Date).AddSeconds(90)
do {
  Start-Sleep -Seconds 1
  $version = if (Test-Path $exe) { (Get-Item $exe).VersionInfo.ProductVersion } else { $null }
} until (($version -and $version -ne $baselineVersion) -or (Get-Date) -ge $deadline)
Get-Process clipbridge -ErrorAction SilentlyContinue | Stop-Process -Force
if (-not $version -or -not $version.StartsWith($expectedVersion)) { throw "Installer did not replace baseline with $expectedVersion; found $version" }
@{ok=$true;from=$baselineVersion;to=$version} | ConvertTo-Json | Set-Content $env:CLIPBRIDGE_UPGRADE_RESULT
Write-Output "Native updater installed version: $version"
