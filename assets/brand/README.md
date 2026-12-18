# Brand assets

- `nevo-specflow-repository-light.svg`, `nevo-specflow-repository-dark.svg`: the logo shown at the
  top of the repository README. This package does not change them.
- `nevo-specflow-brand/`: the portable brand package. It works without the repository; zip the
  folder to share it. `brand.json` is the single source of truth; `SKILL.md` tells an agent how to
  use the package; `BRAND.md` is the readable reference; `examples/` holds reference artwork and
  `book/` the brand book (HTML and PDF).

## Regenerate

```bash
pnpm brand:build   # verify brand.json against the repository and write every output, PNG included
pnpm brand:check   # fail if a generated output is missing, stale or differs from brand.json
```

`brand:check` renders nothing: it regenerates every text output in memory and compares it byte for
byte, and it verifies binaries (PNG, PDF, fonts) through `build-manifest.json`, which records a
hash of each binary's inputs. If an input changed and the binary was not rebuilt, the manifest
differs and the check fails. `brand:build` re-renders only the binaries whose input hash changed.
CI runs `pnpm brand:check` in the lint job.

The generator lives in `tools/brand/`. It reads the mark geometry, UI theme tokens and type scale
from product source, so those values are never copied into `brand.json`. PNG rendering uses the
repository's Playwright Chromium; set `NEVO_BRAND_CHROMIUM` to a Chromium executable if Playwright's
own browser is not installed.

The outlined wordmark candidates in `nevo-specflow-brand/source/wordmarks/` are made by
`tools/brand/outline-wordmarks.mjs`, which needs font packages installed outside the repository
(see the comment at the top of that script).
