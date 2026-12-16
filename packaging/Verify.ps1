# Runs in Windows PowerShell or PowerShell 7. Uses an isolated Harness workspace.
$ErrorActionPreference = 'Stop'
$binary = Join-Path $PSScriptRoot 'Harness.exe'
if (-not (Test-Path -LiteralPath $binary -PathType Leaf)) {
    throw 'Extract the Harness zip before running this check.'
}
$stopwatch = [Diagnostics.Stopwatch]::StartNew()
$process = Start-Process -FilePath $binary -ArgumentList '-verify-ui' -PassThru
if (-not $process.WaitForExit(45000)) {
    if (-not $process.HasExited) { $process.Kill() }
    throw 'Harness did not exit within 45 seconds. Check for a WebView2 prompt.'
}
$process.Refresh()
if ($process.ExitCode -ne 0) {
    throw "The composer did not load. Check WebView2. Exit code $($process.ExitCode)."
}
Write-Output "Harness opened the composer and closed in $($stopwatch.ElapsedMilliseconds) ms."
Write-Output 'No real microphone, key store, model service or Git host was exercised.'
