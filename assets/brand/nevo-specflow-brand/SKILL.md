---
name: nevo-specflow-brand
description: >-
  Nevo SpecFlow brand system: logo, colours, typography, voice, diagrams and AI-image prompts.
  Use when creating or reviewing anything that carries the Nevo SpecFlow or Nevo brand — slides,
  diagrams, social cards, release notes, README graphics, favicons, documentation visuals — or
  when the user says "on-brand", "Nevo SpecFlow brand", "brand colours", "brand fonts", "brand
  tokens", "logo", "lockup", "wordmark", "brand voice", "tone of voice", "make an image for
  SpecFlow" or "style this like Nevo SpecFlow".
---

# Nevo SpecFlow brand

This skill holds no brand definitions itself. Every value, rule and status lives in `brand.json`;
everything else in this folder is generated from it.

## Read first

1. `BRAND.md` — the brand reference in one file: identity, colour layers with verified contrast,
   logo files and usage, typography, iconography, visual language, diagrams, voice, pending
   decisions. Read it before producing anything branded.
2. `brand.json` — the source of truth, when you need a value programmatically or the exact source
   of a fact.

Every fact carries a status: `existing` (documented from the repository, with its source),
`proposal` (new guidance), `owner decision` (decided by the owner, with its date) or
`decision pending` (waits for the owner; a provisional choice is used). Say which kind of rule you
applied; never present a proposal as an existing rule.

## Outside the repository

When this folder is shared on its own (a zip, a chat attachment, a shared drive), treat it as a
read-only reference: nothing needs installing and no `pnpm` command is needed or available.

1. Read `BRAND.md` first, then open `book/nevo-specflow-brand-book.html` in a browser (it works
   offline) to see every rule next to its artwork.
2. Take files from `logos/`, `icons/`, `fonts/` and `tokens/` as they are.
3. For ChatGPT, Gemini or another image model, open `ai-image-guide.md`, copy one prompt block and
   attach exactly the files listed under that prompt (a logo PNG and one reference PNG from
   `examples/`).
4. Paths such as `packages/...` or `docs/...` in a fact's sources are source in the Nevo SpecFlow
   repository; they are not part of this folder and are only needed to verify the fact.
5. Do not edit the files. A change goes to the repository owner, who updates `brand.json` and
   regenerates the package.

## Which file for which job

| Job                                                    | Use                                                                                                                        |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Logo in a document, slide or page                      | `logos/*.svg` (outlined, no font needed) or `logos/png/*@{1,2,4}x.png`; pick the variant for the ground as `BRAND.md` says |
| Colours and type in CSS or code                        | `tokens/brand.css` or `tokens/brand.json`                                                                                  |
| Fonts                                                  | `fonts/` (Inter woff2 and its licence, `OFL.txt`)                                                                          |
| Favicon or app icon proposal                           | `icons/`                                                                                                                   |
| Reference artwork (slides, diagrams, announcements)    | `examples/*.png`, light and dark; `BRAND.md` § Applications lists them                                                     |
| Image made with Gemini, ChatGPT or another image model | `ai-image-guide.md`: copy a prompt block and attach the files it names                                                     |
| Full brand book                                        | `book/nevo-specflow-brand-book.html` (self-contained) or `.pdf`, one 1440 × 900 spread per page                            |

## In the repository: rules for agents

- Do not edit generated files (`BRAND.md`, `ai-image-guide.md`, `tokens/`, `logos/`, `icons/`,
  `examples/`, `book/`). Change `brand.json` (or a file in `source/`) and run `pnpm brand:build`,
  then `pnpm brand:check`.
- Product UI colours belong to `@nevo/ui` themes, not to this package. Do not change product UI or
  its tokens to match the brand unless the owner asks.
- Never redraw or retype the logo; use the files in `logos/`.
- When a request conflicts with the brand rules, say which rule and offer the closest on-brand
  option.
