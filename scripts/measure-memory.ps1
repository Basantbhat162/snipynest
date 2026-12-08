# Measures SnipyNest's memory and CPU: the app process plus every descendant (WebView2 processes).
# Usage: powershell -NoProfile -File scripts/measure-memory.ps1 [-Seconds 10] [-Name omnicopy]
# Private bytes are the number to compare across builds. Working sets double-count shared pages.
param(
  [int]$Seconds = 10,
  [string]$Name = 'omnicopy'
)
$ErrorActionPreference = 'Stop'

function Get-Tree([string]$RootName) {
  $all = Get-CimInstance Win32_Process
  $roots = $all | Where-Object { $_.Name -ieq "$RootName.exe" }
  if (-not $roots) { throw "$RootName.exe is not running" }
  $ids = New-Object System.Collections.Generic.HashSet[int]
  foreach ($root in $roots) { [void]$ids.Add([int]$root.ProcessId) }
  do {
    $added = 0
    foreach ($process in $all) {
      if ($ids.Contains([int]$process.ParentProcessId) -and $ids.Add([int]$process.ProcessId)) { $added++ }
    }
  } while ($added -gt 0)
  return $ids
}

function Get-Sample($ids) {
  $processes = foreach ($id in $ids) { Get-Process -Id $id -ErrorAction SilentlyContinue }
  [pscustomobject]@{
    Count = @($processes).Count
    WebViews = @($processes | Where-Object { $_.ProcessName -ieq 'msedgewebview2' }).Count
    PrivateMiB = [math]::Round((($processes | Measure-Object PrivateMemorySize64 -Sum).Sum) / 1MB, 1)
    WorkingSetMiB = [math]::Round((($processes | Measure-Object WorkingSet64 -Sum).Sum) / 1MB, 1)
    CpuSeconds = ($processes | ForEach-Object { $_.TotalProcessorTime.TotalSeconds } | Measure-Object -Sum).Sum
  }
}

$ids = Get-Tree $Name
$first = Get-Sample $ids
Start-Sleep -Seconds $Seconds
$last = Get-Sample $ids
[pscustomobject]@{
  Processes = $last.Count
  WebViewProcesses = $last.WebViews
  PrivateMiB = $last.PrivateMiB
  WorkingSetMiB = $last.WorkingSetMiB
  CpuSecondsOverWindow = [math]::Round(($last.CpuSeconds - $first.CpuSeconds), 3)
  WindowSeconds = $Seconds
} | Format-List
