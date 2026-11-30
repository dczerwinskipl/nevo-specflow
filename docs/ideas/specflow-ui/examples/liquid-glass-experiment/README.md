# Neutral Ambient / Liquid Glass reference

Non-normative input from CRM V13. The values below come from the aligned appearance definitions,
not the production Nevo design system. They are starting values, not acceptance criteria.
The exact reference is now in [CRM V13](crm-v13/README.md). Its `src/appearance/` files supersede the earlier hand-transcribed token summary. Adapt the theme scope to Nevo; do not load the CRM sources globally or fork the design system.

## Known gaps in the reference audit (59ab79ab)

- `brandEnvironment.ts` derives ambient lighting from primary; override existing background-image
  tokens independently and account for runtime brand precedence.
- `design-system.css` has dark defaults; the inspected code had no complete light theme switch.
  Use the existing semantic contract for the light experiment.
- `AppWorkspace.css` has locally defined floating-pill blur/fill/edge and docked material; don't
  equate material role with structure. `floatingRecipes.ts`, Dialog and Drawer use raised surfaces
  and shared shadow utilities. Reuse those abstractions where possible.
- Overlay blur is separate from the panel's material. Existing overlay token can be reused.
- AI content and tint roles and optical material parameters below are **candidate extensions**,
  not confirmed Nevo tokens. Add only what the experiment demonstrates is needed.
- Existing Tailwind shadow names are not new DS roles. Keep existing typography and font
  packaging; CRM used a fallback font stack and had different text metrics.
- Do not transfer legacy CRM aliases, chart/stage colors, layout, or domain-specific constants.
- Renderer prerequisites: positioned host, available pseudo-element slot, real backdrop root,
  cleanup on unmount, actual geometry from the host. Uniform circular corners are the only
  geometry the original prototype modeled. Do not alter host geometry to accommodate it.

## Reference optical recipe

Clear material: use the clear fill, shallow shadow and backdrop filter tokens; render a single
1px masked directional rim with radial highlights at 12%/0% and 90%/100%. The rim is not an
extra full stroke. Keep the foreground outside the optical filter. Frosted/dense/inspector use
the same base recipe with different fill, and the inspector uses its own blur. Navigation uses
very low fill and a directional rim; no heavy shadow. Keep the CSS fallback readable.

The original prototype used SVG `feGaussianBlur` followed by `feDisplacementMap` on the real
backdrop in supported Chromium engines. The per-host map was generated from actual width, height
and uniform corner radius; neutral RGB (128,128,128) in the center, with an inward signed normal
displacement in an 8px edge band and smoothstep falloff. R/G are the X/Y channels, amplitude
90, displacement scale 8 and blur 10. Use a reusable renderer, no header-specific logic. A
ResizeObserver can regenerate the map; clean up filters and observers, honor reduced transparency,
and fall back where SVG backdrop sampling is unsupported. Verify displacement is active with
an optical on/off comparison rather than trusting feature detection.

The actual reusable candidate renderer and CSS are in [optics.js](crm-v13/src/appearance/optics.js) and [materials.css](crm-v13/src/appearance/materials.css). Adapt them to existing Nevo lifecycle and styling conventions, not a second design system.
