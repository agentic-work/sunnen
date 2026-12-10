package sources

import (
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"

	"github.com/zalando/go-keyring"
)

// KeyStore is where the user's keys are kept. The app's store is the operating
// system's own: Windows Credential Manager, the macOS Keychain, or the Secret
// Service on Linux. Keys are never written to a file by this app.
type KeyStore interface {
	Get(account string) (string, error) // ErrNoKey when there is none
	Set(account, secret string) error
	Delete(account string) error
}

// ErrNoKey means no key is stored for the source.
var ErrNoKey = errors.New("no key stored")

// ErrInvalidKey is returned for a key that does not have the expected shape.
// It never contains the key.
var ErrInvalidKey = errors.New("that does not look like a valid key (letters, digits, '-' and '_' only)")

const keyringService = "Sunnen"

type osKeyStore struct{}

// OSKeyStore returns the operating system's key store.
func OSKeyStore() KeyStore { return osKeyStore{} }

func (osKeyStore) Get(account string) (string, error) {
	v, err := keyring.Get(keyringService, account)
	if errors.Is(err, keyring.ErrNotFound) {
		return "", ErrNoKey
	}
	if err != nil {
		return "", errors.New("the system key store is not available")
	}
	return v, nil
}

func (osKeyStore) Set(account, secret string) error {
	if err := keyring.Set(keyringService, account, secret); err != nil {
		return errors.New("the system key store refused to save the key")
	}
	return nil
}

func (osKeyStore) Delete(account string) error {
	err := keyring.Delete(keyringService, account)
	if err != nil && !errors.Is(err, keyring.ErrNotFound) {
		return errors.New("the system key store refused to remove the key")
	}
	return nil
}

// MemoryKeyStore is a KeyStore that lives in memory (tests).
type MemoryKeyStore struct {
	mu sync.Mutex
	m  map[string]string
	// Fail, when set, is returned by every call.
	Fail error
}

func (s *MemoryKeyStore) Get(account string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.Fail != nil {
		return "", s.Fail
	}
	v, ok := s.m[account]
	if !ok {
		return "", ErrNoKey
	}
	return v, nil
}

func (s *MemoryKeyStore) Set(account, secret string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.Fail != nil {
		return s.Fail
	}
	if s.m == nil {
		s.m = map[string]string{}
	}
	s.m[account] = secret
	return nil
}

func (s *MemoryKeyStore) Delete(account string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.Fail != nil {
		return s.Fail
	}
	delete(s.m, account)
	return nil
}

// Keys resolves, saves and removes the keys of the sources that need one.
type Keys struct {
	reg   *Registry
	store KeyStore
	env   func(string) string
}

// NewKeys binds a registry to a key store. env reads an environment variable
// (nil: os.Getenv).
func NewKeys(reg *Registry, store KeyStore, env func(string) string) *Keys {
	if env == nil {
		env = os.Getenv
	}
	return &Keys{reg: reg, store: store, env: env}
}

func account(id string) string { return "source-key:" + id }

// KeyOrigin says where a source's key comes from.
type KeyOrigin string

const (
	OriginNone  KeyOrigin = ""
	OriginEnv   KeyOrigin = "env"      // the source's environment variable overrides the store
	OriginStore KeyOrigin = "keystore" // the operating system's key store
)

// Get returns the key for a source and where it came from. A key that does not
// have the right shape is treated as absent, wherever it was found.
func (k *Keys) Get(id string) (string, KeyOrigin) {
	s := k.reg.ByID(id)
	if s == nil || s.Key == nil {
		return "", OriginNone
	}
	if s.Key.Env != "" {
		if v := strings.TrimSpace(k.env(s.Key.Env)); k.reg.ValidKey(id, v) {
			return v, OriginEnv
		}
	}
	if v, err := k.store.Get(account(id)); err == nil && k.reg.ValidKey(id, v) {
		return v, OriginStore
	}
	return "", OriginNone
}

// StoreAvailable reports whether the key store answers at all. It is false
// when there is none (a Linux session with no Secret Service) or it is locked
// and the user refused to unlock it. Keys from environment variables still
// work then; saving one does not.
func (k *Keys) StoreAvailable() bool {
	_, err := k.store.Get(account("availability-check"))
	return err == nil || errors.Is(err, ErrNoKey)
}

// Set validates and stores a key.
func (k *Keys) Set(id, key string) error {
	s := k.reg.ByID(id)
	if s == nil || s.Key == nil {
		return fmt.Errorf("%q does not take a key", id)
	}
	key = strings.TrimSpace(key)
	if !k.reg.ValidKey(id, key) {
		return ErrInvalidKey
	}
	return k.store.Set(account(id), key)
}

// Clear removes a stored key. The environment override, if any, is untouched.
func (k *Keys) Clear(id string) error {
	s := k.reg.ByID(id)
	if s == nil || s.Key == nil {
		return fmt.Errorf("%q does not take a key", id)
	}
	return k.store.Delete(account(id))
}

// Scrub removes every known key from text bound for an error or a log line.
func (k *Keys) Scrub(text string) string {
	for i := range k.reg.Sources {
		s := &k.reg.Sources[i]
		if s.Key == nil {
			continue
		}
		if v, _ := k.Get(s.ID); v != "" {
			text = strings.ReplaceAll(text, v, "REDACTED")
		}
	}
	return text
}
