# What the sandbox has put on this PC. Changes nothing. Run before and after the trial, then compare.
#   .\scripts\state.ps1 > before.json
param([string[]]$Folders = @('C:\ProgramData', 'C:\Windows\Temp', 'C:\', 'D:\', 'D:\5ilence-sbx-test', 'D:\5ilence-spike', 'D:\5ilence-sbx-trial', 'D:\Git-work\Git'))
$ErrorActionPreference = 'Stop'
$user = Get-LocalUser -Name 'silence-sbx' -ErrorAction SilentlyContinue
$sid = if ($user) { $user.SID.Value } else { '' }
$rules = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy\FirewallRules').PSObject.Properties |
  Where-Object { $_.Value -match '5ilence|silence-sbx' } | ForEach-Object { ($_.Value -split '\|' | Where-Object { $_ -match '^(Name|Dir|Active|Action)=' }) -join ' ' } | Sort-Object
$aces = foreach ($f in $Folders) {
  if (-not (Test-Path $f)) { continue }
  foreach ($a in (Get-Acl $f).Access) {
    $who = $a.IdentityReference.Value
    if ($who -match 'silence-sbx' -or ($sid -and $who -eq $sid)) { "$f : $($a.AccessControlType) $($a.FileSystemRights) inherited=$($a.IsInherited)" }
  }
}
[ordered]@{
  account    = if ($user) { "$($user.Name) enabled=$($user.Enabled)" } else { $null }
  hidden     = [bool](Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon\SpecialAccounts\UserList' -Name 'silence-sbx' -ErrorAction SilentlyContinue)
  profile    = Test-Path 'C:\Users\silence-sbx'
  firewall   = @($rules)
  aces       = @($aces)
  folders    = @("$env:ProgramData\silence-sbx", 'D:\5ilence-sbx-test', 'D:\5ilence-spike', 'D:\5ilence-sbx-trial' | Where-Object { Test-Path $_ })
  programs   = @(Get-ChildItem "$env:ProgramData\silence-sbx" -Directory -ErrorAction SilentlyContinue | ForEach-Object Name)
  processes  = @(Get-CimInstance Win32_Process -Filter "Name like 'silence-sandbox%'" | ForEach-Object Name)
  secrets    = @(Get-ChildItem "$env:LOCALAPPDATA\silence\sandbox" -ErrorAction SilentlyContinue | ForEach-Object Name)
} | ConvertTo-Json -Depth 4
