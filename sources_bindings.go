package main

import (
	"context"
	"errors"
	"sync"

	"github.com/agentic-work/sunnen/internal/sources"
	wruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// The data-source services are process-wide, like the geocoder: the key
// manager (system key store + environment override) and the one guarded HTTP
// client. Tests swap them with setSourceServices.
var (
	srcMu    sync.Mutex
	srcKeys  *sources.Keys
	srcFetch *sources.Fetcher
	// openURL hands a link to the system browser (test seam).
	openURL = func(ctx context.Context, url string) { wruntime.BrowserOpenURL(ctx, url) }
)

func sourceServices() (*sources.Keys, *sources.Fetcher) {
	srcMu.Lock()
	defer srcMu.Unlock()
	if srcKeys == nil {
		reg := sources.Default()
		srcKeys = sources.NewKeys(reg, sources.OSKeyStore(), nil)
		srcFetch = sources.NewFetcher(reg, srcKeys, nil)
	}
	return srcKeys, srcFetch
}

// setSourceServices replaces the key manager and fetcher (test seam).
func setSourceServices(k *sources.Keys, f *sources.Fetcher) {
	srcMu.Lock()
	defer srcMu.Unlock()
	srcKeys, srcFetch = k, f
}

// mapTilerKey is the user's MapTiler key when that source is switched on and a
// valid key is known, else "".
func mapTilerKey() string {
	keys, fetch := sourceServices()
	if !fetch.Enabled("maptiler") {
		return ""
	}
	key, _ := keys.Get("maptiler")
	return key
}

// keepKeyOutOfLogs turns a panic in a method that was handed a key into a
// plain error. Left to propagate, the desktop shell would log the whole call,
// arguments included, and the key would be in that line.
func keepKeyOutOfLogs(err *error) {
	if r := recover(); r != nil {
		*err = errors.New("the key could not be handled (internal error)")
	}
}

// SourceKeyDTO says whether a source that needs a key has one. The key itself
// never crosses the bridge here.
type SourceKeyDTO struct {
	ID     string `json:"id"`
	HasKey bool   `json:"hasKey"`
	// From is "env" (the environment variable overrides the saved key),
	// "keystore" (the system key store) or "".
	From string `json:"from"`
	// Env is the name of the environment variable that overrides the saved key.
	Env string `json:"env"`
	// StoreOK is false when the system key store cannot be used (missing or
	// locked): a key can then only come from the environment variable.
	StoreOK bool `json:"storeOk"`
}

// KeyTestDTO is the outcome of checking a key with its provider.
type KeyTestDTO struct {
	OK      bool   `json:"ok"`
	Message string `json:"message"`
}

// FetchDTO is a data-source response: the HTTP status, and the body as text
// when the status is 2xx.
type FetchDTO struct {
	Status int    `json:"status"`
	Body   string `json:"body"`
}

// SourceKeys reports, for every source that takes a key, whether one is known.
func (a *App) SourceKeys() []SourceKeyDTO {
	keys, _ := sourceServices()
	out := []SourceKeyDTO{}
	storeOK := keys.StoreAvailable()
	for _, s := range sources.Default().Sources {
		if s.Key == nil {
			continue
		}
		key, from := keys.Get(s.ID)
		out = append(out, SourceKeyDTO{ID: s.ID, HasKey: key != "", From: string(from), Env: s.Key.Env, StoreOK: storeOK})
	}
	return out
}

// SetSourceKey validates a key and saves it in the system key store.
func (a *App) SetSourceKey(id, key string) (err error) {
	defer keepKeyOutOfLogs(&err)
	keys, _ := sourceServices()
	if err := keys.Set(id, key); err != nil {
		return err
	}
	if id == "maptiler" {
		setGeocoder(nil) // rebuilt with the new key on next use
	}
	return nil
}

// ClearSourceKey removes a saved key from the system key store.
func (a *App) ClearSourceKey(id string) error {
	keys, _ := sourceServices()
	if err := keys.Clear(id); err != nil {
		return err
	}
	if id == "maptiler" {
		setGeocoder(nil)
	}
	return nil
}

// TestSourceKey checks a key with its provider. An empty key checks the one
// in use. One small request is made, whether or not the source is switched on:
// pressing "Test key" is the user asking for it.
func (a *App) TestSourceKey(id, key string) (out KeyTestDTO) {
	defer func() {
		// recover must be called here, directly in the deferred function.
		if r := recover(); r != nil {
			out = KeyTestDTO{Message: "the key could not be checked (internal error)"}
		}
	}()
	_, fetch := sourceServices()
	r := fetch.TestKey(a.context(), id, key)
	return KeyTestDTO{OK: r.OK, Message: r.Message}
}

// SetSourcesEnabled tells the backend which sources are switched on. The
// fetcher refuses every other source's hosts.
func (a *App) SetSourcesEnabled(ids []string) {
	_, fetch := sourceServices()
	was := fetch.Enabled("maptiler")
	fetch.SetEnabled(ids)
	if fetch.Enabled("maptiler") != was {
		setGeocoder(nil)
	}
}

// FetchSource fetches an https URL on the data-source allow-list for the
// frontend: no CORS, one User-Agent, a timeout, a size limit, and the user's
// key added here where the source needs one.
func (a *App) FetchSource(url string) (FetchDTO, error) {
	_, fetch := sourceServices()
	r, err := fetch.Get(a.context(), url)
	if err != nil {
		return FetchDTO{}, err
	}
	return FetchDTO{Status: r.Status, Body: string(r.Body)}, nil
}

// OpenSourceLink opens one of a source's own links ("signup", "docs" or
// "attribution") in the system browser. Nothing else can be opened this way,
// and nothing opens inside the app's own window.
func (a *App) OpenSourceLink(id, kind string) error {
	link, ok := sources.Default().Link(id, kind)
	if !ok {
		return errors.New("unknown link")
	}
	if a == nil || a.ctx == nil {
		return errors.New("the app window is not ready")
	}
	openURL(a.ctx, link)
	return nil
}
