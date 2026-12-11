<!-- Generated from brand.json by tools/brand/build.mjs — do not edit. -->

# Nevo SpecFlow — brand reference

Version 0.1.0, 2026-12-11. Source of truth: `brand.json`. Tokens: `tokens/brand.css`, `tokens/brand.json`. Logos: `logos/`. Icons: `icons/`. Fonts: `fonts/`.

`existing` Documented from the repository as it is today. Carries sources. `proposal` New brand guidance, not yet used by the product. Not wired into the product UI. `decision pending` Waits for an owner decision; see decisions. A provisional choice is used until then. `owner decision` Decided by the owner on the date shown; not yet written down in the repository.

Source paths next to a fact (packages/…, docs/…, README.md, assets/brand/…) are source in the Nevo SpecFlow repository: they are not part of this package and are only needed to verify the fact.

## Identity

- **Name:** Nevo SpecFlow `existing` — `docs/architecture/decisions/0008-product-naming-and-surfaces.md:43`
- **Written lockup:** nevo SpecFlow `existing` — `docs/architecture/decisions/0008-product-naming-and-surfaces.md:103`
- **Tagline:** "Spec-driven development with workflows you define." `existing` — `README.md:9`
- **Description:** Nevo SpecFlow runs development workflows defined in your Git repository. Its engine records where each Specification and Task stands, applies the repository's rules, and coordinates work across people and coding agents. That execution state persists across agent sessions. You host Nevo SpecFlow yourself and interact with the project through a browser workbench and CLI. `existing` — `README.md:11`

### Principles

- **Human-led.** The repository owner decides; agents propose options with a recommendation and implement approved work. `existing` — `docs/product/specflow/overview.md:30`, `docs/product/specflow/overview.md:31`
- **Spec-anchored.** Every non-trivial change is anchored to a Specification. `existing` — `docs/product/specflow/overview.md:34`
- **Tool-enforced and deterministic.** The workflow runs through commands with stable, machine-readable output. `existing` — `docs/product/specflow/overview.md:37`
- **Vendor-neutral.** Agents reach the workflow through thin adapters over one source of truth, not one tool. `existing` — `docs/product/specflow/overview.md:40`
- **Self-hosted, in your repository.** Workflow definitions live in your Git repository; you host Nevo SpecFlow yourself. `existing` — `README.md:61`, `README.md:11`

### Personality `proposal`

Is: calm, plain, specific, honest about limits. Is not: hype, clever, alarmist, vague.

### Audience

- **Repository owner (monitor & steer).** Sees the state of active Specifications, separates what requires attention from what is ready, and takes the owner action. `existing` — `docs/product/specflow/ui/personas.md:22`
- **Reviewer.** Reads the Specification against the implementation and inspects the change; may not be the owner. `existing` — `docs/product/specflow/ui/personas.md:34`

### Naming

- Product prose and branding use Nevo SpecFlow as the formal product name. `existing` — `docs/product/shared/vocabulary.md:42`
- The executable is nevo-specflow; never introduce nevo-spec. `existing` — `docs/product/shared/vocabulary.md:49`
- Product and brand names are never translated. `existing` — `docs/product/shared/localization.md:29`
- Do not use the slogan "Interfaces built together": it belongs to Nevo UI, not to Nevo SpecFlow. `existing`

| Term | Meaning | Status |
| --- | --- | --- |
| Nevo SpecFlow | The product as a whole. | `existing` `docs/product/shared/vocabulary.md:30` |
| Nevo SpecFlow CLI | The command-line surface. | `existing` `docs/product/shared/vocabulary.md:31` |
| nevo-specflow | The installed executable. | `existing` `docs/product/shared/vocabulary.md:32` |
| Nevo SpecFlow Runtime | The long-lived local runtime. | `existing` `docs/product/shared/vocabulary.md:33` |
| Nevo SpecFlow UI | The interactive product UI. | `existing` `docs/product/shared/vocabulary.md:34` |
| Nevo UI | The reusable design system, not the product UI. | `existing` `docs/product/shared/vocabulary.md:35` |

Known gaps in the product (documented, not fixed):

- UI copy says "SpecFlow" and "SpecFlow Runtime" without "Nevo". `existing` — `packages/specflow-ui/src/i18n/locales/en.json:74`, `packages/specflow-ui/src/i18n/locales/en.json:95`
- UI copy also names the product "Nevo" alone. `existing` — `packages/specflow-ui/src/i18n/locales/en.json:667`
- The packaging CLI still prints nevo-spec. `existing` — `packages/specflow/packaging/cli.ts:23`, `packages/specflow/packaging/cli.ts:73`
- UI copy writes domain nouns in lowercase ("specification"); README and docs capitalise them ("Specification", "Task"). `existing` — `packages/specflow-ui/src/i18n/locales/en.json:680`, `README.md:11`
- The "nevo" wordmark is live text in Arial Rounded MT Bold; where that font is missing it falls back to Trebuchet MS (the next font in the stack). "SpecFlow" asks for Segoe UI Variable Display, which is licensed for use with Microsoft products only. `existing` — `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:155`, `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:168`

