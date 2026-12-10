# Release signing: Windows and macOS universal

How Sunnen installers are signed, in GitHub Actions and on a local build
machine. No identity, team ID, key ID or account detail belongs in this
repository: every such value is a secret or a variable of the `release`
environment (CI) or a line in a credentials file outside the repository
(local builds).

A signed build names its signer. The macOS signature carries the Developer ID
name and team ID of the certificate; the Windows signature carries the subject
of the Azure certificate profile. Anyone who has the installer can read both.
Sign with an identity you are content to publish, or ship unsigned.

## Secrets and variables (environment `release`)

| Name | Kind | What |
|---|---|---|
| `APPLE_CERTIFICATE` | secret | base64 of the Developer ID Application .p12 (legacy PKCS#12 encryption; macOS `security import` rejects OpenSSL 3's default) |
| `APPLE_CERTIFICATE_PASSWORD` | secret | its password |
| `APPLE_SIGNING_IDENTITY` | secret | the full identity string, `Developer ID Application: <name> (<team id>)` |
| `APPLE_API_ISSUER` | secret | App Store Connect issuer UUID |
| `APPLE_API_KEY` | secret | App Store Connect key ID |
| `APPLE_API_KEY_P8` | secret | contents of the `AuthKey_<id>.p8` file |
| `AZURE_TENANT_ID` / `AZURE_CLIENT_ID` / `AZURE_CLIENT_SECRET` | secrets | a service principal holding only *Artifact Signing Certificate Profile Signer* on the one certificate profile |
| `AZURE_SIGNING_ENDPOINT` / `AZURE_SIGNING_ACCOUNT` / `AZURE_SIGNING_PROFILE` | variables | the Azure Artifact Signing endpoint, account and certificate profile |
| `WINDOWS_SIGNER_NAME` | variable | the name the Windows certificate is issued to; the workflow fails if a signed file is issued to anyone else |

Only the `sign-exe`, `sign-windows` and `sign-macos` jobs of the release
workflow name the environment, and each secret is passed to the one step that
needs it.

### Who can reach the secrets (repository settings, required)

The workflow file runs from the tagged commit, so nothing written in it can
protect the secrets from someone who can push a tag: their commit can rewrite
the workflow. The protection is in the repository settings, and a release is
not safe to sign until all three are set:

1. **Settings > Environments > release > Required reviewers:** the owner.
   Every signing job then waits for a click, and the reviewer sees which tag
   and commit asked. Turn on *Prevent self-review* if anyone else can push.
2. **Settings > Environments > release > Deployment branches and tags:**
   *Selected branches and tags*, with the one tag rule `v*`.
3. **Settings > Rules > Rulesets > New tag ruleset** for `v*`: restrict
   creations, updates and deletions to the owner (bypass list: repository
   admin only). Without it, anyone with write access can create a `v*` tag on
   any commit.

The workflow adds checks that catch mistakes, not attackers: the tag must
match `productVersion` in `wails.json`, a release tag (`v1.2.1`) must be on the
default branch, and a pre-release tag (`v1.2.1-rc.1`) on the default branch or
a `release-*` branch.

### What each job may do

| Job | Runs | Secrets |
|---|---|---|
| `build-windows`, `build-macos` | npm, Go modules, the Wails CLI, NSIS (pinned) | none |
| `sign-exe` | downloads `Sunnen.exe`, installs the pinned signer, signs, verifies, signs out of Azure | Azure |
| `package-windows` | NSIS (pinned) builds the installer around the signed exe | none |
| `sign-windows` | signs the installer, verifies both files, names the result | Azure |
| `sign-macos` | signs, notarises and packages the app from `build-macos` | Apple |
| `publish` | attaches the files to a draft release | the write token only |

The signing jobs check out one file each (the signature check, the
entitlements) and never the project. What remains trusted: the pinned signer
crate and its locked dependencies, and the `package-windows` job, whose
installer is signed as it comes (the exe beside it is verified again, the copy
inside the installer is not).

### Names say what a file is

Without the Apple secrets the macOS disk image is ad-hoc signed and its name
ends in `-NOT-NOTARIZED`. A Windows installer that does not verify as signed
is named `...-setup-UNSIGNED.exe`; the draft's notes warn about both. A
release tag (no dash) fails outright when Windows signing is not set up; only
a pre-release can produce an UNSIGNED installer. Never distribute either.

The workflow only ever fills in a **draft**. If the tag's release is already
published it stops: published files are not replaced. Cut a new version.

A client secret that begins with `-` cannot be used: the signing CLI passes it
to `az login -p`, which reads it as a flag. Reset the credential until it does
not start with a dash.

## macOS

1. Build one universal binary: `wails build -platform darwin/universal`.
   Every Mach-O file in the bundle must hold both architectures
   (`lipo -archs <file>`).
2. Sign inside out with the hardened runtime, a secure timestamp and
   `build/darwin/entitlements.plist`.
3. Make the disk image with `hdiutil` (nothing that scripts Finder: AppleScript
   hangs on a headless machine).
4. Notarise and staple both the app and the disk image, then prove it:
   `spctl -a -vvv -t exec <app>` must say `source=Notarized Developer ID`.
5. In CI the certificate goes into a throwaway keychain that is deleted in an
   `if: always()` step.

Order matters: sign, notarise, staple, verify. Signing anything after
notarising invalidates the ticket.

### Local build machine

`scripts/release-macos.sh` does all of the above on a Mac. It reads a
credentials file (default `~/.sunnen-signing/macos.env`, or the path in
`SUNNEN_SIGNING_ENV`) that sets:

```sh
APPLE_SIGNING_IDENTITY="Developer ID Application: <name> (<team id>)"
APPLE_KEYCHAIN=/path/to/build.keychain-db      # holds the identity
APPLE_KEYCHAIN_PASSWORD=...
# notarisation, either an App Store Connect API key:
APPLE_API_KEY=/path/to/AuthKey_<id>.p8
APPLE_API_KEY_ID=...
APPLE_API_ISSUER=...
# or a profile saved with `xcrun notarytool store-credentials`:
APPLE_KEYCHAIN_PROFILE=...
```

Keep that file mode 600 and out of every repository. The script unlocks only
the build keychain, so it runs over ssh with nobody logged in at the screen.
The values are read as shell variables and not exported, so the build's child
processes (npm scripts, the Wails CLI) do not see them, and the keychain
password is fed to `security -i` on standard input, never as a command-line
argument. It must not contain a double quote, a backslash or a line break.

`scripts/notarize-release.sh <tag>` takes the disk image CI attached to a
release, checks that it is signed by `APPLE_SIGNING_IDENTITY` with the
hardened runtime on, notarises and staples it, uploads it without the
`-NOT-NOTARIZED` suffix and removes the old file. It refuses a release with
more than one macOS disk image. Edit the release notes afterwards to drop the
warning.
`scripts/release-macos.sh unsigned` builds the same universal disk image
ad-hoc signed, for when no identity is available.

## Windows

1. Sign `Sunnen.exe` first, rebuild the NSIS installer around the signed
   exe, then sign the installer. Signing only the installer leaves the
   installed program unsigned.
2. CI installs the signer at a pinned version
   (`cargo install artifact-signing-cli --version 0.11.0 --locked`).
3. NSIS is installed at a pinned version too (`NSIS_VERSION` in the workflow).
4. Verify: `signtool verify /pa /v <file>` must pass for both files, the
   signing certificate must be issued to exactly the expected name, and the
   output must say `The signature is timestamped:`. A file with no timestamp
   still verifies (signtool prints `File is not timestamped.`), so the check
   is `scripts/verify-windows-signature.ps1`, shared by CI and the local
   script and tested by `scripts/verify-windows-signature.tests.ps1`.

The uninstaller removes `Sunnen.exe`, its shortcuts, `uninstall.exe`, the
WebView2 data folder `%APPDATA%\Sunnen.exe` and the keys saved in Windows
Credential Manager (`Sunnen:source-key:maptiler`,
`Sunnen:source-key:accuweather`) of the user who runs it. It removes the
install folder only if that leaves it empty, and then the publisher folder
above it under the same rule. Installing a build over an older one keeps the
install folder, the settings and the keys: the installer writes to the same
folder and the same uninstall entry as long as `companyName` and `productName`
in `wails.json` stay as they are.

Both local scripts stamp the build (`SUNNEN_BUILD`, default the UTC date) into
the program; Settings > About shows it, so two builds of one version can be
told apart.

### Local build machine

`scripts/build-windows.ps1` builds the installer on a Windows PC. With
`-Sign` it signs both files through Azure Artifact Signing using the signed-in
`az` account (which needs the *Artifact Signing Certificate Profile Signer*
role), `signtool` from the Windows SDK and the Artifact Signing client dlib;
see the script's header for the parameters.

## Workflow hygiene

- Pin third-party actions to a commit SHA.
- Give signing secrets to the steps that sign, not to the whole job.
- Keep building and signing in separate jobs: nothing fetched from a package
  registry runs in a job that names the `release` environment, apart from the
  pinned signer. `release_files_test.go` checks this.
- Never pass `${{ inputs.* }}` or event fields straight into `run:`; go through `env:`.
