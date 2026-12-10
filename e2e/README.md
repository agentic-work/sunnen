# Sunnen end-to-end tests

Playwright drives the real UI in Chromium (WebGL enabled so MapLibre renders) against the live Go backend served by `wails dev` at http://localhost:34115.

## Run

```sh
scripts/e2e.sh                         # reuses :34115 if it is up, otherwise starts `wails dev`
E2E_NATIVE=1 scripts/e2e.sh            # also assert the Wails bindings (window.go.main.App) and use Go SunAt as the reference
scripts/e2e.sh tests/polar.spec.ts     # extra args go to `playwright test`
```

Run against the browser-only fallback (pure-TS ephemeris, no Go):

```sh
(cd frontend && npx vite --port 5173) &
E2E_BASE_URL=http://localhost:5173 npx --prefix e2e playwright test -c e2e/playwright.config.ts
```

First-time setup: `cd e2e && npm ci && npx playwright install chromium`.

## Environment

| Var | Default | Meaning |
|---|---|---|
| `E2E_BASE_URL` | `http://localhost:34115` | App URL |
| `E2E_NATIVE` | unset | `1` = require the Go bindings, and compare the info panel to `App.SunAt` |
| `E2E_GL` | `metal` on macOS, `swiftshader` elsewhere | ANGLE backend |
| `E2E_CHANNEL` | bundled chromium | e.g. `chrome` to use the system Chrome |

## Specs

- `smoke`: no console errors (tile 404s ignored), the map canvas is non-blank, `window.__sunnen.store` exists, and the bindings exist (native).
- `search`: "Eiffel Tower" → first result → store ≈ 48.858, 2.294; the info panel names Paris/Eiffel; the map centre flies there.
- `sun-accuracy`: Denver 2026-06-21 18:00Z / 19:00Z. Azimuth and elevation are within 0.1° (+0.05° display rounding) of `SunAt` (native) or an independent NOAA implementation; noon elevation ≈ 73.7°.
- `time`: live ticks, play is faster than real time, the speed select works, the slider moves azimuth, and the date input moves sunrise.
- `layers`: the night toggle hides `night-*` layers, each basemap gives a distinct set of visible layers, and the globe toggle switches projection.
- `polar`: Tromsø on Dec 21 shows polar night.
- `visual`: full-page screenshots in `artifacts/screens/`.

Artifacts (report, traces, video and screenshots on failure) go to `e2e/artifacts/`. `wails dev` output goes to `e2e/artifacts/wails-dev.log`.
