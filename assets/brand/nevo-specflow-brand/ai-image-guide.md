<!-- Generated from brand.json by tools/brand/build.mjs — do not edit. -->

# Making images for Nevo SpecFlow with an AI image model

For: People who make images for Nevo SpecFlow with Gemini, ChatGPT or a similar image model, without the repository. Status: `proposal`.

## Files to attach

Attach the logo PNG named in the prompt. Image models redraw lettering badly: ask the model to keep the attached logo unchanged, or to leave its area empty so you can place the logo afterwards.

Attach the reference example too: it shows the composition, spacing and colour balance. Ask the model to follow its style, not to copy its text.

Each prompt below names its own files; attach only those.

## Colours (use only these)

- Brand: Nevo Blue #2b6bff, Azure #00aff1, Cyan #21d7e8, Deep Blue #2548ac, Steel Teal #277aa5, Teal #39a8b3, Ink #071827, Night #011322, Snow #f7fafc.
- Light images: Paper #ffffff, Mist #f0f1f3, Ink text #071827, Slate text #555a63, Line #d7dadc, Line strong #838c93.
- Dark images: Night #011322, Ink #071827, Night Surface #0e2434, Snow text #f7fafc, Fog text #b3b5bb, Line (dark) #283845, Line strong (dark) #636f79, Highlight text (dark) #00aff1.
- Information (main path, active element, one relation type): Nevo Blue (#2b6bff); it may repeat, and a legend names what it means.
- Decorative accent: the ribbon gradient or one hero shape, once per image, never on text: Cyan #21d7e8 → Azure #00aff1 → Nevo Blue #2b6bff.
- Text contrast: Ink #071827 on Paper #ffffff 17.96:1; Snow #f7fafc on Night #011322 17.93:1.

## Composition

- Flat, geometric and calm: rounded upright bands, one diagonal ribbon, nodes and thin paths.
- Generous whitespace, content left-aligned, 64 px outer margin at 1920 px wide.
- Nevo Blue marks one meaning (for example the main path) and may repeat for it; the ribbon gradient appears at most once, as decoration.
- Text in Inter (or a plain neo-grotesque sans-serif), sentence case, no exclamation marks.
- Light images on Paper or Mist; dark images on Night or Ink.

## Do

- Use only the listed colours.
- Keep shapes flat, with rounded corners and no shadows.
- Let shapes stand for things: bands for stable things (repository, Specification, gate), ribbons for hand-offs.
- Keep product claims to what the brief says.

## Don't

- Redraw, recolour, stretch or outline the logo, or type the name in another font.
- Fake app screens, sidebars, dashboards or glass panels.
- People, mascots, robots, "AI brains", 3D renders, stock photos.
- Neon, glow, purple gradients, lens flares, drop shadows.
- Hype words: revolutionary, magic, effortless, supercharge, 10x.

## Prompts

Copy a block, attach the files it names, and edit only the words in quotes.

### Slide cover

Attach: `horizontal-colour-on-dark@2x.png` (`logos/png/horizontal-colour-on-dark@2x.png`), `presentation-cover-dark.png` (`examples/presentation-cover-dark.png`)

```text
Create a 16:9 presentation cover (1920 × 1080 px) for the software product Nevo SpecFlow. Ground: solid Night (#011322). Top-left, 64 px from the edges: place the attached logo horizontal-colour-on-dark@2x.png exactly as given, about 64 px tall; do not redraw or retype it. Headline, left-aligned below the middle, in a bold clean sans-serif (Inter) in Snow (#f7fafc): "Spec-driven development with workflows you define." On the right, one abstract shape: two rounded upright bands joined by a single diagonal ribbon that runs from Cyan (#21d7e8) through Azure (#00aff1) to Nevo Blue (#2b6bff), flat, no shadow. Nothing else: no icons, no people, no screens, no glow.
```

### Process diagram

Attach: `mark-colour@2x.png` (`logos/png/mark-colour@2x.png`), `process-diagram-light.png` (`examples/process-diagram-light.png`)

```text
Create a simple, abstract process graphic (1920 × 1080 px) on a Paper (#ffffff) ground: four or five rounded rectangles in a row, left to right, with a 1.5 px Line strong (#838c93) outline, connected by thin arrows. Leave the rectangles without text (image models misspell labels; add the words afterwards, or build the real diagram from the rules in BRAND.md, using the attached process-diagram-light.png as the reference). Mark the main path with arrows in Nevo Blue (#2b6bff); return paths dashed in Line strong (#838c93). Put the attached mark-colour@2x.png small in the top-right corner, unchanged. No shadows, no 3D, no people, no extra colours.
```

### Feature announcement

Attach: `horizontal-colour-on-light-accessible@2x.png` (`logos/png/horizontal-colour-on-light-accessible@2x.png`), `feature-announcement-social-light.png` (`examples/feature-announcement-social-light.png`)

```text
Create a social card (1200 × 675 px) announcing a Nevo SpecFlow feature. Ground: Paper (#ffffff). Top-left, 40 px from the edges: the attached logo horizontal-colour-on-light-accessible@2x.png, unchanged, about 40 px tall. The text block sits on the bottom-left margin, left-aligned and about two thirds of the width, with the space between it and the logo left empty: a small uppercase eyebrow in Nevo Blue (#2b6bff), the headline in a bold clean sans-serif (Inter), Ink (#071827): "Agents can leave notes", one supporting line below in Slate text (#555a63): "An agent records an issue outside its Task, or an idea, as a note instead of stopping its work.", then a thin rule and one short claim. On the right, an abstract composition like the attached example: two rounded upright bands (Deep Blue (#2548ac), then Teal (#39a8b3) running off the bottom edge) joined by one diagonal ribbon from Nevo Blue (#2b6bff) to Cyan (#21d7e8). Flat, calm, generous whitespace. No app screenshots, no lists or interface elements, no robots, no exclamation marks.
```

### Abstract illustration

Attach: `mark-colour@4x.png` (`logos/png/mark-colour@4x.png`), `illustrations-dark.png` (`examples/illustrations-dark.png`)

```text
Create an abstract illustration (1600 × 1200 px) in the visual language of the attached mark mark-colour@4x.png: rounded upright bands, a diagonal ribbon connecting them and a darker fold where the ribbon passes. Do not copy the mark or make an N; compose new shapes from those parts. Ground: Night (#011322). Bands in Deep Blue (#2548ac), Steel Teal (#277aa5) and Teal (#39a8b3); one ribbon in the gradient Cyan (#21d7e8) → Azure (#00aff1) → Nevo Blue (#2b6bff). Flat shapes, rounded corners, no text, no glow, no 3D, no people or robots.
```
