<!-- Generated from brand.json by tools/brand/build.mjs — do not edit. -->

# Making images for Nevo SpecFlow with an AI image model

For: People who make images for Nevo SpecFlow with Gemini, ChatGPT or a similar image model, without the repository. Everything here is a `recommendation` unless marked as approved.

## Files to attach

Attach the logo PNG named in the prompt. Image models redraw lettering badly: ask the model to keep the attached logo unchanged, or to leave its area empty so you can place the logo afterwards.

Attach the reference example too: it shows composition, spacing and colour. Ask the model to follow its style, not to copy its text.

Each prompt below names its own files; attach only those.

For claims about the product, use `product-context.md`; for real screens, use `screenshots/`.

**Workflows are configurable.** Each repository defines its own workflow steps, who may execute them, transitions, returns and escalations. The standard Specification and Task workflows are the starting points Nevo SpecFlow installs: describe them as examples ("in the standard Specification workflow, …"), never as how Nevo SpecFlow works. product-context.md separates what the Engine does for every workflow from what a definition chooses.

## Colours (use only these)

- Brand: Nevo Blue #2b6bff, Azure #00aff1, Cyan #21d7e8, Deep Blue #2548ac, Steel Teal #277aa5, Teal #39a8b3, Ink #071827, Night #011322, Snow #f7fafc.
- Light images: Paper #ffffff, Mist #f0f1f3, Ink text #071827, Slate text #555a63, Line #d7dadc, Line strong #838c93.
- Dark images: Night #011322, Ink #071827, Night Surface #0e2434, Snow text #f7fafc, Fog text #b3b5bb, Line (dark) #283845, Line strong (dark) #636f79, Highlight text (dark) #00aff1.
- Information (the main path, an active element, one type of relation): Nevo Blue (#2b6bff); it may repeat, and a legend names what it means.
- Decorative planes: the brand gradient or one plane in a brand colour, once per image, never behind text: Cyan #21d7e8 → Azure #00aff1 → Nevo Blue #2b6bff.
- Text contrast: Ink #071827 on Paper #ffffff 17.96:1; Snow #f7fafc on Night #011322 17.93:1.

## Visual language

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

## Composition

- Calm, flat and precise. Large surfaces of colour, divided where useful by a straight edge tilted about 20° from vertical (never 45°).
- Use full grounds when they suit the piece: Night, Ink, Deep Blue or Nevo Blue for covers and statements; Paper, Snow or Mist for content.
- The brand gradient (Nevo Blue → Azure → Cyan) may fill one large plane. No glow, no text on the gradient.
- Text in Inter (or a plain neo-grotesque sans-serif), left-aligned, sentence case, no exclamation marks. Margins of 64 px at 1920 px wide, or more.
- One message per image. Leave space empty rather than filling it.

## Do

- Use only the listed colours.
- Keep shapes flat, without shadows or 3D.
- Use a real screenshot from the screenshots/ folder when the image is about the product; crop it so it stays true.
- Keep product claims to what product-context.md says.

## Don't

- Redraw, recolour, stretch or outline the logo, or type the name in another font. Do not build shapes out of the N.
- Fake app screens, sidebars, dashboards, cards or glass panels.
- Stripes, ribbons, progress bars or workflow steps as decoration.
- People, mascots, robots, "AI brains", 3D renders, stock photos.
- Neon, glow, purple gradients, lens flares, drop shadows.
- Hype words: revolutionary, magic, effortless, supercharge, 10x.

## Prompts

Copy a block, attach the files it names, and edit only the words in quotes.

### Presentation cover slide

Attach: `horizontal-colour-on-dark@2x.png` (`logos/png/horizontal-colour-on-dark@2x.png`), `presentation-1-cover.png` (`examples/presentation-1-cover.png`)

```text
Create a 16:9 presentation cover slide, 1920 × 1080 px. Full Night ground (#011322). On the right, one large flat plane in the brand gradient (#2b6bff → #00aff1 → #21d7e8), with its left edge straight and tilted about 20° from vertical. No glow, no texture. On the left, inside a 64 px margin, a two-line title in white Inter, sentence case, left-aligned: "[your title]". Below it, one short line in #b3b5bb. Place the attached logo unchanged in the bottom-left corner, or leave that area empty. Follow the style of the attached reference slide; do not copy its text. No other shapes.
```

### Feature announcement with a product screenshot

Attach: `horizontal-colour-on-light@2x.png` (`logos/png/horizontal-colour-on-light@2x.png`), `overview-light.png` (`screenshots/overview-light.png`), `announcement-overview-social.png` (`examples/announcement-overview-social.png`)

```text
Create a 1200 × 630 px social image announcing one Nevo SpecFlow feature. Paper ground (#ffffff). On the left, inside a 64 px margin: a short headline in #071827 Inter, sentence case, and one supporting sentence in #555a63. On the right, place the attached product screenshot unchanged, cropped to the part the headline is about, on a flat Nevo Blue (#2b6bff) plane whose left edge is tilted about 20° from vertical. Do not redraw, invent or extend any part of the screenshot. Put the attached logo unchanged in a corner, or leave space for it. Keep the claim to what product-context.md says. Follow the style of the attached reference, not its text.
```

### Workflow diagram for a document or slide

Attach: `diagram-process-light.png` (`examples/diagram-process-light.png`), `diagram-workflow-definitions-light.png` (`examples/diagram-workflow-definitions-light.png`)

```text
Redraw a workflow diagram in the style of the attached references, for the workflow I describe below. Workflows are configured per repository, so draw only the steps, transitions and returns I list, and name the workflow in the title (for example "The standard Task workflow"). Paper ground (#ffffff), steps as flat rectangles with #d7dadc outlines and #071827 Inter labels. Draw the main path in Nevo Blue (#2b6bff); returns and other relations in #838c93 with a legend that names them. No icons, shadows, gradients or decoration. Workflow: [paste the steps and transitions from the definition].
```

### Abstract plane composition (background or header)

Attach: `presentation-4-diagram.png` (`examples/presentation-4-diagram.png`)

```text
Create an abstract background, [width × height] px, for a Nevo SpecFlow header. Two or three large flat planes of colour only: a Night (#011322) or Paper (#ffffff) ground and one plane in Deep Blue (#2548ac) or in the brand gradient (#2b6bff → #00aff1 → #21d7e8). Divide them with straight edges tilted about 20° from vertical, all parallel. Leave at least half of the image calm and empty for text. No text, logo, icons, people, textures, glow or 3D. Use the attached image only for colour and the angle of the edges.
```
