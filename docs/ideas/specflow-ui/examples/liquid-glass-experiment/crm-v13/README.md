# CRM V13 — runnable Liquid Glass reference

Non-production, opt-in visual experiment fixture. Exact standalone from the prior CRM V13
alignment exercise, based on the V12 visual design and Nevo audit at 59ab79ab.

- [Standalone HTML](dist/crm.html): open locally in Chromium or another browser. For an immediate
  visual comparison use both themes, scroll the topbar over actual content, open the mobile
  navigation, New deal dialog, popover and detail panel.
- [Source appearance](src/appearance/): actual light/dark token overrides, proposed extensions,
  material recipes, SVG filter and optical renderer. Existing tokens and extensions are separate.
- [Token mapping](docs/token-mapping.tsv) and [historical alignment report](docs/alignment-report.txt)
  explain the relationship to Nevo and the limitations of the previous verification.

From this directory run `node tools/build.mjs` (Node 18+, no npm install). This regenerates
`dist/crm.html` from the exact runtime sources; the committed preview is byte-identical to the
original V13 artifact. The original CRM source archive also included test harnesses and historical
screenshots; those are not vendored here. Generate fresh comparable evidence on the actual Nevo
experiment. Do not interpret old CRM checks as Nevo checks.

Do not import this fixture into production, copy its layout, compatibility layer, domain data or
application code into Nevo. Use the actual appearance as reference and adapt shared materials
to existing Nevo components. Discarding the experimental implementation is a valid outcome.
