# Wordmark sources: provenance

- The SVGs in this folder are outlined by `tools/brand/outline-wordmarks.mjs` from the OFL font
  packages named in `brand.json` (`logo.wordmark.candidates[].font`).
- Proxy measurement (2026-12-11): Arial Rounded MT Bold was not available, so its skeleton was
  approximated by Arial Bold (`arialbd.ttf` from a Windows 11 installation), measured with fontkit
  3.0.0. x-height = OS/2 sxHeight ÷ unitsPerEm; ink density = ink area of "nevo" ÷ (advance width ×
  x-height). The same method was applied to the Nunito candidates.
