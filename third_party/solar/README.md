# solar (in-tree copy)

This folder is a copy of the Go module `github.com/agentic-work/solar`: the library files only (no examples, no
accuracy tool). `go.mod` at the top of this repository points the module at it:

```
replace github.com/agentic-work/solar => ./third_party/solar
```

Why a copy: the app and the `sun` command need fixes that are newer than the last published version of the
module (a yearly table that never finished for zones whose daylight saving time starts at local midnight, solar
noon next to the poles, right ascension in [0, 360), and others). The copy keeps every build of this repository
on the fixed code, on any machine, with nothing fetched.

When a tagged release of the module contains these fixes, the copy goes away:

```sh
go mod edit -dropreplace github.com/agentic-work/solar
go get github.com/agentic-work/solar@<tag>
git rm -r third_party/solar
go mod tidy && go run ./tools/tsref && make test
```

Do not edit the files here; change the module and copy it again. `scripts/test.sh` runs the copy's own tests.
