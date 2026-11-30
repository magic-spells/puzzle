---
name: 'D203 — The build file: puzzle-build.json and the shell''s puzzle-build meta'
status: built
connections:
  - DECISION-D163-LAZY-ROUTE-VIEWS
  - DECISION-D160-SPA-CODE-SPLITTING
  - DECISION-D198-DEPLOY-TEMPLATES
  - DECISION-D89-FEATURE-USAGE-TREESHAKE
  - FILE-BUILD
  - FILE-BUILD-SHELL
  - COMPONENT-ROUTER
  - DOC-SPEC-BUILD
---

## Context

A running app needs to know whether the build it runs is still the one the host serves. A tab opened before a deploy finds out only when a lazy chunk fails to load (D163), and a failed load alone cannot tell a deploy from offline, a broken deploy or a bug. The answer has to cost the app no request until something fails, and no JS in an app without `lazy()`.

## Decision

**Every SPA and hybrid build writes `dist/puzzle-build.json`** beside the shell: `{"id":"<8 base32 chars>","builtAt":"<RFC 3339 UTC>"}`. Only `id` is compared; `builtAt` is for people.
- **The id is a hash of the output.** `stampBuild` (`compiler/internal/build/buildfile.go`) walks staging after the bundle, chunks, stylesheet, locales, the public copy and the shell rewrite, and hashes each file's path and `fsutil.ContentHash`, then hashes that list. The same output gives the same id; any changed emitted file gives a new one. Prerendered hybrid pages come after and are not hashed: they follow from the same bundle.
- **The shell carries it** as `<meta name="puzzle-build" content="<id>">`, inserted before `</head>` with the shell's own indent (`insertHead`, shared with the stylesheet and preload links). It is written before the hybrid prerender, so every prerendered page and the catch-all `404.html` inherit it from the shell. A shell without `</head>` gets no meta and still builds, as it did. Other public HTML pages get none: only the shell boots the app.
- **The app learns its id from the document**, with no request and no JS define, so the id never changes a hashed bundle name. The router reads the meta only after a lazy load fails (D163).
- **Which builds:** every one-shot `puzzle build` of an SPA or hybrid app, production and `--mode development` alike (both deploy). `output: 'static'` has no router and gets neither. `puzzle dev`'s incremental builder writes neither: the dev server already reloads open tabs on every rebuild, so a failed load there stays a failure in place.
- **Never cached.** The router fetches it with `cache: 'no-store'`. `puzzle dev` sends `no-store` on everything; `puzzle preview` sends `no-cache` on it as it does on HTML. The `puzzle add deploy` templates (D198) leave it on Vercel's, Netlify's and Cloudflare Pages' revalidating default and nginx's `no-cache` location, none of the year-long rules match it, and the Apache template names it beside `.html`. The deploy README and README say a hand-written host must do the same.
- **A reserved output name.** A root-level `public/puzzle-build.json` fails the build (and every `puzzle dev` rebuild) with the reserved-name message `app.js` gets, in every output mode.

## Alternatives

- A build-time define carrying the id into the JS — the id would change every bundle's content hash, so no chunk name would survive an otherwise identical rebuild.
- Reading the entry's hashed filename as the id — ties the contract to `hashNames` and the shell's script tag; `hashNames: false` builds would have no id.
- Hashing only the JS graph — narrower than "any emitted file", and no cheaper in code.
- `builtAt` as the id — two builds of the same output would differ, and a redeploy of the same build would reload every tab for nothing.
- Writing the file in `puzzle dev` too — a hash and a shell edit on every rebuild for a case live reload already covers.
- Polling the file, or an "update available" API — not asked for; the router reads it only when a load has already failed.

## Consequences

The check is one request, made only after a lazy load fails, and costs an app without `lazy()` no JS (the router side lives behind the D89 gate in `lazy.js`). Every SPA and hybrid shell does carry the meta: 46 bytes raw, `index.html` +21 to +24 B gzip in the examples. A host that caches the file defeats it silently: open tabs then fail in place as before 0.10.1. Tests: `compiler/internal/build/buildfile_test.go`, the reserved-name and shell-bytes tests in `build_test.go`, `compiler/internal/preview/preview_test.go`.
