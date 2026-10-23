$ErrorActionPreference = 'Stop'
$executable = Join-Path $PSScriptRoot '..\src-tauri\target\release\clipbridge.exe'
$process = $null
try {
    $process = Start-Process -FilePath $executable -PassThru
    $deadline = (Get-Date).AddSeconds(45)
    do {
        Start-Sleep -Milliseconds 500
        $process.Refresh()
        if ($process.HasExited) { throw "Clipbridge exited during startup: $($process.ExitCode)" }
    } until ($process.MainWindowHandle -ne 0 -or (Get-Date) -ge $deadline)
    if ($process.MainWindowHandle -eq 0) { throw 'Clipbridge never created a visible window.' }
    Write-Output "Windows GUI startup passed: $($process.MainWindowTitle)"
    $second = Start-Process -FilePath $executable -ArgumentList 'clipbridge://smoke-test' -PassThru
    if (-not $second.WaitForExit(15000)) {
        Stop-Process -Id $second.Id -Force
        throw 'Second instance did not hand off to the running app.'
    }
    $process.Refresh()
    if ($process.HasExited) { throw 'Primary instance exited after deep-link handoff.' }
    $consoles = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($process.Id)" |
        Where-Object { $_.Name -in @('cmd.exe', 'powershell.exe', 'conhost.exe') })
    if ($consoles.Count -gt 0) { throw 'Unexpected console child process.' }
    Write-Output 'Single-instance deep-link handoff and no-console checks passed.'
} finally {
    if ($process -and -not $process.HasExited) { Stop-Process -Id $process.Id -Force }
}
