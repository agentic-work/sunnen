#!/usr/bin/env bash
# Sunnen live development: runs `wails dev` (Go rebuild on change + Vite HMR for the frontend).
#
# NOTE: besides the native window, Wails serves a browser-accessible dev server with
# live Go bindings (window.go.main.App) at http://localhost:34115 — open it in any
# browser to use devtools against the real Go backend.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
export PATH="$HOME/go/bin:/opt/homebrew/bin:$PATH"

exec wails dev "$@"
