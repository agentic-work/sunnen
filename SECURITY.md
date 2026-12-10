# Security Policy

## Reporting a vulnerability

Please do not open a public issue for security problems.

Report them privately through GitHub Security Advisories:
go to the repository's **Security** tab and choose
**Report a vulnerability**
(https://github.com/agentic-work/sunnen/security/advisories/new).

Include what you found, how to reproduce it, and the affected version and
build (Settings > About in the app, or `productVersion` in `wails.json`).
We aim to acknowledge reports within a few working days and will keep you
updated until a fix is released. Please give us a reasonable chance to fix the
issue before disclosing it publicly.

## What is most worth attacking

- **The data-source fetcher and the key store** (`internal/sources/`). The
  page asks the Go side to fetch outside data; the Go side holds the user's
  keys. Its rules: https only, hosts from one allow-list
  (`internal/sources/sources.json`), only for sources that are switched on,
  redirects only on the host that was asked, a timeout, a size limit, a rate
  cap, data content types only, and no key or URL in any error. They are
  pinned by `internal/sources/sources_test.go` and
  `sources_bindings_test.go`.
- **Answers from outside services** (`frontend/src/sources/`). Every parser
  bounds what it reads, and text from a feed reaches the page as text, never
  as HTML. Pinned by `frontend/src/sources/hostile.test.ts` and
  `adapters.test.ts`.
- **The page's Content-Security-Policy** (`frontend/src/sources/csp.mts`),
  generated from the same allow-list. Pinned by
  `frontend/src/sources/core.test.ts`.
- **The bridge between the page and Go** (`bindings.go`,
  `sources_bindings.go`): no file, shell or process access; inputs clamped.
- **The installer and the release workflow** (`build/windows/installer/`,
  `.github/workflows/release.yml`). Pinned by `release_files_test.go` and
  `release_uninstall_test.go`.

Installers built by CI from this repository are unsigned unless the
repository has been given signing credentials; see
[docs/RELEASE-SIGNING.md](docs/RELEASE-SIGNING.md).

## Supported versions

Security fixes go into the latest release only.
