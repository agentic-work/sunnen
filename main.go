package main

import (
	"embed"
	"fmt"
	"os"
	_ "time/tzdata" // embedded zoneinfo so the packaged app resolves IANA zones

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
)

//go:embed all:frontend/dist
var assets embed.FS

//go:embed build/appicon.png
var appIcon []byte

// appOptions is the whole window and bridge configuration.
func appOptions(app *App) *options.App {
	return &options.App{
		Title:     "Sunnen",
		Width:     1440,
		Height:    900,
		MinWidth:  1100,
		MinHeight: 700,
		AssetServer: &assetserver.Options{
			Assets: assets,
		},
		BackgroundColour: &options.RGBA{R: 0x0b, G: 0x10, B: 0x20, A: 255},
		OnStartup:        app.startup,
		Bind: []interface{}{
			app,
		},
		// The app takes no dropped files. Left on, the WebView would open a
		// dropped file or link in place of the app.
		DragAndDrop: &options.DragAndDrop{DisableWebViewDrop: true},
		// WebView2 hardware acceleration stays on: the 3D views and the map
		// draw with WebGL and ask for the high-performance GPU.
		Windows: &windows.Options{
			WebviewGpuIsDisabled: false,
			Theme:                windows.Dark,
		},
		Mac: &mac.Options{
			// A standard title bar: something to drag the window by, and the
			// traffic lights no longer sit on top of the app's own top bar.
			TitleBar:             mac.TitleBarDefault(),
			Appearance:           mac.NSAppearanceNameDarkAqua,
			WebviewIsTransparent: false,
			About: &mac.AboutInfo{
				Title:   "Sunnen",
				Message: "Live solar position on a real 3D Earth.\n© 2026 AgenticWork LLC",
				Icon:    appIcon,
			},
		},
	}
}

func startupFailureMessage(err error) string {
	return "Sunnen could not start: " + err.Error()
}

// reportStartupFailure tells the user why the window never appeared and
// returns the process exit code. A packaged GUI build has no console, so
// stderr alone would be invisible: show is a native dialog where there is one.
func reportStartupFailure(err error, show func(title, text string)) int {
	msg := startupFailureMessage(err)
	fmt.Fprintln(os.Stderr, msg)
	if show != nil {
		show("Sunnen", msg)
	}
	return 1
}

func main() {
	if err := wails.Run(appOptions(NewApp())); err != nil {
		os.Exit(reportStartupFailure(err, showFatalDialog))
	}
}
