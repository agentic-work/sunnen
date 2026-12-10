package main

import (
	"os"
	"os/exec"
	"regexp"
	"strings"
	"testing"
)

// These tests guard the release files that cannot run in a unit test: the
// installer script, the release workflow and the signing scripts. They read
// the files as text and check the properties a review found broken.

func readText(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return strings.ReplaceAll(string(b), "\r\n", "\n")
}

// codeLines returns the lines of s that are not comments (prefix # or ;).
func codeLines(s string) []string {
	var out []string
	for _, l := range strings.Split(s, "\n") {
		if t := strings.TrimSpace(l); t != "" && !strings.HasPrefix(t, "#") && !strings.HasPrefix(t, ";") {
			out = append(out, l)
		}
	}
	return out
}

// The signature check is real PowerShell with real tests; run them where
// PowerShell exists (it does on the CI runners).
func TestWindowsSignatureCheck(t *testing.T) {
	pwsh, err := exec.LookPath("pwsh")
	if err != nil {
		t.Skip("pwsh not installed")
	}
	out, err := exec.Command(pwsh, "-NoProfile", "-NonInteractive", "-File", "scripts/verify-windows-signature.tests.ps1").CombinedOutput()
	if err != nil {
		t.Fatalf("signature-check tests failed: %v\n%s", err, out)
	}
	if !strings.Contains(string(out), "all signature-check tests passed") {
		t.Fatalf("unexpected output:\n%s", out)
	}
}

// No release file may go back to the check that passes on "File is not
// timestamped.": both callers use the shared, tested function.
func TestSignatureCheckHasOneImplementation(t *testing.T) {
	vacuous := regexp.MustCompile(`(?i)-notmatch\s+["']timestamp["']`)
	for _, f := range []string{".github/workflows/release.yml", "scripts/build-windows.ps1"} {
		s := readText(t, f)
		if vacuous.MatchString(s) {
			t.Errorf("%s tests for the bare word \"timestamp\", which an untimestamped file also prints", f)
		}
		if !strings.Contains(s, "verify-windows-signature.ps1") || !strings.Contains(s, "Test-WindowsSignature") {
			t.Errorf("%s does not use scripts/verify-windows-signature.ps1", f)
		}
	}
}

func uninstallSection(t *testing.T) []string {
	t.Helper()
	nsi := readText(t, "build/windows/installer/project.nsi")
	i := strings.Index(nsi, `Section "uninstall"`)
	if i < 0 {
		t.Fatal("no uninstall section in project.nsi")
	}
	sec := nsi[i:]
	if j := strings.Index(sec, "SectionEnd"); j > 0 {
		sec = sec[:j]
	}
	return codeLines(sec)
}

// The install folder is the user's choice and may hold other files: the
// uninstaller removes its own files and then the folder only if it is empty.
func TestUninstallerNeverDeletesTheInstallFolderRecursively(t *testing.T) {
	lines := uninstallSection(t)
	recursive := regexp.MustCompile(`(?i)\bRMDir\s+/r\b`)
	var removesExe, removesEmptyDir bool
	for _, l := range lines {
		if recursive.MatchString(l) && strings.Contains(strings.ToUpper(l), "$INSTDIR") {
			t.Errorf("recursive delete of the install folder: %s", strings.TrimSpace(l))
		}
		if strings.Contains(l, `Delete "$INSTDIR\${PRODUCT_EXECUTABLE}"`) {
			removesExe = true
		}
		if regexp.MustCompile(`^\s*RMDir\s+"\$INSTDIR"`).MatchString(l) {
			removesEmptyDir = true
		}
	}
	if !removesExe || !removesEmptyDir {
		t.Errorf("uninstall must delete the program file (%v) and then the folder if empty (%v)", removesExe, removesEmptyDir)
	}
}

