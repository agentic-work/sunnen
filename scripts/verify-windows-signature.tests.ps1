# Tests for Assert-SignToolOutput. No signtool, certificate or Windows needed:
#
#   pwsh -NoProfile -File scripts/verify-windows-signature.tests.ps1
#
# The texts below follow what `signtool verify /pa /v` prints. The names in
# them are made up.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'verify-windows-signature.ps1')

$chain = @'

Verifying: build\bin\Sunnen.exe

Signature Index: 0 (Primary Signature)
Hash of file (sha256): 0000000000000000000000000000000000000000000000000000000000000000

Signing Certificate Chain:
    Issued to: Example Identity Verification Root Certificate Authority
    Issued by: Example Identity Verification Root Certificate Authority
    Expires:   Sun Apr 16 14:44:40 2045
    SHA1 hash: 0000000000000000000000000000000000000000

        Issued to: Example Verified Code Signing PCA
        Issued by: Example Identity Verification Root Certificate Authority
        Expires:   Tue Apr 01 16:15:20 2036
        SHA1 hash: 0000000000000000000000000000000000000000

            Issued to: Example Verified CS CA 01
            Issued by: Example Verified Code Signing PCA
            Expires:   Sat Apr 13 13:31:53 2030
            SHA1 hash: 0000000000000000000000000000000000000000

                Issued to: Example Signer LLC
                Issued by: Example Verified CS CA 01
                Expires:   Thu Dec 10 09:12:11 2026
                SHA1 hash: 0000000000000000000000000000000000000000

'@

$stamped = $chain + @'
The signature is timestamped: Mon Dec 07 09:20:31 2026
Timestamp Verified by:
    Issued to: Example Identity Verification Root Certificate Authority
    Issued by: Example Identity Verification Root Certificate Authority
    Expires:   Sun Apr 16 14:44:40 2045
    SHA1 hash: 0000000000000000000000000000000000000000

        Issued to: Example Public RSA Timestamping CA
        Issued by: Example Identity Verification Root Certificate Authority
        Expires:   Mon Nov 19 16:42:31 2035
        SHA1 hash: 0000000000000000000000000000000000000000

            Issued to: Example Public RSA Time Stamping Authority
            Issued by: Example Public RSA Timestamping CA
            Expires:   Thu Oct 22 16:46:10 2027
            SHA1 hash: 0000000000000000000000000000000000000000


Successfully verified: build\bin\Sunnen.exe

Number of files successfully Verified: 1
Number of warnings: 0
Number of errors: 0
'@

# What signtool prints for a valid signature with no timestamp: exit code 0.
$notStamped = $chain + @'
File is not timestamped.

Successfully verified: build\bin\Sunnen.exe

Number of files successfully Verified: 1
Number of warnings: 0
Number of errors: 0
'@

$failed = 0
function Check([string]$name, [string]$wantError, [scriptblock]$body) {
  $got = ''
  try { & $body } catch { $got = $_.Exception.Message }
  $ok = if ($wantError) { $got -like "*$wantError*" } else { $got -eq '' }
  if ($ok) { Write-Host "ok    $name" }
  else { Write-Host "FAIL  ${name}: wanted '$wantError', got '$got'"; $script:failed++ }
}

Check 'timestamped, expected signer' '' {
  Assert-SignToolOutput -File f -Output $stamped -ExitCode 0 -SignerName 'Example Signer LLC'
}
Check 'timestamped, no signer asked for' '' {
  Assert-SignToolOutput -File f -Output $stamped -ExitCode 0
}
Check 'CRLF line ends' '' {
  Assert-SignToolOutput -File f -Output ($stamped -replace "`r?`n", "`r`n") -ExitCode 0 -SignerName 'Example Signer LLC'
}
# The finding: "File is not timestamped." contains the word "timestamp".
Check 'no timestamp must fail' 'has no timestamp' {
  Assert-SignToolOutput -File f -Output $notStamped -ExitCode 0 -SignerName 'Example Signer LLC'
}
Check 'no timestamp line at all must fail' 'has no timestamp' {
  Assert-SignToolOutput -File f -Output $chain -ExitCode 0
}
Check 'a non-zero exit code must fail' 'failed signtool verify' {
  Assert-SignToolOutput -File f -Output $stamped -ExitCode 1 -SignerName 'Example Signer LLC'
}
Check 'empty output must fail' 'has no timestamp' {
  Assert-SignToolOutput -File f -Output '' -ExitCode 0
}
Check 'another signer must fail' 'not signed by the expected signer' {
  Assert-SignToolOutput -File f -Output $stamped -ExitCode 0 -SignerName 'Someone Else Inc'
}
# A name that is only the start of the real subject is not the signer.
Check 'a prefix of the signer name must fail' 'not signed by the expected signer' {
  Assert-SignToolOutput -File f -Output $stamped -ExitCode 0 -SignerName 'Example Signer'
}
# A name that appears higher in the chain, or only in the timestamp chain, is not the signer.
Check 'an issuing CA is not the signer' 'not signed by the expected signer' {
  Assert-SignToolOutput -File f -Output $stamped -ExitCode 0 -SignerName 'Example Verified CS CA 01'
}
Check 'the timestamp authority is not the signer' 'not signed by the expected signer' {
  Assert-SignToolOutput -File f -Output $stamped -ExitCode 0 -SignerName 'Example Public RSA Time Stamping Authority'
}
Check 'regex characters in the name are literal' 'not signed by the expected signer' {
  Assert-SignToolOutput -File f -Output $stamped -ExitCode 0 -SignerName 'Example Signer ...'
}

if ($failed) { Write-Host "$failed test(s) failed"; exit 1 }
Write-Host 'all signature-check tests passed'