## Brand architecture `proposal`

Minimal two-layer model; only what exists today. No rules for future products.

- **Nevo family (shared):** the N mark geometry; the "nevo" wordmark; Inter; the geometry language (rounded bands, radii); the voice principles; neutral ink and paper; the mark palette as the default Nevo palette.
- **Nevo SpecFlow (product):** the product name in the lockup; the product colour Azure (the "SpecFlow" word); the tagline; product screenshots; the domain vocabulary.

- The mark palette is parametric in code: it is derived from a core colour and an optional secondary colour. `existing` — `packages/specflow-ui/src/brand/nevo/palette.ts:14`, `packages/specflow-ui/src/brand/nevo/palette.ts:15`
- Future products under the Nevo family can reuse Nevo UI and the Nevo mark, so a product accent may differ in future. No rule is set for that now. `existing` — `docs/architecture/decisions/0008-product-naming-and-surfaces.md:118`

## Colour

Four separate layers. Only the first two are brand identity.

### 1. Brand colours `existing`

Official and fixed. Values are measured from the mark (the README logo SVG and the palette the product derives from its two seeds); names are proposals.

| Name | Hex | OKLCH | Role | Status |
| --- | --- | --- | --- | --- |
| Nevo Blue | #2b6bff | oklch(57.9% 0.230 263.3) | Core seed; the top-left end of the ribbon; the default product action colour; the information colour in communication (main path, active element). | `existing` (name `proposal`) |
| Azure | #00aff1 | oklch(71.1% 0.150 234.6) | Middle of the ribbon; the "SpecFlow" word. | `existing` (name `proposal`) |
| Cyan | #21d7e8 | oklch(80.4% 0.133 205.3) | Secondary seed; the bottom-right end of the ribbon. | `existing` (name `proposal`) |
| Deep Blue | #2548ac | oklch(44.0% 0.165 265.3) | Top of the upright bands. | `existing` (name `proposal`) |
| Steel Teal | #277aa5 | oklch(55.0% 0.102 236.0) | Middle of the upright bands. | `existing` (name `proposal`) |
| Teal | #39a8b3 | oklch(67.4% 0.099 204.6) | Bottom of the upright bands. | `existing` (name `proposal`) |
| Ink | #071827 | oklch(20.3% 0.038 247.1) | The "nevo" word on light grounds; text on light grounds. | `existing` (name `proposal`) |
| Night | #011322 | oklch(18.0% 0.041 243.3) | The fold shadow; the darkest brand neutral; dark grounds. | `existing` (name `proposal`) |
| Snow | #f7fafc | oklch(98.3% 0.004 236.5) | The "nevo" word on dark grounds; text on dark grounds. | `existing` (name `proposal`) |

- **Ribbon gradient:** Cyan 0 → Azure 0.49666 → Nevo Blue 1. From the bottom-right (Cyan) to the top-left (Nevo Blue), along the diagonal of the mark field. `existing` — `assets/brand/nevo-specflow-repository-light.svg:6`
- **Band gradient:** Deep Blue 0 → Steel Teal 0.5 → Teal 1. Top to bottom along each upright band. `existing` — `assets/brand/nevo-specflow-repository-light.svg:2`
- The product derives the mark palette from the two seeds (Nevo Blue core, Cyan secondary); the build verifies that the derived palette equals the brand colours above. `existing` — `packages/specflow-ui/src/brand/nevo/palette.ts:175`

### 2. Product colour (Nevo SpecFlow)

| Name | Hex | OKLCH | Role | Status |
| --- | --- | --- | --- | --- |
| SpecFlow Azure | #00aff1 | oklch(71.1% 0.150 234.6) | The primary product colour: the "SpecFlow" word in the lockup. | `existing` |
| Azure on light (AA) | #017eaf | oklch(56.0% 0.118 234.7) | The "SpecFlow" colour in light-ground communication lockups; passes 4.5:1 on white. | `owner decision` |
| Azure on light (large) | #0491c8 | oklch(61.9% 0.130 234.5) | Unused alternative: passes 3:1 on white (large text only). Not used anywhere. | `proposal` |

- Azure stays the primary product colour. The light-ground variant only darkens it, at the same OKLCH hue (234.6), for the "SpecFlow" word on white or Mist. `proposal`
- In communication, every light-ground lockup uses the accessible variant, at every size. The product's own light lockup keeps Azure (existing). `owner decision`

### 3. Product UI palette (reference) `existing`

Configurable tokens owned by @nevo/ui; shown for reference, not brand definitions. Read from `packages/nevo-ui/src/design-system/themes.ts` (`themePalettes`).

