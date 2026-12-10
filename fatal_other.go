//go:build !windows && !darwin

package main

// showFatalDialog has no native dialog here: the message goes to stderr only.
func showFatalDialog(title, text string) {}
