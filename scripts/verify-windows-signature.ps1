# Proof that a Windows file is signed the way a release must be. Dot-source it:
#
#   . scripts\verify-windows-signature.ps1
#   Test-WindowsSignature -Path build\bin\Sunnen.exe -SignerName 'Name on the certificate'
#
# Used by the release workflow and by scripts\build-windows.ps1, so the two
# cannot drift apart. scripts\verify-windows-signature.tests.ps1 runs the
# output check against recorded signtool output.

# Assert-SignToolOutput checks what `signtool verify /pa /v <file>` printed
# and its exit code. It throws unless the signature verified, carries a
# timestamp and (when SignerName is given) was issued to exactly that name.
function Assert-SignToolOutput {
  param(
    [Parameter(Mandatory)][string]$File,
    [Parameter(Mandatory)][AllowEmptyString()][string]$Output,
    [Parameter(Mandatory)][int]$ExitCode,
    [string]$SignerName
  )
  if ($ExitCode -ne 0) { throw "$File failed signtool verify" }

  # An untimestamped file still verifies while its certificate is in date, and
  # signtool then prints "File is not timestamped.": a test for the bare word
  # "timestamp" passes either way. Require the positive line and refuse the
  # negative one. Without a timestamp the signature dies with the short-lived
  # signing certificate.
  if ($Output -match 'File is not timestamped' -or $Output -notmatch '(?m)^\s*The signature is timestamped:\s*\S') {
    throw "$File has no timestamp"
  }

  if ($SignerName) {
    # The signing chain is printed root first, before the timestamp section;
    # its last "Issued to:" line is the certificate that signed the file.
    $chain = ($Output -split 'The signature is timestamped:')[0]
    $names = @([regex]::Matches($chain, '(?m)^\s*Issued to:[ \t]*(.*?)\s*$') | ForEach-Object { $_.Groups[1].Value })
    if ($names.Count -eq 0 -or $names[-1] -cne $SignerName) {
      throw "$File is not signed by the expected signer"
    }
  }
}

# Find-SignTool returns the newest x64 signtool.exe of the installed Windows SDKs.
function Find-SignTool {
  $tool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1
  if (-not $tool) { throw 'signtool.exe not found (install the Windows SDK)' }
  $tool.FullName
}

# Test-WindowsSignature runs signtool on each file, prints what it said and
# throws on the first file that fails Assert-SignToolOutput.
function Test-WindowsSignature {
  param(
    [Parameter(Mandatory)][string[]]$Path,
    [string]$SignerName,
    [string]$SignTool
  )
  if (-not $SignTool) { $SignTool = Find-SignTool }
  foreach ($f in $Path) {
    $out = & $SignTool verify /pa /v $f 2>&1 | Out-String
    $code = $LASTEXITCODE
    Write-Host $out
    Assert-SignToolOutput -File $f -Output $out -ExitCode $code -SignerName $SignerName
    Write-Host "verified: $f"
  }
}