| UI role | Light | Dark |
| --- | --- | --- |
| canvas | #f0f1f3 | #151618 |
| surface | #fbfbfc | #202124 |
| surface-raised | #ffffff | #292b2e |
| content-primary | #24272d | #f0f0f2 |
| content-secondary | #555a63 | #b3b5bb |
| content-muted | #636973 | #a0a3ab |
| content-link | #275cae | #9abfff |
| status-info | #2563eb | #60a5fa |
| status-success | #23745b | #82d1ac |
| status-attention | #946018 | #e0b775 |
| status-danger | #c62828 | #f87171 |

- The in-app brand and action colour is configurable at runtime (brandScopeStyle). `existing` — `docs/design-system/implementation/theming.md:138`, `docs/design-system/implementation/theming.md:151`
- Changing the in-app brand colour never changes the brand identity. `owner decision` (2026-12-11)
- UI tokens are not brand colours: do not use them in communication artwork except where the communication palette names them (Mist, secondary text, state colours). `proposal`

### 4. Communication palette `proposal`

For diagrams, slides and marketing. Built only from brand colours and neutrals; no new hues.

| Name | Group, theme | Hex | OKLCH | Role |
| --- | --- | --- | --- | --- |
| Paper | ground, light | #ffffff | oklch(100.0% 0.000 0.0) | Main light ground. |
| Mist | ground, light | #f0f1f3 | oklch(95.8% 0.003 264.5) | Secondary light ground and panels; equals the UI light canvas. |
| Night | ground, dark | #011322 | oklch(18.0% 0.041 243.3) | Main dark ground. |
| Ink | ground, dark | #071827 | oklch(20.3% 0.038 247.1) | Alternative dark ground. |
| Night Surface | ground, dark | #0e2434 | oklch(25.1% 0.041 242.4) | One raised surface step on dark grounds (nodes, cards). Derived: Night + 0.07 OKLCH lightness. |
| Ink text | text, light | #071827 | oklch(20.3% 0.038 247.1) | Primary text on light grounds. |
| Slate text | text, light | #555a63 | oklch(46.6% 0.016 262.3) | Secondary text on light grounds; equals the UI light content-secondary. |
| Snow text | text, dark | #f7fafc | oklch(98.3% 0.004 236.5) | Primary text on dark grounds. |
| Fog text | text, dark | #b3b5bb | oklch(77.3% 0.009 271.3) | Secondary text on dark grounds; equals the UI dark content-secondary. |
| Line | line, light | #d7dadc | oklch(88.7% 0.004 236.5) | Hairlines and dividers on light grounds (decorative, no contrast requirement). |
| Line strong | line, light | #838c93 | oklch(63.5% 0.015 241.1) | Diagram strokes and arrows on light grounds (3:1 non-text). |
| Line (dark) | line, dark | #283845 | oklch(33.2% 0.031 243.4) | Hairlines and dividers on dark grounds (decorative). |
| Line strong (dark) | line, dark | #636f79 | oklch(53.5% 0.021 243.2) | Diagram strokes and arrows on dark grounds (3:1 non-text). |
| Highlight | highlight, both | #2b6bff | oklch(57.9% 0.230 263.3) | The information colour: a main path, an active or key node, one emphasised word on light grounds. Repeat it when it means the same thing; explain it in a legend. |
| Highlight text (dark) | highlight, dark | #00aff1 | oklch(71.1% 0.150 234.6) | Highlight colour for text on dark grounds, where Nevo Blue stays below 4.5:1. |

- **Series (fixed order):** Nevo Blue, Teal, Deep Blue, Cyan, Steel Teal. Use the series colours in this fixed order. At most 4 categories in one graphic (the fifth colour is a spare, so a category can be swapped without reordering); beyond that use shape or direct labels. A series colour below 3:1 against its ground never stands alone: label it directly or outline it in the text colour.
- **States:** Success, attention and danger reuse the product status colours of the matching theme, and only for state. Light: success #23745b, attention #946018, danger #c62828. Dark: success #82d1ac, attention #e0b775, danger #f87171.
- Use the ribbon gradient at most once per composition, as the decorative hero element. Never as a text fill or a background wash.
- Colour is used by function and intensity. Information encoding (the main path, an active or selected element, a type of relation) may use Nevo Blue and the series colours consistently and repeatedly, explained by a legend. A decorative accent (the ribbon gradient, a hero shape) appears at most once per composition. Everything without a meaning stays in text, line and ground colours.
- No colours outside brand colours, neutrals and the product status colours.
- Logotypes are exempt from WCAG text contrast. The existing light lockup sets "SpecFlow" in Azure on white; the accessible light-ground variant (owner decision 2026-12-11) is used in all communication so the word also reads as text.
- Known gap: In the app, "SpecFlow" in the brand lockup is Azure at every size, also on light grounds at 14–16 px, where Azure on white is below the 3:1 large-text minimum. `existing` — `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:167`, `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:94`
- Known gap: The README logo sets both words as live text, so every viewer sees a different font (see the wordmark decision). `existing` — `assets/brand/nevo-specflow-repository-light.svg:7`

