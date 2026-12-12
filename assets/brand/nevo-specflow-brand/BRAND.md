<!-- Generated from brand.json by tools/brand/build.mjs — do not edit. -->

# Nevo SpecFlow — brand reference

Version 0.2.0, 2026-12-12. Source of truth: `brand.json`. Product facts: `product-context.md`. Tokens: `tokens/`. Logos: `logos/`. Screenshots: `screenshots/`. Icons: `icons/`. Fonts: `fonts/`.

## How to read this file

Approved rules (observed facts and owner decisions) are binding. Design recommendations are starting points that leave room for design judgement. The brand book shows both without labels; this file and BRAND.md say which is which.

- `approved: observed` Observed in the product: documented from the Nevo SpecFlow repository (code, docs, README) as it is today, with its source. An approved rule.
- `approved: owner decision` Owner decision: decided by the owner on the date shown. An approved rule.
- `recommendation` Design recommendation: guidance for communication material. Follow it by default; deviate when the format or the content gives a reason. Not an owner decision and not wired into the product.

Source paths next to a fact (packages/…, docs/…, README.md, assets/brand/…) are source in the Nevo SpecFlow repository: they are not part of this package and are only needed to verify the fact.

## Identity

- **Name:** Nevo SpecFlow `approved: observed` — `docs/architecture/decisions/0008-product-naming-and-surfaces.md:43`
- **Written lockup:** nevo SpecFlow `approved: observed` — `docs/architecture/decisions/0008-product-naming-and-surfaces.md:103`
- **Tagline:** "Spec-driven development with workflows you define." `approved: observed` — `README.md:9`
- **Description:** Nevo SpecFlow runs development workflows defined in your Git repository. Its engine records where each Specification and Task stands, applies the repository's rules, and coordinates work across people and coding agents. That execution state persists across agent sessions. You host Nevo SpecFlow yourself and interact with the project through a browser workbench and CLI. `approved: observed` — `README.md:11`

What the product does, its workflows and vocabulary: `product-context.md` (generated from the repository).

**Workflows are configurable.** Each repository defines its own workflow steps, who may execute them, transitions, returns and escalations. The standard Specification and Task workflows are the starting points Nevo SpecFlow installs: describe them as examples ("in the standard Specification workflow, …"), never as how Nevo SpecFlow works. product-context.md separates what the Engine does for every workflow from what a definition chooses.

### Principles

- **Human-led.** The repository owner makes scope and architecture decisions; agents propose options with a recommendation and implement approved work. `approved: observed` — `docs/product/specflow/overview.md:30`, `docs/product/specflow/overview.md:31`
- **Spec-anchored.** Every non-trivial change is anchored to a Specification. `approved: observed` — `docs/product/specflow/overview.md:34`
- **Tool-enforced and deterministic.** The workflow runs through commands with stable, machine-readable output. `approved: observed` — `docs/product/specflow/overview.md:37`
- **Vendor-neutral.** Agents use the workflow through thin adapters over one source of truth, so it is not tied to a single agent tool. `approved: observed` — `docs/product/specflow/overview.md:40`
- **Self-hosted, in your repository.** Workflow definitions live in your Git repository; you host Nevo SpecFlow yourself. `approved: observed` — `README.md:61`, `README.md:11`

### Personality `recommendation`

Is: calm, plain, specific, honest about limits. Is not: hype, clever, alarmist, vague.

### Audience

- **Repository owner (monitor & steer).** Sees the state of active Specifications, separates what requires attention from what is ready, and takes the owner action. `approved: observed` — `docs/product/specflow/ui/personas.md:22`
- **Reviewer.** Reads the Specification against the implementation and inspects the change; may not be the owner. `approved: observed` — `docs/product/specflow/ui/personas.md:34`

### Naming

- Product prose and branding use Nevo SpecFlow as the formal product name. `approved: observed` — `docs/product/shared/vocabulary.md:42`
- The executable is nevo-specflow; never introduce nevo-spec. `approved: observed` — `docs/product/shared/vocabulary.md:49`
- Product and brand names are never translated. `approved: observed` — `docs/product/shared/localization.md:29`
- Do not use the slogan "Interfaces built together": it belongs to Nevo UI, not to Nevo SpecFlow. `approved: observed`

| Term | Meaning | Kind |
| --- | --- | --- |
| Nevo SpecFlow | The product as a whole. | `approved: observed` `docs/product/shared/vocabulary.md:30` |
| Nevo SpecFlow CLI | The command-line surface. | `approved: observed` `docs/product/shared/vocabulary.md:31` |
| nevo-specflow | The installed executable. | `approved: observed` `docs/product/shared/vocabulary.md:32` |
| Nevo SpecFlow Runtime | The long-lived local runtime. | `approved: observed` `docs/product/shared/vocabulary.md:33` |
| Nevo SpecFlow UI | The interactive product UI. | `approved: observed` `docs/product/shared/vocabulary.md:34` |
| Nevo UI | The reusable design system, not the product UI. | `approved: observed` `docs/product/shared/vocabulary.md:35` |