// The WebView2 data folder is per user. Under "SetShellVarContext all" (the
// admin installer) $APPDATA is C:\ProgramData, so the removal must run in the
// current-user context, and the only recursive delete is that fixed folder.
func TestUninstallerRemovesThePerUserWebViewFolder(t *testing.T) {
	lines := uninstallSection(t)
	context := ""
	found := false
	for _, l := range lines {
		s := strings.TrimSpace(l)
		switch {
		case strings.HasPrefix(s, "SetShellVarContext "):
			context = strings.TrimPrefix(s, "SetShellVarContext ")
		case strings.Contains(s, "wails.setShellContext"):
			context = "all" // what the macro sets for the admin installer
		case strings.HasPrefix(s, "RMDir /r"):
			if s != `RMDir /r "$APPDATA\${PRODUCT_EXECUTABLE}"` {
				t.Errorf("unexpected recursive delete: %s", s)
			}
			if context != "current" {
				t.Errorf("WebView2 data folder removed in the %q shell context, want current", context)
			}
			found = true
		case strings.HasPrefix(s, "Delete ") && strings.Contains(s, "$SMPROGRAMS") && context != "all":
			t.Errorf("shortcuts are installed for all users but removed in the %q context", context)
		}
	}
	if !found {
		t.Error("the WebView2 data folder is not removed")
	}
}

// workflowJobs splits release.yml into its jobs (name -> text).
func workflowJobs(t *testing.T) map[string]string {
	t.Helper()
	wf := readText(t, ".github/workflows/release.yml")
	i := strings.Index(wf, "\njobs:\n")
	if i < 0 {
		t.Fatal("no jobs: in release.yml")
	}
	jobs := map[string]string{}
	name := ""
	for _, l := range strings.Split(wf[i+len("\njobs:\n"):], "\n") {
		if m := regexp.MustCompile(`^  ([A-Za-z0-9_-]+):\s*$`).FindStringSubmatch(l); m != nil {
			name = m[1]
			continue
		}
		if name != "" {
			jobs[name] += l + "\n"
		}
	}
	return jobs
}

// Signing secrets live in the `release` environment. A job that can read
// them must not run anything fetched from outside or built from the project:
// no package installs except the one pinned signer, no compiler, no NSIS.
func TestReleaseWorkflowIsolatesSigningSecrets(t *testing.T) {
	jobs := workflowJobs(t)
	if len(jobs) < 6 {
		t.Fatalf("parsed only %d jobs", len(jobs))
	}
	forbidden := []string{"npm ", "npx ", "wails build", "go install", "go build", "choco ", "makensis", "setup-node", "setup-go", "brew ", "pip "}
	privileged := 0
	for name, body := range jobs {
		code := strings.Join(codeLines(body), "\n")
		usesSecret := regexp.MustCompile(`\$\{\{\s*secrets\.`).MatchString(code)
		inEnv := regexp.MustCompile(`(?m)^    environment:\s*release\s*$`).MatchString(body)
		if usesSecret && !inEnv {
			t.Errorf("job %s reads secrets without the release environment", name)
		}
		if !inEnv {
			continue
		}
		privileged++
		for _, f := range forbidden {
			// "cargo install" is not "go install".
			if strings.Contains(strings.ReplaceAll(code, "cargo install", "cargo-install"), f) {
				t.Errorf("job %s can read signing secrets and runs %q", name, strings.TrimSpace(f))
			}
		}
		for _, l := range strings.Split(code, "\n") {
			if strings.Contains(l, "cargo install") && !regexp.MustCompile(`cargo install artifact-signing-cli --version \d+\.\d+\.\d+ --locked\s*$`).MatchString(l) {
				t.Errorf("job %s: unpinned install: %s", name, strings.TrimSpace(l))
			}
			// A full checkout would bring the project's code into the job.
			if strings.Contains(l, "actions/checkout@") && !strings.Contains(code, "sparse-checkout:") {
				t.Errorf("job %s checks out the whole repository", name)
			}
		}
		if strings.Contains(code, "artifact-signing-cli -e") && !strings.Contains(code, "az logout") {
			t.Errorf("job %s signs in to Azure and never signs out", name)
		}
	}
	if privileged == 0 {
		t.Error("no job uses the release environment")
	}
	// Every third-party action is pinned to a commit.
	wf := readText(t, ".github/workflows/release.yml")
	for _, m := range regexp.MustCompile(`(?m)^\s*-?\s*uses:\s*(\S+)`).FindAllStringSubmatch(wf, -1) {
		if !regexp.MustCompile(`@[0-9a-f]{40}$`).MatchString(m[1]) {
			t.Errorf("action not pinned to a commit: %s", m[1])
		}
	}
	// NSIS is installed at a fixed version wherever it is installed.
	for _, f := range []string{".github/workflows/release.yml", ".github/workflows/ci.yml"} {
		for _, l := range codeLines(readText(t, f)) {
			if strings.Contains(l, "choco install") && !strings.Contains(l, "--version=") {
				t.Errorf("%s: unpinned install: %s", f, strings.TrimSpace(l))
			}
		}
	}
}