#### Verified contrast (WCAG 2)

| Foreground | Ground | Use | Ratio | Minimum |
| --- | --- | --- | --- | --- |
| Ink #071827 | Paper #ffffff | text | 17.96:1 | 4.5:1 |
| Ink #071827 | Mist #f0f1f3 | text | 15.90:1 | 4.5:1 |
| Slate text #555a63 | Paper #ffffff | text | 6.93:1 | 4.5:1 |
| Slate text #555a63 | Mist #f0f1f3 | text | 6.13:1 | 4.5:1 |
| Nevo Blue #2b6bff | Paper #ffffff | text | 4.52:1 | 4.5:1 |
| Nevo Blue #2b6bff | Mist #f0f1f3 | large text | 4.00:1 | 3:1 |
| Paper #ffffff | Nevo Blue #2b6bff | text | 4.52:1 | 4.5:1 |
| Azure on light (AA) #017eaf | Paper #ffffff | text | 4.56:1 | 4.5:1 |
| Azure on light (AA) #017eaf | Mist #f0f1f3 | large text | 4.04:1 | 3:1 |
| Azure on light (large) #0491c8 | Paper #ffffff | large text | 3.57:1 | 3:1 |
| Azure on light (large) #0491c8 | Mist #f0f1f3 | large text | 3.16:1 | 3:1 |
| Line strong #838c93 | Paper #ffffff | graphics | 3.42:1 | 3:1 |
| Line strong #838c93 | Mist #f0f1f3 | graphics | 3.03:1 | 3:1 |
| Snow #f7fafc | Night #011322 | text | 17.93:1 | 4.5:1 |
| Snow #f7fafc | Ink #071827 | text | 17.14:1 | 4.5:1 |
| Snow #f7fafc | Night Surface #0e2434 | text | 15.17:1 | 4.5:1 |
| Fog text #b3b5bb | Night #011322 | text | 9.17:1 | 4.5:1 |
| Fog text #b3b5bb | Night Surface #0e2434 | text | 7.76:1 | 4.5:1 |
| Azure #00aff1 | Night #011322 | text | 7.52:1 | 4.5:1 |
| Azure #00aff1 | Night Surface #0e2434 | text | 6.36:1 | 4.5:1 |
| Nevo Blue #2b6bff | Night #011322 | graphics | 4.16:1 | 3:1 |
| Line strong (dark) #636f79 | Night #011322 | graphics | 3.65:1 | 3:1 |
| Line strong (dark) #636f79 | Night Surface #0e2434 | graphics | 3.09:1 | 3:1 |

Series colours against each ground (below 3:1 needs a direct label or an outline):

| Series | Paper | Mist | Night | Ink | Night Surface |
| --- | --- | --- | --- | --- | --- |
| Nevo Blue | 4.52:1 | 4.00:1 | 4.16:1 | 3.98:1 | 3.52:1 |
| Teal | 2.83:1 (below 3:1) | 2.50:1 (below 3:1) | 6.64:1 | 6.35:1 | 5.62:1 |
| Deep Blue | 8.07:1 | 7.14:1 | 2.33:1 (below 3:1) | 2.23:1 (below 3:1) | 1.97:1 (below 3:1) |
| Cyan | 1.76:1 (below 3:1) | 1.55:1 (below 3:1) | 10.69:1 | 10.22:1 | 9.05:1 |
| Steel Teal | 4.76:1 | 4.21:1 | 3.95:1 | 3.78:1 | 3.34:1 |

## Logo

### Mark `existing`

Three bands: two upright bands and a diagonal ribbon that connects them, with fold shadows where the ribbon passes (left band darkened at the top, right band at the bottom). Field 188 × 176; fold shadow opacity 0.8 (left) and 0.16 (right). Geometry read from `packages/specflow-ui/src/brand/nevo/NevoMark.tsx` (`nevoMarkGeometry`).

- Brand (gradient) `existing` — `packages/specflow-ui/src/brand/nevo/NevoMark.tsx:21`
- Monochrome (one colour, the silhouette without fold shadows) `existing` — `packages/specflow-ui/src/brand/nevo/NevoMark.tsx:98`
- Composition: Mark `existing` — `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:22`
- Composition: Horizontal lockup `existing` — `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:23`
- Composition: Stacked lockup `existing` — `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:24`
- Composition: Signature (lockup with a slogan line; used without a slogan) `existing` — `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:25`
- Repository branding uses the horizontal lockup; the standalone mark is used where a square icon or avatar is required. `existing` — `docs/architecture/decisions/0008-product-naming-and-surfaces.md:106`
- Product sizes: mark 20 / 32 / 64 px; horizontal mark 20 / 28 / 42 px with wordmark 14 / 16 / 24 px `existing`.

