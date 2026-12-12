---
name: nevo-specflow-brand
description: >-
  Nevo SpecFlow brand system: logo, colour, typography, visual language, product screenshots,
  product facts, voice and AI-image prompts. Use when creating or reviewing anything that carries
  the Nevo SpecFlow or Nevo brand — slides, diagrams, social cards, release notes, README
  graphics, favicons, documentation visuals — or when the user says "on-brand", "Nevo SpecFlow
  brand", "brand colours", "brand fonts", "brand tokens", "logo", "lockup", "wordmark", "brand
  voice", "tone of voice", "make an image for SpecFlow" or "style this like Nevo SpecFlow".
---

<!-- Generated from brand.json by tools/brand/build.mjs — do not edit. -->

# Nevo SpecFlow brand

This folder is self-contained: it works without the Nevo SpecFlow repository. Every value and rule lives in `brand.json`; everything else here is generated from it, from the product sources and from real screen captures.

## Read first

1. `BRAND.md`: the brand reference in one file (identity, colour with verified contrast, logo files and usage, typography with sizes per format, visual language, diagrams, screenshots, voice and terminology).
2. `product-context.md` (or `product-context.json`): what the product does, what its Engine does for every workflow, the standard (example) workflows with who acts at each step, and its vocabulary. Keep every product claim within it.
3. `book/nevo-specflow-brand-book.html`: the brand book; open it in a browser to see the rules applied.
4. `brand.json`: the source of truth, when you need a value programmatically or the source of a fact.

**Workflows are configurable.** Each repository defines its own workflow steps, who may execute them, transitions, returns and escalations. The standard Specification and Task workflows are the starting points Nevo SpecFlow installs: describe them as examples ("in the standard Specification workflow, …"), never as how Nevo SpecFlow works. product-context.md separates what the Engine does for every workflow from what a definition chooses.

## Rules and recommendations

Approved rules (observed facts and owner decisions) are binding. Design recommendations are starting points that leave room for design judgement. The brand book shows both without labels; this file and BRAND.md say which is which.

- `approved: observed` Observed in the product: documented from the Nevo SpecFlow repository (code, docs, README) as it is today, with its source. An approved rule.
- `approved: owner decision` Owner decision: decided by the owner on the date shown. An approved rule.
- `recommendation` Design recommendation: guidance for communication material. Follow it by default; deviate when the format or the content gives a reason. Not an owner decision and not wired into the product.

Say which kind you applied when it matters, and never present a recommendation as an approved rule. The examples in `examples/` show the identity applied; they are not templates to copy. Compose each piece for its own content.

## Visual language in short

Nevo SpecFlow material gets its character from composition, colour and type: large calm surfaces, a slanted edge that divides them, strong contrast in type size, and the full brand palette. None of these is a required element; use them where they help the content.

- **Slanted edge.** Where a layout uses a slanted edge, tilt it about 20° from vertical. 15–30° is acceptable; avoid 45° and steep, aggressive angles. The slanted edge organises space. It divides a page into surfaces, separates a dark area from a light one, or frames an image or a screenshot. It is not decoration added to a finished layout, and no format requires it. `approved: owner decision`
- **Placement.** Planes may sit on the left or the right, hang from the top or rise from the foot. Vary the placement between pages and slides; do not repeat one layout everywhere. `recommendation`
- **Grounds.** Full grounds of Nevo Blue, Deep Blue, Ink and Night are part of the identity. Use them for covers, chapter openers, statement slides and marketing. Paper, Snow and Mist carry most content pages. The brand gradient (Nevo Blue → Azure → Cyan) may fill a large plane as part of the composition. Do not use it as a glow, a text fill or a wash behind text. There are no target colour proportions. Judge the balance on the page: light pages should not look sterile, dark pages should not feel heavy. `approved: owner decision`
- **Margins.** The base margin is 64 px at 1920 px wide; scale it with the canvas width. Larger margins are fine when the composition, format or character calls for them. `approved: owner decision`
- **Registers.** One identity, three registers. They share the logo, palette and type; they differ in how much freedom the composition takes. `approved: owner decision`
  - **Functional** (Diagrams, architecture, technical documentation): Correctness, legibility and precision first. No slanted planes forced into a diagram. A colour may repeat when it has one consistent meaning, named in a legend.
  - **Editorial** (The brand book, presentations, articles, training material): Typography, asymmetry, rhythm and contrast in scale; the page divided into clear areas. Planes and full grounds on openers and selected pages.
  - **Expressive** (Covers, marketing, announcements, brand material): More freedom with colour, gradients, large planes and type. Still one message per piece, and claims must be true.
  - Do not carry diagram constraints into marketing, or marketing freedom into diagrams.

Avoid `approved: owner decision`:

- Deforming, stretching or taking apart the N, or rebuilding the logo as decoration.
- Wide white stripes or random separators as a motif; repeated parallel stripes; heavy ribbons.
- State rails, progress bars or workflow steps used as ornament. Show a workflow only when it is the information the reader needs.
- A large Lucide icon as the main illustration.
- Card, panel or dashboard aesthetics in communication material.
- Geometric shapes that have no role in the composition.
- Neon, glow and effects that look like generic AI graphics.

## Outside the repository

When this folder is shared on its own (a zip, a chat attachment, a shared drive), treat it as a read-only reference: nothing needs installing and no `pnpm` command is needed.

1. Read `BRAND.md` and `product-context.md`.
2. Take files from `logos/`, `icons/`, `fonts/`, `tokens/` and `screenshots/` as they are.
3. For ChatGPT, Gemini or another image model, open `ai-image-guide.md`, copy one prompt and attach exactly the files it lists.
4. Paths such as `packages/...` or `docs/...` in a fact's sources are files in the Nevo SpecFlow repository; they are only needed to verify the fact.
5. Do not edit the files. A change goes to the repository owner, who updates `brand.json` and rebuilds the package.

## Which file for which job

| Job | Use |
| --- | --- |
| Logo in a document, slide or page | `logos/*.svg` (outlined, no font needed) or `logos/png/*@{1,2,4}x.png`; pick the variant for the ground as `BRAND.md` says |
| Colours and type in CSS or code | `tokens/brand.css` or `tokens/brand.json` |
| Fonts | `fonts/` (Inter woff2 and its licence, `OFL.txt`) |
| A real product screen | `screenshots/` (capture date, app version and commit in `screenshots/provenance.json`) |
| Facts about the product and its workflows | `product-context.md` or `product-context.json` |
| Favicon or app icon | `icons/` |
| Reference artwork (slides, diagrams, announcements) | `examples/*.png`; `BRAND.md` § Applications lists them |
| An image made with Gemini, ChatGPT or another image model | `ai-image-guide.md` |
| The brand book | `book/nevo-specflow-brand-book.html` (self-contained) or `book/nevo-specflow-brand-book.pdf`, one 1440 × 900 page per sheet |

## In the repository: rules for agents

- Do not edit generated files (`BRAND.md`, `SKILL.md`, `ai-image-guide.md`, `product-context.*`, `tokens/`, `logos/`, `icons/`, `examples/`, `book/`). Change `brand.json` (or the product source) and run `pnpm brand:build`, then `pnpm brand:check`.
- Screenshots are captured, not drawn: `tools/brand/capture-screenshots.mjs` against `nevo-specflow start --demo`.
- Product UI colours belong to `@nevo/ui` themes, not to this package. Do not change product UI or its tokens to match the brand unless the owner asks.
- Never redraw or retype the logo; use the files in `logos/`.
- When a request conflicts with an approved rule, say which rule and offer the closest on-brand option. A recommendation may be set aside when the content gives a reason.
