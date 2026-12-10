//go:build darwin

package main

import (
	"context"
	"os/exec"
	"time"
)

// showFatalDialog shows a native alert. An app started from Finder has no
// terminal, so this is the only place the user can read the message. The
// text is passed as an argument, never spliced into the script.
func showFatalDialog(title, text string) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	_ = exec.CommandContext(ctx, "/usr/bin/osascript",
		"-e", "on run argv",
		"-e", "display alert (item 1 of argv) message (item 2 of argv) as critical",
		"-e", "end run",
		title, text).Run()
}