### Wordmark `owner decision`

**Decided (owner, 2026-12-11): W1 (Nunito 900) for "nevo" and Inter 500 for "SpecFlow". Final.** Every lockup file uses **W1 — Nunito 900** for "nevo" and **Inter 500** for "SpecFlow". All lettering is outlined.

- The rounded letterforms of Nunito match the geometry of the N mark.
- "nevo" gets its own personality, independent of the product name.
- Nunito 900 next to Inter 500 gives a natural brand > product hierarchy.
- It works on light and dark grounds.
- It is a suitable base for the wider Nevo family.

W3 (M PLUS Rounded 1c 800) was the runner-up: more technical, less distinctive.

| Candidate | Typeface | Licence | Note |
| --- | --- | --- | --- |
| W1 | Nunito 900 | SIL OFL 1.1 | Closest overall to the intended rounded wordmark; same weight (900) the current lockup asks for. |
| W2 | Nunito 1000 | SIL OFL 1.1 | Same skeleton as W1, heavier (variable axis maximum). |
| W3 | M PLUS Rounded 1c 800 | SIL OFL 1.1 | Plain grotesque skeleton with round terminals; tallest x-height of the set. |
| W4 | M PLUS Rounded 1c 900 | SIL OFL 1.1 | W3 at its heaviest weight. |
| W5 | Baloo 2 800 | SIL OFL 1.1 | Bubblier, softer letterforms; the furthest from the intended look. |
| "SpecFlow" 500 | Inter 500 | SIL OFL 1.1 | Chosen by the owner on 2026-12-11: the product font, at the weight the product lockup uses at small and medium sizes. |
| "SpecFlow" 600 | Inter 600 | SIL OFL 1.1 | Heavier alternative; closer in colour to the heavy "nevo". |

