# Phase 1 — EPUB pipeline stabilization

## Changes in this build

- **Preserve inline formatting:** translation units now point to individual text nodes. Applying a translation no longer moves a whole paragraph into the first node or empties the remaining nodes. Existing `<em>`, `<strong>`, `<span>`, links, and other inline elements remain in place.
- **Chapter-at-a-time processing:** the pipeline parses, translates, serializes, and releases one chapter DOM at a time instead of keeping every parsed chapter DOM in memory.
- **Safer cancellation:** the pipeline checks the abort signal after a translator batch returns and before caching its output. A result that finishes after cancellation is not added to the cache.
- **EPUB path handling:** manifest hrefs and the OPF rootfile path are URI-decoded, and query strings/fragments are excluded when resolving ZIP entry paths.
- **Input validation:** an EPUB with no readable XHTML/NCX documents now fails with a clear error.
- **XML parsing:** parser errors are detected both when the parser-error node is the document root and when it appears below it.
- **RTL reset:** changing from an RTL target to an LTR target resets a previously assigned root `dir="rtl"` to `dir="ltr"`.
- **Preview:** small chapters now appear in the translation preview instead of being skipped.

## Formatting tradeoff

To guarantee that inline markup is preserved, text split by inline elements is translated as separate text nodes. For example, `Call me <em>Ishmael</em>.` is translated as the text before, inside, and after `<em>` separately. This can reduce translation context around inline emphasis. A future enhancement can investigate placeholder-based inline translation, but it should only replace this approach after it passes real-book tests without damaging markup.

## Verification

- All TypeScript source and test files passed a TypeScript transpilation/syntax check.
- Application source passed a strict TypeScript check using temporary declarations for unavailable external packages.
- Full `npm test` and `npm run build` were **not run**: dependency installation did not complete in this environment.
- The dependency install reported that `jsdom@31.0.1` expects Node `^22.22.2 || ^24.15.0 || >=26.0.0`, while this environment has Node `22.16.0`. Use Node 22.22.2 or newer before running the smoke test, or pin jsdom to a Node-22.16-compatible release and regenerate the lockfile.

## Run locally

```bash
npm ci
npm test
npm run build
npm run dev
```

The smoke test uses a stub translator. It does not download or exercise the NLLB model.
