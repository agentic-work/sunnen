SHELL := /bin/bash
export PATH := $(HOME)/go/bin:/opt/homebrew/bin:$(PATH)

.DEFAULT_GOAL := help
.PHONY: help dev test build package release accuracy e2e icon clean

help: ## Show this help
	@grep -E '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-10s\033[0m %s\n", $$1, $$2}'

dev: ## Run wails dev (browser dev server with Go bindings at http://localhost:34115)
	./scripts/dev.sh

test: ## gofmt, go vet, go test, tsc, vitest
	./scripts/test.sh

build: ## Production build (darwin/universal, falls back to native arch)
	./scripts/build.sh

package: build ## Package the .app for distribution (scripts/package-macos.sh)
	./scripts/package-macos.sh

release: ## Developer ID sign, notarise and staple the .app and DMG (scripts/release-macos.sh)
	./scripts/release-macos.sh

accuracy: ## Verify solar ephemeris accuracy against reference data
	go run ./scripts/accuracy

e2e: ## Run live end-to-end tests
	./scripts/e2e.sh

icon: ## Regenerate the app icon
	go run ./scripts/genicon

clean: ## Remove build outputs
	rm -rf build/bin frontend/dist
