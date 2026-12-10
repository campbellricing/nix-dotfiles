[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$keys = @(
  'HKCU:\Software\Python\PythonCore\*\InstallPath',
  'HKLM:\Software\Python\PythonCore\*\InstallPath',
  'HKLM:\Software\WOW6432Node\Python\PythonCore\*\InstallPath'
)
Get-Item -Path $keys -ErrorAction SilentlyContinue | ForEach-Object {
  $exe = $_.GetValue('ExecutablePath')
  $dir = $_.GetValue('')
  if (-not $exe -and $dir) { $exe = Join-Path $dir 'python.exe' }
  if ($exe -and (Test-Path -LiteralPath $exe -PathType Leaf)) { $exe }
} | Select-Object -Unique
$scanDirs = @('C:\Program Files\Python', 'C:\Program Files (x86)\Python')
if ($env:LOCALAPPDATA) { $scanDirs = @((Join-Path $env:LOCALAPPDATA 'Programs\Python')) + $scanDirs }
$scanDirs | Where-Object { $_ -and (Test-Path $_) } | ForEach-Object {
  Get-ChildItem $_ -Directory -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName 'python.exe' }
} | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf }
exit 0
