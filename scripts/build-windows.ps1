# Build the Sunnen Windows installer on a Windows PC.
#
#   scripts\build-windows.ps1            unsigned installer
#   scripts\build-windows.ps1 -Sign      sign Sunnen.exe, rebuild the installer around it, sign the installer
#
# Needs Go, Node, the Wails CLI (go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.1)
# and NSIS (makensis). The result is build\release\Sunnen-<version>-windows-x64-setup.exe.
#
# -Sign uses Azure Artifact Signing with whoever is signed in to `az` (that
# account needs the "Artifact Signing Certificate Profile Signer" role). Give
# the values as parameters or environment variables; none belong in the repo:
#   -Endpoint    AZURE_SIGNING_ENDPOINT   e.g. https://<region>.codesigning.azure.net/
#   -Account     AZURE_SIGNING_ACCOUNT
#   -Profile     AZURE_SIGNING_PROFILE
#   -Dlib        AZURE_SIGNING_DLIB       path to x64\Azure.CodeSigning.Dlib.dll
#                                         (NuGet package Microsoft.Trusted.Signing.Client)
#   -SignerName  WINDOWS_SIGNER_NAME      optional: fail unless the files are issued to this name
param(
  [switch]$Sign,
  [string]$Endpoint = $env:AZURE_SIGNING_ENDPOINT,
  [string]$Account = $env:AZURE_SIGNING_ACCOUNT,
  [string]$Profile = $env:AZURE_SIGNING_PROFILE,
  [string]$Dlib = $env:AZURE_SIGNING_DLIB,
  [string]$SignerName = $env:WINDOWS_SIGNER_NAME
)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

function Step($msg) { Write-Host "`n==> $msg" }
function Need($name, $hint) {
  if (-not (Get-Command $name -ErrorAction SilentlyContinue)) { throw "$name not found ($hint)" }
}

$env:Path = "$env:Path;$env:USERPROFILE\go\bin;${env:ProgramFiles(x86)}\NSIS"
Need wails 'go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.1'
Need makensis 'install NSIS'

$version = (Get-Content wails.json -Raw | ConvertFrom-Json).info.productVersion
# Shown in Settings > About, so two builds of one version can be told apart.
$build = if ($env:SUNNEN_BUILD) { $env:SUNNEN_BUILD } else { (Get-Date).ToUniversalTime().ToString('yyyyMMdd') }
if ($build -notmatch '^[A-Za-z0-9.]{1,24}$') { throw 'SUNNEN_BUILD may hold letters, digits and dots only' }
$exe = 'build\bin\Sunnen.exe'
$out = "build\release\Sunnen-$version-windows-x64-setup.exe"

$signtool = $null
if ($Sign) {
  foreach ($p in 'Endpoint', 'Account', 'Profile', 'Dlib') {
    if (-not (Get-Variable $p -ValueOnly)) { throw "-Sign needs -$p (see the header of this script)" }
  }
  if (-not (Test-Path $Dlib)) { throw "signing dlib not found: $Dlib" }
  $signtool = (Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" |
    Sort-Object FullName -Descending | Select-Object -First 1).FullName
  if (-not $signtool) { throw 'signtool.exe not found (install the Windows SDK)' }
  $meta = Join-Path ([IO.Path]::GetTempPath()) "sunnen-signing-$PID.json"
  # Only the az CLI sign-in is tried, so nothing else on the machine can sign by accident.
  @{ Endpoint = $Endpoint; CodeSigningAccountName = $Account; CertificateProfileName = $Profile
     ExcludeCredentials = @('ManagedIdentityCredential', 'EnvironmentCredential', 'WorkloadIdentityCredential',
       'SharedTokenCacheCredential', 'VisualStudioCredential', 'VisualStudioCodeCredential',
       'AzurePowerShellCredential', 'AzureDeveloperCliCredential', 'InteractiveBrowserCredential')
  } | ConvertTo-Json | Set-Content -Encoding ascii $meta
}

function SignFile($file) {
  & $signtool sign /fd SHA256 /tr http://timestamp.acs.microsoft.com /td SHA256 /d 'Sunnen' /dlib $Dlib /dmdf $meta $file | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "signing $file failed" }
}

# Fails unless the file verifies, carries a timestamp and (with -SignerName) is issued to that name.
. (Join-Path $PSScriptRoot 'verify-windows-signature.ps1')
function VerifyFile($file) {
  Test-WindowsSignature -Path $file -SignerName $SignerName -SignTool $signtool
}

try {
  Step 'Build'
  wails build -clean -platform windows/amd64 -nsis -trimpath -ldflags "-s -w -X main.buildStamp=$build"
  if ($LASTEXITCODE -ne 0) { throw 'wails build failed' }

  if ($Sign) {
    Step 'Sign Sunnen.exe'
    SignFile $exe

    Step 'Rebuild the installer around the signed exe'
    Remove-Item build\bin\*-installer.exe
    Push-Location build\windows\installer
    try {
      # Quoted: unquoted, PowerShell splits -DNAME=value at the '=' and makensis reads the value as its script.
      makensis "-DARG_WAILS_AMD64_BINARY=..\..\bin\Sunnen.exe" project.nsi | Out-Null
      if ($LASTEXITCODE -ne 0) { throw 'makensis failed' }
    } finally { Pop-Location }

    Step 'Sign the installer'
    $installer = (Get-ChildItem build\bin\*-installer.exe).FullName
    SignFile $installer

    Step 'Verify both signatures'
    VerifyFile $exe
    VerifyFile $installer
  }

  New-Item -ItemType Directory -Force build\release | Out-Null
  Copy-Item (Get-ChildItem build\bin\*-installer.exe).FullName $out -Force
  Write-Host "`ndone: $out ($(if ($Sign) { 'signed' } else { 'UNSIGNED' }))"
} finally {
  if ($Sign -and $meta) { Remove-Item $meta -ErrorAction SilentlyContinue }
  # `wails build` renders the tracked installer template in place and empties
  # frontend\dist; put both back so the working tree stays clean.
  if (-not (Test-Path frontend\dist\.gitkeep)) { New-Item -ItemType File frontend\dist\.gitkeep | Out-Null }
  if (Get-Command git -ErrorAction SilentlyContinue) { git checkout -q -- build/windows/installer/wails_tools.nsh 2>$null }
}