Known gaps in the product (documented, not fixed here):

- UI copy says "SpecFlow" and "SpecFlow Runtime" without "Nevo". `approved: observed` — `packages/specflow-ui/src/i18n/locales/en.json:74`, `packages/specflow-ui/src/i18n/locales/en.json:95`
- UI copy also names the product "Nevo" alone. `approved: observed` — `packages/specflow-ui/src/i18n/locales/en.json:667`
- The packaging CLI still prints nevo-spec. `approved: observed` — `packages/specflow/packaging/cli.ts:23`, `packages/specflow/packaging/cli.ts:73`
- UI copy writes domain nouns in lowercase ("specification"); README and docs capitalise them ("Specification", "Task"). `approved: observed` — `packages/specflow-ui/src/i18n/locales/en.json:680`, `README.md:11`
- The "nevo" wordmark is live text in Arial Rounded MT Bold; where that font is missing it falls back to Trebuchet MS (the next font in the stack). "SpecFlow" asks for Segoe UI Variable Display, which is licensed for use with Microsoft products only. `approved: observed` — `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:155`, `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:168`

## Brand architecture `recommendation`

A minimal two-layer model that covers only what exists today. It sets no rules for future products.

- **Nevo family (shared):** the N mark geometry; the "nevo" wordmark; Inter; the visual language (composition, the slanted edge, full colour grounds); the voice principles; neutral ink and paper; the mark palette as the default Nevo palette.
- **Nevo SpecFlow (product):** the product name in the lockup; the product colour Azure (the "SpecFlow" word); the tagline; product screenshots; the domain vocabulary.

- The mark palette is parametric in code: it is derived from a core colour and an optional secondary colour. `approved: observed` — `packages/specflow-ui/src/brand/nevo/palette.ts:14`, `packages/specflow-ui/src/brand/nevo/palette.ts:15`
- Future products under the Nevo family can reuse Nevo UI and the Nevo mark, so a product accent may differ in future. No rule is set for that now. `approved: observed` — `docs/architecture/decisions/0008-product-naming-and-surfaces.md:118`

## Colour

Four separate layers. Only the first two are brand identity. There are no target colour proportions; see Visual language for full grounds.

### 1. Brand colours `approved: observed`

Official and fixed. The values are measured from the mark: the README logo SVG and the palette the product derives from two base colours. The colour names are design recommendations.

| Name | Hex | OKLCH | Role | Kind |
| --- | --- | --- | --- | --- |
| Nevo Blue | #2b6bff | oklch(57.9% 0.230 263.3) | Primary base colour of the mark palette; the top-left end of the ribbon; the default product action colour; the information colour in communication (main path, active element). | `approved: observed` (name `recommendation`) |
| Azure | #00aff1 | oklch(71.1% 0.150 234.6) | Middle of the ribbon; the "SpecFlow" word. | `approved: observed` (name `recommendation`) |
| Cyan | #21d7e8 | oklch(80.4% 0.133 205.3) | Secondary base colour of the mark palette; the bottom-right end of the ribbon. | `approved: observed` (name `recommendation`) |
| Deep Blue | #2548ac | oklch(44.0% 0.165 265.3) | Top of the upright bands. | `approved: observed` (name `recommendation`) |
| Steel Teal | #277aa5 | oklch(55.0% 0.102 236.0) | Middle of the upright bands. | `approved: observed` (name `recommendation`) |
| Teal | #39a8b3 | oklch(67.4% 0.099 204.6) | Bottom of the upright bands. | `approved: observed` (name `recommendation`) |
| Ink | #071827 | oklch(20.3% 0.038 247.1) | The "nevo" word on light grounds; text on light grounds. | `approved: observed` (name `recommendation`) |
| Night | #011322 | oklch(18.0% 0.041 243.3) | The fold shadow; the darkest brand neutral; dark grounds. | `approved: observed` (name `recommendation`) |
| Snow | #f7fafc | oklch(98.3% 0.004 236.5) | The "nevo" word on dark grounds; text on dark grounds. | `approved: observed` (name `recommendation`) |

- **Brand gradient:** Cyan 0 → Azure 0.49666 → Nevo Blue 1. From the bottom-right (Cyan) to the top-left (Nevo Blue), along the diagonal of the mark field. `approved: observed` — `assets/brand/nevo-specflow-repository-light.svg:6`
- **Mark band gradient:** Deep Blue 0 → Steel Teal 0.5 → Teal 1. Top to bottom along each upright band. `approved: observed` — `assets/brand/nevo-specflow-repository-light.svg:2`
- The product derives the mark palette from two base colours, Nevo Blue (primary) and Cyan (secondary). The build checks that the derived palette matches the brand colours above. `approved: observed` — `packages/specflow-ui/src/brand/nevo/palette.ts:175`

