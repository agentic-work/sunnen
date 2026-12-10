package main

import (
	"os"
	"strings"
	"testing"
)

// Sunnen pins solar to a published tag, not a pseudo-version, so the require
// line names a release anyone can fetch and compare with third_party/solar.
func TestSolarPinnedToRelease(t *testing.T) {
	b, err := os.ReadFile("go.mod")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), "\tgithub.com/agentic-work/solar v0.1.0\n") {
		t.Fatal("go.mod must require github.com/agentic-work/solar v0.1.0")
	}
}
