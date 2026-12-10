package main

import (
	"errors"
	"strings"
	"testing"
)

func TestAppOptions(t *testing.T) {
	o := appOptions(NewApp())
	if o.DragAndDrop == nil || !o.DragAndDrop.DisableWebViewDrop {
		t.Error("a file or link dropped on the window would navigate the WebView: DisableWebViewDrop must be set")
	}
	if o.DragAndDrop != nil && o.DragAndDrop.EnableFileDrop {
		t.Error("the app has no use for dropped file paths")
	}
	if o.BindingsAllowedOrigins != "" {
		t.Error("no extra origin may call the Go bindings")
	}
	if len(o.Bind) != 1 || o.Title != "Sunnen" {
		t.Errorf("options changed: title %q, %d bound objects", o.Title, len(o.Bind))
	}
}

// A failed start must be visible and must not look like success to a script.
func TestStartupFailureIsReported(t *testing.T) {
	msg := startupFailureMessage(errors.New("webview2: cannot create environment"))
	if !strings.Contains(msg, "Sunnen could not start") || !strings.Contains(msg, "webview2: cannot create environment") {
		t.Errorf("message = %q", msg)
	}
	var shown string
	code := reportStartupFailure(errors.New("boom"), func(title, text string) { shown = title + "|" + text })
	if code == 0 {
		t.Errorf("exit code = %d, want non-zero", code)
	}
	if !strings.HasPrefix(shown, "Sunnen|") || !strings.Contains(shown, "boom") {
		t.Errorf("dialog got %q", shown)
	}
	if reportStartupFailure(errors.New("boom"), nil) == 0 {
		t.Error("exit code must be non-zero without a dialog too")
	}
}