### 2. Product colour (Nevo SpecFlow)

| Name | Hex | OKLCH | Role | Kind |
| --- | --- | --- | --- | --- |
| SpecFlow Azure | #00aff1 | oklch(71.1% 0.150 234.6) | The primary product colour: the "SpecFlow" word in the lockup. | `approved: observed` |
| Azure on light (AA) | #017eaf | oklch(56.0% 0.118 234.7) | Recommended variant of the "SpecFlow" word in communication lockups on light grounds (Paper, Snow, Mist); passes 4.5:1 on white. Not a palette colour and not a general communication colour. | `recommendation` |

- Azure stays the product colour of the "SpecFlow" word. The light-ground variant only darkens it, at the same OKLCH hue (234.6), so the word also reads as text on white. `recommendation`
- On light grounds, communication lockups use the accessible variant (the "SpecFlow" word in Azure on light) at every size. The product's own light lockup keeps Azure. Use the variant for the "SpecFlow" word only, not as a colour for text, shapes or backgrounds. `recommendation`
- Recommended: on light grounds (Paper, Snow, Mist), communication lockups set "SpecFlow" in Azure on light (AA) (#017eaf). This is a variant of the word only, not a change to the palette and not a colour for other text or shapes. `recommendation`

### 3. Product UI palette (reference) `approved: observed`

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

- The in-app brand and action colour is configurable at runtime (brandScopeStyle). `approved: observed` — `docs/design-system/implementation/theming.md:138`, `docs/design-system/implementation/theming.md:151`
- Changing the in-app brand colour never changes the brand identity. `approved: owner decision` (2026-12-11)
- UI tokens are not brand colours: do not use them in communication artwork except where the communication palette names them (Mist, secondary text, state colours). `recommendation`

### 4. Communication palette `recommendation`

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
- Colour is used by function and intensity. Information encoding (the main path, an active or selected element, a type of relation) may use Nevo Blue and the series colours consistently and repeatedly, explained by a legend. A decorative accent (a brand gradient plane, a hero shape) appears at most once per composition. Everything without a meaning stays in text, line and ground colours. `approved: owner decision` (2026-12-11)
- No colours outside brand colours, neutrals and the product status colours. `recommendation`
- Logotypes are exempt from WCAG text contrast. The product's light lockup sets "SpecFlow" in Azure on white; communication on light grounds uses the accessible lockup variant so the word also reads as text. `recommendation`
- Known gap: In the app, "SpecFlow" in the brand lockup is Azure at every size, also on light grounds at 14–16 px, where Azure on white is below the 3:1 large-text minimum. `approved: observed` — `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:167`, `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:94`
- Known gap: The README logo sets both words as live text, so every viewer sees a different font (see the wordmark decision). `approved: observed` — `assets/brand/nevo-specflow-repository-light.svg:7`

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

### Mark `approved: observed`

Three bands: two upright bands and a diagonal ribbon that connects them, with fold shadows where the ribbon passes (left band darkened at the top, right band at the bottom). Field 188 × 176; fold shadow opacity 0.8 (left) and 0.16 (right). Geometry read from `packages/specflow-ui/src/brand/nevo/NevoMark.tsx` (`nevoMarkGeometry`).

- Brand (gradient) `approved: observed` — `packages/specflow-ui/src/brand/nevo/NevoMark.tsx:21`
- Monochrome (one colour, the silhouette without fold shadows) `approved: observed` — `packages/specflow-ui/src/brand/nevo/NevoMark.tsx:98`
- Composition: Mark `approved: observed` — `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:22`
- Composition: Horizontal lockup `approved: observed` — `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:23`
- Composition: Stacked lockup `approved: observed` — `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:24`
- Composition: Signature (lockup with a slogan line; used without a slogan) `approved: observed` — `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:25`
- Repository branding uses the horizontal lockup; the standalone mark is used where a square icon or avatar is required. `approved: observed` — `docs/architecture/decisions/0008-product-naming-and-surfaces.md:106`
- Product sizes: mark 20 / 32 / 64 px; horizontal mark 20 / 28 / 42 px with wordmark 14 / 16 / 24 px `approved: observed`.

### Wordmark `approved: owner decision`

W1 (Nunito 900) for "nevo" and Inter 500 for "SpecFlow". Final. Every lockup file uses **Nunito 900** for "nevo" and **Inter 500** for "SpecFlow". All lettering is outlined, so no font is needed to use the logo.

Licence notes: Licence notes summarise the public vendor pages below; they are not legal advice. Check the current terms before shipping a logo. [SIL Open Font License FAQ](https://openfontlicense.org/ofl-faq/), [Microsoft typography font FAQ](https://learn.microsoft.com/en-us/typography/fonts/font-faq), [Arial Rounded MT (Microsoft font list)](https://learn.microsoft.com/en-us/typography/font-list/arial-rounded-mt), [Monotype / MyFonts licensing FAQ](https://www.myfonts.com/pages/faq?id=408).

- Geometry `approved: observed`: The README lockup: the mark is 176 units tall, both words are set at 68 units with the baseline 104 units below the top of the mark, "nevo" starts 44 units after the mark's right edge, and "SpecFlow" starts 170 units after "nevo" — a word gap of 0.24 em after the Trebuchet MS Bold fallback (advance 153.6 units at 68). — `assets/brand/nevo-specflow-repository-light.svg:7`, `assets/brand/nevo-specflow-repository-light.svg:7`
- "nevo" is scaled so that its x-height equals the x-height of "SpecFlow"; both words share one baseline. `recommendation`
- Stacked: The product's stacked lockup sets the wordmark at 0.48 × the visible mark height (size lg: text-2xl, 24 px, under a 64 px mark box whose visible mark is 176/224 of it). `approved: observed`

### Files

| File | Composition | Variant | Kind |
| --- | --- | --- | --- |
| logos/mark-colour.svg | mark | Colour (every allowed ground) | `approved: observed` |
| logos/mark-mono-ink.svg | mark | Monochrome Ink | `recommendation` |
| logos/mark-mono-white.svg | mark | Monochrome white | `recommendation` |
| logos/horizontal-colour-on-light.svg | horizontal | Colour, light ground (product today) | `approved: observed` |
| logos/horizontal-colour-on-light-accessible.svg | horizontal | Colour, light ground, accessible | `recommendation` |
| logos/horizontal-colour-on-dark.svg | horizontal | Colour, dark ground | `approved: observed` |
| logos/horizontal-mono-ink.svg | horizontal | Monochrome Ink | `recommendation` |
| logos/horizontal-mono-white.svg | horizontal | Monochrome white | `recommendation` |
| logos/stacked-colour-on-light.svg | stacked | Colour, light ground (product today) | `approved: observed` |
| logos/stacked-colour-on-light-accessible.svg | stacked | Colour, light ground, accessible | `recommendation` |
| logos/stacked-colour-on-dark.svg | stacked | Colour, dark ground | `approved: observed` |
| logos/stacked-mono-ink.svg | stacked | Monochrome Ink | `recommendation` |
| logos/stacked-mono-white.svg | stacked | Monochrome white | `recommendation` |

PNG exports: `logos/png/<name>@{1,2,4}x.png`; 1x heights: mark 64 px, horizontal 64 px, stacked 160 px.

### Usage

- Keep clear space of one band width on every side of the mark or lockup (the band is 56 of the mark's 188 units, about 0.3 × the mark width). `recommendation`
- Minimum sizes: mark 16 px tall on screen; horizontal lockup with a 20 px tall mark. `recommendation`
- Allowed grounds: Paper, Mist, Night and Ink for every variant made for them; Nevo Blue only for the monochrome white variant. Never place the gradient mark on Nevo Blue or on busy imagery; over a screenshot or a gradient, put the logo on a solid Paper or Night scrim. `recommendation`
- In the product, the mark is used at 20, 32 and 64 px; the horizontal lockup pairs a 20, 28 or 42 px mark with a 14, 16 or 24 px wordmark. `approved: observed` — `packages/specflow-ui/src/brand/nevo/NevoMark.tsx:9`, `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:94`, `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:95`
- Clear space in numbers: one band = 56 of 188 mark units = 0.30 × the mark width.

Don't `recommendation`: Recolour the bands or the ribbon; Stretch or squash; Rotate; Outline the mark or the words; Add effects, glows or shadows; Place the gradient mark on a low-contrast or busy ground; Retype the wordmark in another font; Set "nevo" and "SpecFlow" in other weights or sizes than specified; Separate the words or change their order.

## Typography

- **Inter** (SIL OFL 1.1) for the product UI: every screen of the app. `approved: observed` — `packages/nevo-ui/src/design-system.css:27`, `packages/nevo-ui/src/design-system/fonts.css:6`. Font files: `fonts/`.
- Use Inter also for documentation graphics and all communication: slides, diagrams, announcements and this book. `recommendation`
- In the app lockup, "SpecFlow" is set in Segoe UI Variable Display today (Aptos Display, then Inter as fallbacks). The brand wordmark sets it in Inter 500 (owner decision 2026-12-11); this package does not change the app. `approved: observed` — `packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx:168`
- UI mono stack (code samples): `'SFMono-Regular', Consolas, 'Liberation Mono', monospace`.
- There is no monospace brand face. Code samples use the UI mono stack. `recommendation`
- Headings and titles in sentence case, left-aligned. `approved: observed` — `docs/design-system/principles/information-hierarchy.md:80`

### Communication scale `recommendation`

For slides, graphics and the brand book. Sizes and line heights in px at 1920 × 1080.

| Style | Size / line | Weight | Tracking | Note |
| --- | --- | --- | --- | --- |
| statement | 144/148 | 600 | -0.04em | For a few words on a statement slide or cover. Does not replace Display. |
| display | 64/72 | 700 | -0.02em |  |
| title | 40/48 | 600 | -0.015em |  |
| heading | 28/36 | 600 | -0.01em |  |
| lead | 20/30 | 400 | 0 |  |
| body | 16/24 | 400 | 0 |  |
| caption | 13/18 | 500 | 0 |  |
| label | 12/16 | 600 | 0.12em | uppercase, = --text-section-label |

### Type sizes per format `recommendation`

Starting points for type sizes, measured at the format's native size. Adjust them to the content; they are not hard limits.

**Slides, 1920 × 1080** (px)

| Element | Size |
| --- | --- |
| Statement | 144 |
| Cover title | 96–136 |
| Slide title | 56–72 |
| Running text and lists | 32–42 |
| Labels, captions, sources | 24–28 |

Slides shown on a large screen need running text of about 32–42 px. Smaller text is for labels and sources.

**Social cards, 1200 × 675 and 1080 × 1080** (px)

| Element | Size |
| --- | --- |
| Headline | 56–88 |
| Supporting line | 26–34 |
| Labels | 18–22 |

Cards are seen small in a feed: one headline, one supporting line.

**Diagrams** (px)

| Element | Size |
| --- | --- |
| Documentation, shown at 100 %: node titles | 15–18 |
| Documentation: labels and legend | 12–14 |
| Presentation, 1920 × 1080: node titles | 32–40 |
| Presentation: labels and legend | 24–28 |

Check the size at which the diagram will be shown, not the size of the source file.

**Documents and web pages** (px)

| Element | Size |
| --- | --- |
| Body | 14–16 |
| Lead | 18–22 |
| Headings | 24–40 |
| Captions | 12–13 |

### Product UI scale (reference) `approved: observed`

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

## Iconography

- Lucide (lucide-react 1.87.0), outline icons. `approved: observed` — `packages/specflow-ui/package.json:38`
- Product icon sizes: sm 14px, md 18px, lg 48px, xl 80px `approved: observed` (read from `packages/nevo-ui/src/design-system.css`).
- In communication, draw icons on a 24 px grid with a 2 px stroke and round caps and joins (the Lucide defaults). `recommendation`
- An icon takes the text colour, or Nevo Blue when it carries the same meaning as the Nevo Blue elements around it. Never multi-coloured. `recommendation`
- Icons support labels; they do not replace them. State uses colour and shape together. `recommendation`
- Type uses shape; state uses colour. `approved: observed` — `docs/design-system/principles/ui-ux-guidelines.md:99`

## Visual language

Nevo SpecFlow layouts use large areas of flat colour, a slanted edge between them, a large difference in type size, and the full brand palette. None of these is required; use them where they help the content.

- **Slanted edge.** Where a layout uses a slanted edge, tilt it about 20° from vertical. 15–30° is acceptable; avoid 45° and steep angles. Use the slanted edge to divide a page into areas, to separate a dark area from a light one, or to frame an image or a screenshot. Make it part of the layout from the start; no format requires it. `approved: owner decision`
  - A large colour plane that takes one side of a cover, an opener or a slide.
  - A slanted boundary between a light and a dark surface.
  - A plane that runs off the page at one or two edges.
  - Two overlapping planes in neighbouring colours (for example Deep Blue and the brand gradient).
  - A slanted mask for a screenshot, an illustration or a colour field.
- **Placement.** A plane can sit on the left or the right, or start at the top or the bottom edge. Vary the placement between pages and slides instead of repeating one layout. `recommendation`
- **Grounds.** Full grounds of Nevo Blue, Deep Blue, Ink and Night are part of the identity. Use them for covers, chapter openers, statement slides and marketing. Most content pages use Paper, Snow or Mist. The brand gradient (Nevo Blue → Azure → Cyan) may fill a large plane as part of the composition. Do not use it as a glow, a text fill or a wash behind text. There are no target colour proportions. Judge the balance on the page itself: a light page should not look empty, and a dark page should not look heavy. `approved: owner decision`
- **Margins.** The base margin is 64 px at 1920 px wide; scale it with the canvas width. Use larger margins when the layout or the format needs them. `approved: owner decision` Place elements on an 8 px grid at 1920 × 1080. `recommendation`
- **Registers.** The three registers share the logo, palette and type; they differ in how freely the layout is composed. `approved: owner decision`
  - **Functional** (Diagrams, architecture, technical documentation): Accuracy and legibility come first. Do not add slanted planes to a diagram. A colour may repeat when it always means the same thing, and the legend says what that is.
  - **Editorial** (The brand book, presentations, articles, training material): Layouts built from type, asymmetry and differences in size, with the page divided into clear areas. Use planes and full-colour grounds on openers and selected pages.
  - **Expressive** (Covers, marketing, announcements, brand material): More freedom with colour, gradients, large planes and type. Each piece still makes one point, and every claim must be true.
  - Do not apply diagram rules to marketing, or marketing freedom to diagrams.

Composition `recommendation`:

- Align elements vertically and horizontally. A slanted edge is the one exception.
- Use few elements and size each one deliberately. Leave space empty instead of filling it.
- Make the main message clearly larger than everything else. A difference in size works better than adding elements.
- Left-aligned Inter, sentence case. One message per slide or card.
- Light and dark pages in one document use the same margins, type and palette, so they look like one publication.

Illustration `recommendation`: Prefer real product screenshots, diagrams that explain the subject, and abstract layouts of flat planes in the brand palette. Avoid people and mascots, 3D renders and stock photos, neon, glow and lens effects, purple gradients, robots or "AI brain" imagery.

Avoid `approved: owner decision`:

- Deforming, stretching or taking apart the N, or rebuilding the logo as decoration.
- Wide white stripes or random separators as a motif; repeated parallel stripes; heavy ribbons.
- State rails, progress bars or workflow steps used as ornament. Show a workflow only when it is the information the reader needs.
- A large Lucide icon as the main illustration.
- Card, panel or dashboard aesthetics in communication material.
- Geometric shapes that have no role in the composition.
- Neon, glow and effects that look like generic AI graphics.

## Diagrams

- Documentation Mermaid source carries no decorative styling; the renderer takes its colours from the tokens. `approved: observed` — `docs/engineering/shared/code-organization.md:500`
- Flat shapes: diagram blocks carry no shadows. `approved: observed` — `packages/nevo-ui/src/components/content/MarkdownDocument/mermaidDiagram.ts:84`
- Designed diagrams `recommendation`: For documentation and presentation diagrams drawn outside Mermaid.
  - A documentation diagram is complete and exact; a presentation diagram may leave out detail but must not change the meaning.
  - Show the main path first and clearly; returns and exceptions are visibly secondary (thinner, dashed or muted) and labelled with their condition.
  - Name who acts at each step (person, agent, or either) and where a person must decide or accept.
  - Nevo Blue marks one meaning per diagram (for example the main path), and the legend names it.
  - Flat shapes, no shadows. Node titles in Inter 600, labels in Inter 400.
  - Draw a workflow from its definition, never from memory, and name it in the title or caption (for example "the standard Specification workflow"): workflows are configured per repository.

## Product screenshots `approved: observed`

Real product imagery. The screenshots are captured from the real app with demo data; screenshots/provenance.json records the capture date, the app version and the source commit.

Captured 2026-12-12 from Nevo SpecFlow UI (nevo-specflow start --demo, demo data), app version 0.0.0, source commit `a2b27f423` (2026-12-11, "feat(ui): specification and task overview redesign (#357)"). Captured from the real app (nevo-specflow start --demo) at device scale 2 by tools/brand/capture-screenshots.mjs. Replace them by capturing again, never by editing.

| File | Shows | Theme | Size |
| --- | --- | --- | --- |
| `screenshots/specifications-light.png` | The Specifications screen with demo data: Specifications grouped by Requires attention, In progress and Not started, with their workflow step and Task progress. | light | 1440 × 900 at 2x |
| `screenshots/specifications-dark.png` | The same screen in the dark theme. | dark | 1440 × 900 at 2x |
| `screenshots/overview-light.png` | The Specification overview of a demo Specification waiting for its Tasks: the current step, Task progress, the Tasks ready to run with agent, and its documents. | light | 1440 × 900 at 2x |
| `screenshots/overview-dark.png` | The same screen in the dark theme. | dark | 1440 × 900 at 2x |
| `screenshots/overview-now-light.png` | Only the block with the current step: Waiting for Tasks, Task progress, the next Tasks with Run with agent, and the last completed result. | light | cropped |
| `screenshots/specifications-list.png` | The Specifications screen in the dark theme, as the examples crop it. | dark | 1440 × 900 at 2x |
| `screenshots/specification-overview-ui-1234.png` | The overview of a demo Specification with items that require attention, in the dark theme. | dark | 1440 × 900 at 2x |
| `screenshots/task-review-ready.png` | The Return to the Specification context Task of UI-1234, ready for Review, in the dark theme. | dark | 1440 × 900 at 2x |

### Using and cropping screenshots `recommendation`

- Use only the real, current screenshots in this folder, or new ones captured the same way. Never invent, redraw or mock up an app screen.
- Cropping is fine when it keeps the meaning: a crop may show one part of a screen (a block, a group, a row) as long as nothing in it becomes false or misleading without the part that was cut off.
- Do not cut through text, numbers or a control, and do not crop a status away from the item it belongs to.
- Do not change anything inside a screenshot (text, counts, states, colours); scale and crop only.
- Show a screenshot large enough to read. A tight crop shown large is better than a full window reduced until its text is unreadable.
- Place a screenshot on a calm ground, optionally with a hairline or a slanted mask. No device mock-ups, perspective, shadows or a second window frame.
- Say that the screen shows demo data wherever the data could be taken for real.
- Check the date and commit in provenance.json before use; capture again after the screen was redesigned.

## Voice and tone

- Sentence case for titles and labels. `approved: observed` — `docs/product/specflow/ui/interaction-model.md:401`
- Action labels carry no trailing ellipsis; only status text for work in flight may end with one (Saving…). `approved: observed` — `docs/design-system/principles/ui-ux-guidelines.md:181`, `docs/design-system/principles/ui-ux-guidelines.md:184`
- Waiting is not attention: passive waiting is shown calmly; alert styling is reserved for what needs the person. `approved: observed` — `docs/product/specflow/ui/ai-session-ux.md:41`
- Give the reason in plain words with the action, never a vague "not available now". `approved: observed` — `docs/product/specflow/specification-creation.md:179`, `docs/product/specflow/specification-creation.md:183`
- Errors say what happened, what was (or was not) created, and the next action. `approved: observed` — `docs/product/specflow/specification-create-admission-and-errors.md:72`, `packages/specflow-ui/src/i18n/locales/en.json:680`
- The action is "Run with agent", never "Ask agent". `approved: observed` — `docs/architecture/decisions/0026-agent-step-execution.md:77`
- One concept has one term. `approved: observed` — `docs/product/shared/localization.md:90`
- No exclamation marks. The English UI catalogue has none. `approved: observed` — verified: `packages/specflow-ui/src/i18n/locales/en.json` has no "!"
- State limitations plainly, as the README does. `approved: observed` — `README.md:126`, `README.md:151`

### We are / we are not `recommendation`

| We are | We are not | Example |
| --- | --- | --- |
| Calm | Alarmist | Waiting for tasks is shown as a normal status. Red alert styling is for problems, not for work in progress. |
| Plain | Clever | "Run with agent", not a pun or a metaphor. |
| Specific | Vague | "The specification was not created. … Enter a different branch name — the other settings are kept." — not "Not available now". |
| Honest about limits | Hype | "Codex and Antigravity … haven't been verified end to end." |
| Human-led | Autonomous | Agents propose options with a recommendation and implement approved work. |
| Consistent | Synonym-hopping | Specification is always Specification, never spec ticket, story or change. |

### Product terminology

How to name the product and its objects in communication.

- Use the product's terms for its objects, with their meaning: Specification, Task, workflow, step, review, gate, attempt, Session, owner, agent. One concept has one term. `approved: observed` — `docs/product/shared/vocabulary.md:24`
- In communication, capitalise Specification and Task, as the README does. The UI writes them in lowercase (a known gap); do not copy that into marketing. `recommendation`
- A Specification is not a ticket, story, epic or "change". In the UI, Changes names the Git diff view of a Specification, not a unit of work. `approved: observed` — `docs/product/shared/vocabulary.md:80`
- Call the application Nevo SpecFlow UI and the backend Nevo SpecFlow Runtime (UI and Runtime when the context is clear). "Dashboard" may name a screen, never the product; "server" is not the name of the backend. `approved: observed` — `docs/product/shared/vocabulary.md:44`, `docs/product/shared/vocabulary.md:46`
- Name a screen as the UI names it: Specifications, Specification overview, New specification, or a Session by its title. `approved: observed` — `docs/product/shared/vocabulary.md:85`
- Say who acts. The owner decides scope and direction; agents propose options with a recommendation and implement approved work. Who may do each step (a person, an agent or either) is set by the workflow definition, so describe it for the workflow you show. Do not call agents autonomous. `approved: observed` — `docs/product/specflow/overview.md:30`, `docs/product/specflow/overview.md:31`
- Workflows are configurable. Every step, executor, transition, return and escalation is defined per workflow in YAML in each repository; the standard Specification and Task workflows are the definitions SpecFlow installs as starting points. Present them as examples ("in the standard Specification workflow, …"), never as how Nevo SpecFlow works. Separate what the Engine does for every workflow from what a definition chooses; product-context.md shows both. `approved: observed` — `README.md:61`, `docs/architecture/workflow/workflow-definitions-and-gates.md:138`

### Vocabulary `recommendation`

- Use: Specification, Task, workflow, step, review, gate, attempt, owner, agent, Run with agent, your repository.
- Avoid: revolutionary, magic, effortless, supercharge, 10x, "AI-powered" as a headline, "autonomous" for agents that need approval, Ask agent, dashboard (as the product name), server (as the name of the backend), nevo-spec.

### Registers `recommendation`

- **Product** (UI and documentation): Plain and exact, in sentence case. The existing UI copy rules apply. Example: "Review asked for changes on the session cookie Task, so its next Implementation attempt is ready to start."
- **Announcement** (Release notes and social posts): Shorter and less formal than product copy, without hype or exclamation marks. Start with the concrete outcome. Example: "Agents can now leave notes. An issue outside the Task or an idea goes to the Specification's Notes page instead of getting lost in the chat."
- Announcements use the same product terms as the UI and the docs. Only the sentence around a term may be shorter.

## Applications `recommendation`

Reference examples in examples/ show the identity applied to real material. They are examples, not templates: keep the logo, palette, type and rules, and compose each piece for its content.

- Communication material uses the brand identity and does not imitate app chrome, sidebars or dashboards. Show the product with real screenshots.
- Every claim must be true. Draw workflow and architecture diagrams from the repository, not from memory; product-context.md holds the facts.
- Every slide or card must make a point. Do not make a piece only to show a colour, a type size or a plane.

- **Presentations.** Use a different kind of slide for each job: a cover, a statement slide for one short message, content slides with real material (a screenshot, a list, a comparison) and diagram slides. Slides do not need to share one layout or have numbers.
- **Feature announcements.** Announce one specific feature. Depending on the topic, use a real screenshot or a crop of it, a diagram of what changed, or a type-only layout with the brand's planes and colours. Do not fill space with unrelated workflow steps or icons.
- **Diagrams.** Diagrams belong to the functional register: legibility, a clear hierarchy and a legend come first. A presentation diagram may simplify the documentation diagram but must not change what it says.

Reference examples (attach them to AI image prompts as style references):

- [presentation-1-cover.png](examples/presentation-1-cover.png): Presentation: cover slide
- [presentation-2-question.png](examples/presentation-2-question.png): Presentation: statement slide
- [presentation-3-workflow-file.png](examples/presentation-3-workflow-file.png): Presentation: content slide with a workflow definition
- [presentation-4-diagram.png](examples/presentation-4-diagram.png): Presentation: diagram slide with two workflow definitions
- [presentation-5-attention.png](examples/presentation-5-attention.png): Presentation: slide with a product screenshot
- [presentation-6-team.png](examples/presentation-6-team.png): Presentation: summary slide
- [announcement-overview-social.png](examples/announcement-overview-social.png): Feature announcement: social card with a screenshot crop
- [announcement-run-with-agent-square.png](examples/announcement-run-with-agent-square.png): Feature announcement: square post
- [diagram-workflow-definitions-light.png](examples/diagram-workflow-definitions-light.png): Two workflow definitions run by the same engine
- [diagram-process-light.png](examples/diagram-process-light.png): Example: the standard Specification and Task workflows
- [diagram-architecture-light.png](examples/diagram-architecture-light.png): How the parts of Nevo SpecFlow fit together
- [diagram-workflow-definitions-dark.png](examples/diagram-workflow-definitions-dark.png): Two workflow definitions run by the same engine
- [diagram-process-dark.png](examples/diagram-process-dark.png): Example: the standard Specification and Task workflows
- [diagram-architecture-dark.png](examples/diagram-architecture-dark.png): How the parts of Nevo SpecFlow fit together

Brand book: [nevo-specflow-brand-book.html](book/nevo-specflow-brand-book.html) (open in a browser; fonts and images are inside the file) and [nevo-specflow-brand-book.pdf](book/nevo-specflow-brand-book.pdf), one 1440 × 900 page per sheet.

Icons `recommendation`: Favicon and app icon proposals; not wired into the product. Files: `icons/favicon.svg`, `icons/favicon-16.png`, `icons/favicon-32.png`, `icons/apple-touch-icon-180.png`, `icons/app-icon-512.png`, `icons/app-icon-1024.png`, `icons/app-icon-light-512.png`, `icons/app-icon-light-1024.png`.

## Owner decisions on the logo

- **Wordmark typeface** `approved: owner decision` (2026-12-11): W1 (Nunito 900) for "nevo" and Inter 500 for "SpecFlow". Final.
- **Stacked lockup proportion** `approved: owner decision` (2026-12-11): Keep the existing stacked proportion: the word row stays 0.48 × the mark height.
- **Mark size in the horizontal lockup** `approved: owner decision` (2026-12-11): Keep the existing horizontal proportion: the mark stays at the product's size next to the wordmark (no smaller mark).