Licence notes: Licence notes summarise the public vendor pages below; they are not legal advice. Check the current terms before shipping a logo. [SIL Open Font License FAQ](https://openfontlicense.org/ofl-faq/), [Microsoft typography font FAQ](https://learn.microsoft.com/en-us/typography/fonts/font-faq), [Arial Rounded MT (Microsoft font list)](https://learn.microsoft.com/en-us/typography/font-list/arial-rounded-mt), [Monotype / MyFonts licensing FAQ](https://www.myfonts.com/pages/faq?id=408).

- Geometry `existing`: The README lockup: the mark is 176 units tall, both words are set at 68 units with the baseline 104 units below the top of the mark, "nevo" starts 44 units after the mark's right edge, and "SpecFlow" starts 170 units after "nevo" — a word gap of 0.24 em after the Trebuchet MS Bold fallback (advance 153.6 units at 68). — `assets/brand/nevo-specflow-repository-light.svg:7`, `assets/brand/nevo-specflow-repository-light.svg:7`
- "nevo" is scaled so that its x-height equals the x-height of "SpecFlow"; both words share one baseline. `proposal`
- Stacked: The product's stacked lockup sets the wordmark at 0.48 × the visible mark height (size lg: text-2xl, 24 px, under a 64 px mark box whose visible mark is 176/224 of it). `existing`

### Files

| File | Composition | Variant | Status |
| --- | --- | --- | --- |
| logos/mark-colour.svg | mark | Colour (every allowed ground) | `existing` |
| logos/mark-mono-ink.svg | mark | Monochrome Ink | `proposal` |
| logos/mark-mono-white.svg | mark | Monochrome white | `proposal` |
| logos/horizontal-colour-on-light.svg | horizontal | Colour, light ground (product today) | `existing` |
| logos/horizontal-colour-on-light-accessible.svg | horizontal | Colour, light ground, accessible | `proposal` |
| logos/horizontal-colour-on-dark.svg | horizontal | Colour, dark ground | `existing` |
| logos/horizontal-mono-ink.svg | horizontal | Monochrome Ink | `proposal` |
| logos/horizontal-mono-white.svg | horizontal | Monochrome white | `proposal` |
| logos/stacked-colour-on-light.svg | stacked | Colour, light ground (product today) | `existing` |
| logos/stacked-colour-on-light-accessible.svg | stacked | Colour, light ground, accessible | `proposal` |
| logos/stacked-colour-on-dark.svg | stacked | Colour, dark ground | `existing` |
| logos/stacked-mono-ink.svg | stacked | Monochrome Ink | `proposal` |
| logos/stacked-mono-white.svg | stacked | Monochrome white | `proposal` |

PNG exports: `logos/png/<name>@{1,2,4}x.png`; 1x heights: mark 64 px, horizontal 64 px, stacked 160 px.
"SpecFlow" in every light-ground lockup in communication, at every size: Azure on light (AA) (#017eaf) (owner decision 2026-12-11). Azure on light (large) (#0491c8) is an unused alternative.

### Usage

- Keep clear space of one band width on every side of the mark or lockup (the band is 56 of the mark's 188 units, about 0.3 × the mark width). `proposal`
- Minimum sizes: mark 16 px tall on screen; horizontal lockup with a 20 px tall mark. `proposal`
- Allowed grounds: Paper, Mist, Night and Ink for every variant made for them; Nevo Blue only for the monochrome white variant. Never place the gradient mark on Nevo Blue or on busy imagery; over a screenshot or a gradient, put the logo on a solid Paper or Night scrim. `proposal`
- In the product, the mark is used at 20, 32 and 64 px; the horizontal lockup pairs a 20, 28 or 42 px mark with a 14, 16 or 24 px wordmark. `existing` — `packages/specflow-ui/src/brand/nevo/NevoMark.tsx:9`, `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:94`, `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:95`
- Clear space in numbers: one band = 56 of 188 mark units = 0.30 × the mark width.

Don't `proposal`: Recolour the bands or the ribbon; Stretch or squash; Rotate; Outline the mark or the words; Add effects, glows or shadows; Place the gradient mark on a low-contrast or busy ground; Retype the wordmark in another font; Set "nevo" and "SpecFlow" in other weights or sizes than specified; Separate the words or change their order.

## Typography

- **Inter** (SIL OFL 1.1) for the product UI: every screen of the app. `existing` — `packages/nevo-ui/src/design-system.css:27`, `packages/nevo-ui/src/design-system/fonts.css:6`. Font files: `fonts/`.
- Use Inter also for documentation graphics and all communication: slides, diagrams, announcements and this book. `proposal`
- In the app lockup, "SpecFlow" is set in Segoe UI Variable Display today (Aptos Display, then Inter as fallbacks). The brand wordmark sets it in Inter 500 (owner decision 2026-12-11); this package does not change the app. `existing` — `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:168`
- UI mono stack (code samples): `'SFMono-Regular', Consolas, 'Liberation Mono', monospace`.
- There is no monospace brand face. Code samples use the UI mono stack. `proposal`
- Headings and titles in sentence case, left-aligned. `existing` — `docs/design-system/principles/information-hierarchy.md:80`

### Product UI scale `existing`

Read from `packages/nevo-ui/src/design-system.css`.

| Token | Size | Line height | Weight | Tracking |
| --- | --- | --- | --- | --- |
| --text-title-lg | 20px | 28px | 600 | -0.01em |
| --text-title-md | 16px | 24px | 600 | -0.005em |
| --text-title-sm | 14px | 20px | 600 | 0 |
| --text-body-lg | 15px | 24px | 400 | 0 |
| --text-body-md | 14px | 20px | 400 | 0 |
| --text-body-sm | 12px | 16px | 400 | 0 |
| --text-label-md | 13px | 18px | 600 | 0 |
| --text-label-sm | 12px | 16px | 600 | 0 |
| --text-section-title | 18px | 24px | 600 | -0.005em |
| --text-section-label | 12px | 16px | 600 | 0.12em |
| --text-code-md | 13px | 20px | 400 | 0 |

Radii: control-inline 4px, control 6px, composite 12px, surface 16px.

### Communication scale `proposal`

For slides, graphics and the brand book. Sizes and line heights in px at 1920 × 1080.

| Style | Size / line | Weight | Tracking | Note |
| --- | --- | --- | --- | --- |
| display | 64/72 | 700 | -0.02em |  |
| title | 40/48 | 600 | -0.015em |  |
| heading | 28/36 | 600 | -0.01em |  |
| lead | 20/30 | 400 | 0 |  |
| body | 16/24 | 400 | 0 |  |
| caption | 13/18 | 500 | 0 |  |
| label | 12/16 | 600 | 0.12em | uppercase, = --text-section-label |

## Iconography

- Lucide (lucide-react 1.87.0), outline icons. `existing` — `packages/specflow-ui/package.json:38`
- Product icon sizes: sm 14px, md 18px, lg 48px, xl 80px `existing` (read from `packages/nevo-ui/src/design-system.css`).
- In communication, draw icons on a 24 px grid with a 2 px stroke and round caps and joins (the Lucide defaults). `proposal`
- An icon takes the text colour, or Nevo Blue when it carries the same meaning as the Nevo Blue elements around it. Never multi-coloured. `proposal`
- Icons support labels; they do not replace them. State uses colour and shape together. `proposal`
- Type uses shape; state uses colour. `existing` — `docs/design-system/principles/ui-ux-guidelines.md:99`

## Geometry and visual language `proposal`

**Bands and folds.** Derived from the mark: upright rounded bands, a diagonal ribbon that connects them, and the fold shadow where the ribbon passes.

- Measured: band 56 units wide, corner radius 12 (radius = 0.21 × band width) `existing`.
- **band:** Stable things: the repository, a Specification, a gate.
- **ribbon:** Flow and hand-off: Specification → Task → agent → review.
- **fold:** The point where work passes from one band to the next.
- Round corners in proportion: radius ≈ 0.21 × the band (or node) width, as in the mark.
- Flat shapes; no drop shadows (the product's diagram rule is the same).
- One gradient moment per composition.
- Generous whitespace; left-aligned Inter typography.
- Communication graphics never imitate the app: no sidebars, app chrome, glass panels or invented app screens. Real screenshots appear only as framed product imagery.
- Layout `proposal`: Measure every artwork on the 8 px grid; keep content 64 px from the edges at 1920 px wide and scale the margin with the canvas width.
- Illustration: Abstract geometric compositions made from bands, ribbons, nodes and paths in the brand palette. Avoid: people, mascots, 3D renders, stock photos, neon or glow, purple gradients, generic "AI brain" or robot imagery.

## Diagrams

- Documentation Mermaid source carries no decorative styling; the renderer takes its colours from the tokens. `existing` — `docs/engineering/shared/code-organization.md:500`
- Flat shapes: diagram blocks carry no shadows. `existing` — `packages/nevo-ui/src/components/content/MarkdownDocument/mermaidDiagram.ts:84`
- Designed diagrams `proposal`: Rounded nodes (radius 12 at 1x) with a 1.5 px stroke in the strong line colour. Node titles in Inter 600, sub-labels in Inter 400. Arrows are thin lines with small heads. Nevo Blue marks one meaning per diagram (for example the main path) and the legend names it; end states are outlined, so they do not compete with it. Actors differ by shape, not colour: person = circle badge, agent = rounded-square badge, gate = diamond. Number the layers of an architecture diagram.

## Voice and tone

- Sentence case for titles and labels. `existing` — `docs/product/specflow/ui/interaction-model.md:401`
- Action labels carry no trailing ellipsis; only status text for work in flight may end with one (Saving…). `existing` — `docs/design-system/principles/ui-ux-guidelines.md:181`, `docs/design-system/principles/ui-ux-guidelines.md:184`
- Waiting is not attention: passive waiting is shown calmly; alert styling is reserved for what needs the person. `existing` — `docs/product/specflow/ui/ai-session-ux.md:41`
- Give the reason in plain words with the action, never a vague "not available now". `existing` — `docs/product/specflow/specification-creation.md:179`, `docs/product/specflow/specification-creation.md:183`
- Errors say what happened, what was (or was not) created, and the next action. `existing` — `docs/product/specflow/specification-create-admission-and-errors.md:72`, `packages/specflow-ui/src/i18n/locales/en.json:680`
- The action is "Run with agent", never "Ask agent". `existing` — `docs/architecture/decisions/0026-agent-step-execution.md:77`
- One concept has one term. `existing` — `docs/product/shared/localization.md:90`
- No exclamation marks. The English UI catalogue has none. `existing` — verified: `packages/specflow-ui/src/i18n/locales/en.json` has no "!"
- State limitations plainly, as the README does. `existing` — `README.md:126`, `README.md:151`

### We are / we are not `proposal`

| We are | We are not | Example |
| --- | --- | --- |
| Calm | Alarmist | Waiting for tasks — not a red alert for something that is merely in progress. |
| Plain | Clever | "Run with agent", not a pun or a metaphor. |
| Specific | Vague | "The specification was not created. … Enter a different branch name — the other settings are kept." — not "Not available now". |
| Honest about limits | Hype | "Codex and Antigravity … haven't been verified end to end." |
| Human-led | Autonomous | Agents propose with a recommendation; the owner decides. |
| Consistent | Synonym-hopping | Specification is always Specification, never spec ticket, story or change. |

### Vocabulary `proposal`

- Use: Specification, Task, workflow, step, review, gate, attempt, owner, agent, Run with agent, your repository.
- Avoid: revolutionary, magic, effortless, supercharge, 10x, "AI-powered" as a headline, "autonomous" for agents that need approval, Ask agent, dashboard (as the product name), server (as the name of the backend), nevo-spec.

### Registers `proposal`

- **Product** (UI and documentation): Calm, exact, sentence case; the existing UI copy rules apply. Example: "Review asked for changes on the session cookie Task, so its next Implementation attempt is ready to start."
- **Announcement** (Release notes and social posts): Warmer and shorter, but no hype and no exclamation marks; the concrete outcome comes first. Example: "Agents can now leave notes. An issue outside the Task or an idea goes to the Specification's Notes page instead of getting lost in the chat."
- Announcements never change product terms; they only shorten the sentence around them.

## Applications `proposal`

Reference artwork rendered from this file into examples/ (light and dark where it applies). Every claim in an example must stay true; sources name where each claim comes from.

- Keep the identity, never the app: no sidebars, app chrome, glass panels or invented screens. Real screenshots appear only as framed product imagery.
- Every claim is true and sourced. Workflow and architecture diagrams are read from the repository, not redrawn from memory.
- Colour carries meaning: information colour may repeat with a legend; at most one decorative gradient moment per artwork; everything else is text, line and ground colours.

Reference artwork, rendered from brand.json (attach these to AI image prompts):

- **Product presentation**: [presentation-content-dark.png](examples/presentation-content-dark.png), [presentation-content-light.png](examples/presentation-content-light.png), [presentation-cover-dark.png](examples/presentation-cover-dark.png), [presentation-cover-light.png](examples/presentation-cover-light.png), [presentation-divider-dark.png](examples/presentation-divider-dark.png), [presentation-divider-light.png](examples/presentation-divider-light.png)
- **Specification lifecycle**: [process-diagram-dark.png](examples/process-diagram-dark.png), [process-diagram-light.png](examples/process-diagram-light.png)
- **Architecture**: [architecture-diagram-dark.png](examples/architecture-diagram-dark.png), [architecture-diagram-light.png](examples/architecture-diagram-light.png)
- **Product graphic**: [product-graphic-dark.png](examples/product-graphic-dark.png), [product-graphic-light.png](examples/product-graphic-light.png)
- **Feature announcement: Agent notes**: [feature-announcement-social-dark.png](examples/feature-announcement-social-dark.png), [feature-announcement-social-light.png](examples/feature-announcement-social-light.png), [feature-announcement-square-dark.png](examples/feature-announcement-square-dark.png), [feature-announcement-square-light.png](examples/feature-announcement-square-light.png)
- **Illustration style**: [illustrations-dark.png](examples/illustrations-dark.png), [illustrations-light.png](examples/illustrations-light.png)
- **Logo on grounds**: [logo-grounds.png](examples/logo-grounds.png)
- **Favicon and app icon**: [icons.png](examples/icons.png)

Brand book `proposal`: [nevo-specflow-brand-book.html](book/nevo-specflow-brand-book.html) (open in a browser) and [nevo-specflow-brand-book.pdf](book/nevo-specflow-brand-book.pdf), one 1440 × 900 spread per page.

Icons `proposal`: Favicon and app icon proposals; not wired into the product. Files: `icons/favicon.svg`, `icons/favicon-16.png`, `icons/favicon-32.png`, `icons/apple-touch-icon-180.png`, `icons/app-icon-512.png`, `icons/app-icon-1024.png`, `icons/app-icon-light-512.png`, `icons/app-icon-light-1024.png`.

## Decisions

### Wordmark typeface `owner decision` (decided 2026-12-11)

Which outlined typeface sets "nevo", and which Inter weight sets "SpecFlow"?

- Decided: W1 (Nunito 900) for "nevo" and Inter 500 for "SpecFlow". Final.
- Why: The rounded letterforms of Nunito match the geometry of the N mark.
- Why: "nevo" gets its own personality, independent of the product name.
- Why: Nunito 900 next to Inter 500 gives a natural brand > product hierarchy.
- Why: It works on light and dark grounds.
- Why: It is a suitable base for the wider Nevo family.
- W3 (M PLUS Rounded 1c 800) was the runner-up: more technical, less distinctive.
- Context: Arial Rounded MT Bold, the intended face, is a commercial Monotype font and needs a licence for logo use. Segoe UI Variable is licensed for use with Microsoft products only. Trebuchet MS is only today's accidental fallback; the owner asked not to cement it.
- Compare: `examples/decision-wordmark-nevo.png`, `examples/decision-wordmark-specflow.png`

### Stacked lockup proportion `owner decision` (decided 2026-12-11)

Is the word row of the stacked lockup 0.48 × the mark height (the product today) or 0.36 × (the mark leads)?

- Decided: Keep the existing stacked proportion: the word row stays 0.48 × the mark height.
- Why: This work formalises the existing identity; it is not a rebrand.
- Why: The practical difference is small, so no new area of change is opened.
- Compare: `examples/decision-stacked-ratio.png`

### Mark size in the horizontal lockup `owner decision` (decided 2026-12-11)

Should the mark be smaller relative to the wordmark in the horizontal lockup?

- Decided: Keep the existing horizontal proportion: the mark stays at the product's size next to the wordmark (no smaller mark).
- Why: This work formalises the existing identity; it is not a rebrand.
- Why: The practical difference is small, so no new area of change is opened.
- Context: Raised by the owner on 2026-12-11. The comparison shows the current proportion in three real contexts next to one alternative with the mark about 15% smaller relative to the wordmark.
- Compare: `examples/decision-lockup-proportion.png`

### "SpecFlow" colour on light grounds `owner decision` (decided 2026-12-11)

Which colour sets "SpecFlow" in light-ground communication lockups?

- Decided: Light-ground communication lockups use the accessible variant, Azure on light (AA) (#017eaf), at every size. The product's own lockup keeps Azure. Azure on light (large) (#0491c8) is an unused alternative.
- Why: It passes 4.5:1 on white, so "SpecFlow" stays readable at every size.