func TestReleaseWorkflowTagAndPublishRules(t *testing.T) {
	wf := readText(t, ".github/workflows/release.yml")
	if regexp.MustCompile(`tags:\s*\[\s*"v\*"\s*\]`).MatchString(wf) {
		t.Error("any v* tag triggers a release; restrict the trigger to version tags")
	}
	if !strings.Contains(wf, `"v[0-9]+.[0-9]+.[0-9]+"`) {
		t.Error("the tag trigger is not a version pattern")
	}
	jobs := workflowJobs(t)
	if !strings.Contains(jobs["verify"], "git branch -r --contains") {
		t.Error("verify does not check which branch the tagged commit is on")
	}

	pub := strings.Join(codeLines(jobs["publish"]), "\n")
	clobber := strings.Index(pub, "--clobber")
	draftCheck := strings.Index(pub, "--json isDraft")
	if clobber < 0 || draftCheck < 0 || draftCheck > clobber {
		t.Error("publish must check that the release is a draft before any upload that replaces files")
	}
	if !strings.Contains(pub, "already published") {
		t.Error("publish does not refuse an already published release")
	}
	if !strings.Contains(pub, "*UNSIGNED*") || !strings.Contains(pub, "*NOT-NOTARIZED*") {
		t.Error("the draft notes must warn about an unsigned Windows installer and a macOS image that is not notarised")
	}
	// The Windows file name is decided from the file itself.
	sign := jobs["sign-windows"]
	if !strings.Contains(sign, "setup-UNSIGNED.exe") || !strings.Contains(sign, "verify /pa $installer") {
		t.Error("sign-windows must name an installer that does not verify as UNSIGNED")
	}
}

// The local macOS scripts: the keychain password is neither an argument of a
// command nor exported to the build's child processes, and the notarise
// script checks what it is about to notarise and drops the NOT-NOTARIZED name.
func TestMacScriptsHandleCredentialsAndNames(t *testing.T) {
	for _, f := range []string{"scripts/release-macos.sh", "scripts/notarize-release.sh"} {
		code := strings.Join(codeLines(readText(t, f)), "\n")
		if regexp.MustCompile(`security\s+unlock-keychain\s+-p`).MatchString(code) {
			t.Errorf("%s passes the keychain password on a command line", f)
		}
		if strings.Contains(code, "set -a") {
			t.Errorf("%s exports every credential to its child processes", f)
		}
		if !strings.Contains(code, "unlock_keychain") {
			t.Errorf("%s does not use the shared unlock helper", f)
		}
	}
	lib := readText(t, "scripts/macos-signing-lib.sh")
	for _, want := range []string{
		`grep -qxF "Authority=$APPLE_SIGNING_IDENTITY"`, // the signer is compared with the expected identity
		`grep -q "flags=.*runtime"`,                     // hardened runtime checked on its own
		"| security -i",                                 // the password goes in on stdin
	} {
		if !strings.Contains(lib, want) {
			t.Errorf("macos-signing-lib.sh: missing %q", want)
		}
	}
	n := readText(t, "scripts/notarize-release.sh")
	for _, want := range []string{
		`check_developer_id "$APP"`, // what is notarised is checked first
		"-NOT-NOTARIZED",            // the name is corrected
		"gh release delete-asset",   // and the old asset removed
		"exactly one",               // a release with two disk images is refused
	} {
		if !strings.Contains(n, want) {
			t.Errorf("notarize-release.sh: missing %q", want)
		}
	}
	if strings.Index(n, `check_developer_id "$APP"`) > strings.Index(n, `notarize "$W/app.zip"`) {
		t.Error("notarize-release.sh submits the app before checking who signed it")
	}
	if regexp.MustCompile(`Authority=Developer ID Application\|flags=`).MatchString(n + lib) {
		t.Error("one grep accepts either a Developer ID or the hardened runtime instead of both")
	}
}
