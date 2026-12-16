<#
.SYNOPSIS
  Installs the RuutLedger addon and uploader on Windows and starts the uploader at logon.

.DESCRIPTION
  1. Copies addon\RuutLedger into <WoW>\<flavor>\Interface\AddOns.
  2. Copies the uploader to %LOCALAPPDATA%\RuutLedger\uploader.
  3. Writes %APPDATA%\RuutLedger\config.ini (prompting for the Access service token),
     readable only by you.
  4. Registers a per-user scheduled task "RuutLedger Uploader" that runs at logon,
     hidden (pythonw), and restarts on failure.

  Re-run to update; pass -Uninstall to remove the task and uploader (addon and config stay).
  Written for Windows PowerShell 5.1 and PowerShell 7.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File uploader\install.ps1 -SiteUrl https://ledger.example.com
#>
[CmdletBinding()]
param(
  [string]$SiteUrl,
  [string]$WowDir,          # e.g. C:\Program Files (x86)\World of Warcraft\_forever_
  [switch]$SkipAddon,
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$TaskName = 'RuutLedger Uploader'
$Repo = Split-Path -Parent $PSScriptRoot
$AppDir = Join-Path $env:LOCALAPPDATA 'RuutLedger\uploader'
$CfgDir = Join-Path $env:APPDATA 'RuutLedger'
$CfgFile = Join-Path $CfgDir 'config.ini'

if ($Uninstall) {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  }
  if (Test-Path $AppDir) { Remove-Item -Recurse -Force $AppDir }
  Write-Host "Removed the scheduled task and $AppDir. Left $CfgDir and the addon in place."
  return
}

# --- Python ------------------------------------------------------------------
function Find-Python {
  $candidates = @()
  $py = Get-Command py.exe -ErrorAction SilentlyContinue
  if ($py) {
    $exe = & $py.Source -3 -c "import sys; print(sys.executable)" 2>$null
    if ($LASTEXITCODE -eq 0 -and $exe) { $candidates += $exe.Trim() }
  }
  $p = Get-Command python.exe -ErrorAction SilentlyContinue
  if ($p -and $p.Source -notlike '*WindowsApps*') { $candidates += $p.Source } # skip the Store stub
  foreach ($c in $candidates) {
    $ok = & $c -c "import sys; print(int(sys.version_info >= (3, 9)))" 2>$null
    if ($ok -eq '1') { return $c }
  }
  return $null
}
$Python = Find-Python
if (-not $Python) { throw 'Python 3.9+ not found. Install it from python.org (tick "Add python.exe to PATH"), then re-run.' }
$PythonW = Join-Path (Split-Path -Parent $Python) 'pythonw.exe'
if (-not (Test-Path $PythonW)) { throw "pythonw.exe not found next to $Python" }
Write-Host "Python: $Python"

# --- WoW folder --------------------------------------------------------------
function Find-WowRoots {
  $roots = @()
  foreach ($key in 'HKLM:\SOFTWARE\WOW6432Node\Blizzard Entertainment\World of Warcraft', 'HKLM:\SOFTWARE\Blizzard Entertainment\World of Warcraft') {
    $v = (Get-ItemProperty -Path $key -ErrorAction SilentlyContinue).InstallPath
    if ($v) { $roots += (Split-Path -Parent ($v.TrimEnd('\'))) }
  }
  $roots += "${env:ProgramFiles(x86)}\World of Warcraft", "$env:ProgramFiles\World of Warcraft"
  return $roots | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique
}
if (-not $WowDir) {
  # Flavor folders look like _retail_, _classic_era_, ... The Forever one's name is not documented: list them all.
  $flavors = @()
  foreach ($r in Find-WowRoots) {
    $flavors += Get-ChildItem -Path $r -Directory -Filter '_*_' -ErrorAction SilentlyContinue |
      Where-Object { (Test-Path (Join-Path $_.FullName 'WTF')) -or (Test-Path (Join-Path $_.FullName 'Interface')) }
  }
  if ($flavors.Count -eq 0) { throw 'No WoW install found. Pass -WowDir "<WoW folder>\<_flavor_>".' }
  for ($i = 0; $i -lt $flavors.Count; $i++) { Write-Host ("[{0}] {1}" -f $i, $flavors[$i].FullName) }
  $pick = Read-Host 'Which folder is WoW: Forever? (number)'
  $WowDir = $flavors[[int]$pick].FullName
}
if (-not (Test-Path $WowDir)) { throw "WoW folder not found: $WowDir" }

# --- Addon -------------------------------------------------------------------
if (-not $SkipAddon) {
  $addons = Join-Path $WowDir 'Interface\AddOns'
  New-Item -ItemType Directory -Force -Path $addons | Out-Null
  $dest = Join-Path $addons 'RuutLedger'
  if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
  Copy-Item -Recurse (Join-Path $Repo 'addon\RuutLedger') $dest
  Write-Host "Addon installed: $dest"
}

# --- Uploader ----------------------------------------------------------------
New-Item -ItemType Directory -Force -Path $AppDir | Out-Null
Copy-Item (Join-Path $PSScriptRoot 'uploader.py'), (Join-Path $PSScriptRoot 'lua_sv.py') $AppDir -Force
Write-Host "Uploader installed: $AppDir"

# --- Config (secret never echoed, file readable only by you) -----------------
if (-not (Test-Path $CfgFile)) {
  if (-not $SiteUrl) { $SiteUrl = Read-Host 'Site URL (https://...)' }
  if ($SiteUrl -notmatch '^https://') { throw 'Site URL must start with https://' }
  $clientId = Read-Host 'CF-Access-Client-Id (service token)'
  $secure = Read-Host 'CF-Access-Client-Secret' -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { $secret = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  $sv = Join-Path $WowDir 'WTF\Account\*\SavedVariables\RuutLedger.lua'

  New-Item -ItemType Directory -Force -Path $CfgDir | Out-Null
  New-Item -ItemType File -Force -Path $CfgFile | Out-Null
  # Lock the file down before the secret goes in: owner only, no inherited entries.
  $acl = New-Object System.Security.AccessControl.FileSecurity
  $acl.SetAccessRuleProtection($true, $false)
  $me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
  $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($me, 'FullControl', 'Allow')))
  Set-Acl -Path $CfgFile -AclObject $acl
  $ini = "[ruut-ledger]`r`nsite_url = $SiteUrl`r`nclient_id = $clientId`r`nclient_secret = $secret`r`nsaved_variables = $sv`r`n"
  [IO.File]::WriteAllText($CfgFile, $ini, (New-Object System.Text.UTF8Encoding($false)))
  Remove-Variable secret
  Write-Host "Config written: $CfgFile (only you can read it)"
} else {
  Write-Host "Keeping existing config: $CfgFile"
}

# Check the config and the connection once, visibly, before scheduling it.
& $Python (Join-Path $AppDir 'uploader.py') --once
if ($LASTEXITCODE -ne 0) {
  Write-Warning 'The test upload did not succeed (see above). If the addon has not saved yet, log in, type /rl, then re-run this script.'
}

# --- Scheduled task ----------------------------------------------------------
$action = New-ScheduledTaskAction -Execute $PythonW -Argument ('"{0}"' -f (Join-Path $AppDir 'uploader.py')) -WorkingDirectory $AppDir
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -RestartCount 10 -RestartInterval (New-TimeSpan -Minutes 5) -ExecutionTimeLimit (New-TimeSpan -Seconds 0)
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName
Write-Host "Scheduled task '$TaskName' registered and started. Log: $(Join-Path $CfgDir 'uploader.log')"
