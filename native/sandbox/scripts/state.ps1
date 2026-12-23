# What the sandbox has put on this PC. Changes nothing. Run before and after, then compare.
#   .\scripts\state.ps1 > before.json
# In an administrator PowerShell it also lists the port filter; otherwise that says "unknown".
$ErrorActionPreference = 'Stop'
$name = 'silence-sbx'
$user = Get-LocalUser -Name $name -ErrorAction SilentlyContinue
$record = Join-Path $env:LOCALAPPDATA 'silence\sandbox\state.json'
$sid = if ($user) { $user.SID.Value } elseif (Test-Path $record) { (Get-Content $record -Raw | ConvertFrom-Json).user_sid } else { '' }
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

$rules = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy\FirewallRules').PSObject.Properties |
  Where-Object { $_.Value -match '5ilence|silence-sbx' } | ForEach-Object { ($_.Value -split '\|' | Where-Object { $_ -match '^(Name|Dir|Active|Action)=' }) -join ' ' } | Sort-Object

# Every drive, its top folders, and the shared places of Windows.
$look = @(Get-Volume | Where-Object { $_.DriveLetter -and $_.DriveType -in 'Fixed', 'Removable' } | ForEach-Object { $r = "$($_.DriveLetter):\"; $r; Get-ChildItem $r -Force -ErrorAction SilentlyContinue | ForEach-Object FullName })
$look += 'C:\Users\Public', 'C:\Windows\Temp', 'C:\ProgramData\Microsoft'
$acl = [ordered]@{}
$ours = foreach ($p in $look) {
  try { $a = Get-Acl -LiteralPath $p } catch { continue }
  $sddl = $a.Sddl
  # Without our entries, so it stays comparable while the sandbox is installed.
  if ($sid) { $sddl = [regex]::Replace($sddl, "\([^()]*$([regex]::Escape($sid))\)", '') }
  $acl[$p] = $sddl
  foreach ($e in $a.Access) { $w = $e.IdentityReference.Value; if ($w -match $name -or ($sid -and $w -eq $sid)) { "$p : $($e.AccessControlType) $($e.FileSystemRights)" } }
}
if (-not $acl.Count) { throw 'no access list could be read' } # started from PowerShell 7 it misses Get-Acl: clear PSModulePath first
$filters = 'unknown (needs an administrator)'
if ($admin) {
  $tmp = Join-Path $env:TEMP "wfp-$PID.xml"
  netsh wfp show filters file="$tmp" | Out-Null
  $filters = @(Select-String -Path $tmp -Pattern '5ilence sandbox' -SimpleMatch).Count
  Remove-Item $tmp
}
[ordered]@{
  account   = if ($user) { "$name enabled=$($user.Enabled)" } else { $null }
  hidden    = [bool](Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon\SpecialAccounts\UserList' -Name $name -ErrorAction SilentlyContinue)
  profile   = Test-Path "C:\Users\$name"
  firewall  = @($rules)
  filters   = $filters
  entries   = @($ours)
  folder    = Test-Path "$env:ProgramData\$name"
  processes = @(Get-CimInstance Win32_Process -Filter "Name like 'silence-sandbox-%'" | ForEach-Object Name)
  record    = @(Get-ChildItem (Split-Path $record) -ErrorAction SilentlyContinue | Where-Object Name -in 'state.json', 'cred.bin' | ForEach-Object Name)
  access    = $acl
} | ConvertTo-Json -Depth 4
