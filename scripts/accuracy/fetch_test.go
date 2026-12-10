package main

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// A reference service (or whatever answers in its place) that streams a very
// large body must not be read whole into memory and written into the repo.
func TestFetchOneLimitsResponseSize(t *testing.T) {
	chunk := bytes.Repeat([]byte("x"), 64<<10)
	big := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		for i := 0; i < (maxFetchBytes/len(chunk))+2; i++ {
			w.Write(chunk)
		}
	}))
	defer big.Close()
	body, err := fetchOne(context.Background(), big.Client(), big.URL)
	if err == nil || !strings.Contains(err.Error(), "larger than") {
		t.Fatalf("oversized body: got %d bytes, err %v; want a size error", len(body), err)
	}

	ok := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if ua := r.Header.Get("User-Agent"); !strings.HasPrefix(ua, "Sunnen-accuracy/") {
			t.Errorf("User-Agent = %q", ua)
		}
		w.Write([]byte("hello"))
	}))
	defer ok.Close()
	body, err = fetchOne(context.Background(), ok.Client(), ok.URL)
	if err != nil || string(body) != "hello" {
		t.Fatalf("small body: %q, %v", body, err)
	}

	if _, err := fetchOne(context.Background(), ok.Client(), "http://bad host/"); err == nil {
		t.Error("a URL that cannot be parsed must be an error, not a panic")
	}
	teapot := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "no", http.StatusTeapot)
	}))
	defer teapot.Close()
	if _, err := fetchOne(context.Background(), teapot.Client(), teapot.URL); err == nil || !strings.Contains(err.Error(), "418") {
		t.Errorf("non-200: err = %v", err)
	}
}
