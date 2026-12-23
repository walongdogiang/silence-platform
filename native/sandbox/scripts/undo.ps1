# Takes the sandbox off this PC: account, firewall rules, loopback filter, access rules, folders.
# Without -Really it only says what it would do. -Really needs an elevated PowerShell opened by
# the same Windows user who installed it.
param([switch]$Really)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $here 'target\release\silence-sandbox.exe'
if (-not (Test-Path $exe)) { $exe = Join-Path $here 'target\debug\silence-sandbox.exe' }
$folders = @('D:\5ilence-sbx-trial', 'D:\5ilence-sbx-test', 'D:\5ilence-spike') | Where-Object { Test-Path $_ }
$rules = @('5ilence spike: block sandbox outbound', '5ilence sandbox: block outbound', '5ilence sandbox: block inbound', '5ilence sandbox: no file sharing to the internet')

Write-Output '1. Stop every process of silence-sbx'
Write-Output "2. $exe uninstall  (local port filter, network logon ban, access rules of granted folders, C:\ProgramData, C:\Windows\Temp; Windows profile; firewall rule; account; $env:ProgramData\silence-sbx; saved password)"
Write-Output "3. Remove leftover firewall rules: $($rules -join '; ')"
Write-Output "4. Delete trial folders: $($folders -join '; ')"
if (-not $Really) { Write-Output ''; Write-Output 'Nothing changed. Run again with -Really in an elevated PowerShell.'; return }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Open PowerShell as administrator first.' }
Get-CimInstance Win32_Process | ForEach-Object {
  $o = Invoke-CimMethod -InputObject $_ -MethodName GetOwner -ErrorAction SilentlyContinue
  if ($o.User -eq 'silence-sbx') { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}
& $exe uninstall
if ($LASTEXITCODE -ne 0) { Write-Warning 'uninstall reported errors, see above' }
foreach ($r in $rules) { Remove-NetFirewallRule -DisplayName $r -ErrorAction SilentlyContinue }
foreach ($f in $folders) { Remove-Item -LiteralPath $f -Recurse -Force }
Write-Output 'Done. Compare with scripts\state.ps1.'
