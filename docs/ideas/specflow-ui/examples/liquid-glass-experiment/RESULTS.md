# Liquid Glass experiment — first-pass results

Non-normative evidence for [the experiment](../../liquid-glass-experiment.md). Branch
`experiment/liquid-glass`. **Do not merge.** Baseline: `main` @ `c2b00242a`.

Screenshots are on the never-merged branch
[`ux-screenshots/liquid-glass-experiment`](https://github.com/dczerwinskipl/nevo-specflow/tree/ux-screenshots/liquid-glass-experiment/liquid-glass)
(`matrix/<scenario>__base|dark|light.png`, contact sheets `sheet-*.png`, scroll filmstrips
`filmstrip-*.png`).

## How to run the preview

```bash
pnpm install && pnpm turbo run build --filter=@nevo/specflow...
# in a scratch git repo with .nevo/config.yaml (auth none) + .nevo/local/config.yaml (localUserId)
node <repo>/packages/specflow/dist/bin.js start --demo
```

Open `http://127.0.0.1:4318/?appearance=liquid-glass&theme=dark` (or `theme=light`). Add
`&optics=off` for the optical A/B, `?appearance=default` returns to the shipped appearance. The
choice is kept per tab (sessionStorage). Without the parameter nothing changes.

## What was built

| File                                                                                      | Change                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nevo-ui/src/design-system/experimental/liquid-glass.css`                                 | Scoped (`html[data-nevo-appearance=liquid-glass]`) Neutral Ambient light/dark values for existing roles, candidate material values, material recipes, fallbacks                                               |
| `nevo-ui/src/design-system/experimental/liquidGlassExperiment.ts`                         | URL/sessionStorage entry point; optical renderer adapted from CRM `optics.js` (MutationObserver mount on shared hosts, ResizeObserver regeneration, cleanup on removal, Chromium + reduced-transparency gate) |
| `floatingRecipes.ts`, `Toast.tsx`, `FloatingWindows.tsx`, `Dialog.tsx`, `AlertDialog.tsx` | Inert marker class only (`nevo-x-material-floating`, `nevo-x-material-dialog`, `nevo-x-scrim`)                                                                                                                |
| `design-system.css`, `index.ts`, `specflow-ui/src/main.tsx`                               | Import, export, one install call                                                                                                                                                                              |

10 files, +622/−7. No component structure, DOM order, layout, breakpoint or behaviour change.

## Verification

- **Geometry:** bounding boxes of shell regions, headings, buttons, links, rows and inputs are
  identical between baseline, glass dark and glass light (desktop 1440 overview: 46 elements;
  mobile 390 scrolled: 30 elements; 0 differences).
- **Optics actually active:** computed `backdrop-filter` on the mobile floating controls is
  `saturate(0.52) url(#nevo-x-lens-N)` with 2 lenses mounted; with `&optics=off` it is
  `blur(10px) saturate(0.52)` and 0 lenses. Desktop has 0 clear hosts (nothing floats over
  content there). Only Chromium is supported; Safari/Firefox use the CSS blur path (not tested).
- **Reduced transparency (CDP emulation):** floating controls become solid `surface-raised`,
  `backdrop-filter: none`, no lenses mount.
- **Brand independence:** injecting a magenta runtime brand leaves canvas/ambient neutral.
- **Scroll performance (headless Chromium, 390×844 @3x, 4× CPU throttle, 180 frames ×3 runs):**
  p50 16.7 ms / p95 ≤16.8 ms, 0 frames >33 ms for baseline, optics off and optics on. Not real
  phone hardware; mobile keyboard behaviour not tested (simulated viewport only).
- **Contrast (light):** primary 14.5, secondary 5.5, muted 4.7, link 6.3, attention 5.2, success
  5.5, danger 5.4, focus ring 4.4 against the workspace. **Miss:** muted on `surface-subtle`
  (e.g. NOW card meta) 3.95:1.
- **Tests:** nevo-ui + specflow-ui typecheck, eslint on changed files, targeted vitest
  (overlays, floating recipes, toast, floating windows: 54/54). Full suites not run locally.
- **Session/composer:** demo mode has no session provider, so Managed Session was checked in
  Storybook with the CSS scope applied (optics not mounted there).

## Evidence matrix

| Screen / component                                                     | Existing tokens enough?                      | Shared recipe change                                | Hardcoded dependency / blocker                                                                                                 | Fallback                | Result                                                             |
| ---------------------------------------------------------------------- | -------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------- | ------------------------------------------------------------------ |
| Canvas / ambient                                                       | Yes (`background-image-app-base`)            | —                                                   | Runtime brand writes ambient as **inline** custom properties on `AppBackground`; override needs `!important` on `.bg-app-base` | —                       | Neutral in both themes, independent of brand                       |
| Specs list, overview, tasks, task detail, documents, docs (data-heavy) | Yes, both themes                             | —                                                   | —                                                                                                                              | —                       | Coherent light and dark; no glass by design (stable surfaces)      |
| Workspace surface                                                      | Yes (`workspace-material`, `workspace-edge`) | —                                                   | `.workspace-surface-material::before` rim uses white literals (acceptable in light)                                            | —                       | OK                                                                 |
| Mobile stacked sheet                                                   | Partly                                       | —                                                   | `.mobile-workspace-surface` shadow literals are dark-only → re-declared in scope                                               | —                       | OK                                                                 |
| Mobile floating ☰ / ⋯, jump-to-latest pill                            | Candidate material values needed             | CSS on existing shared classes                      | `::after` is the Nevo hit area → rim moved to `::before`; floating-nav border literal                                          | Solid raised            | Real sampling visible; refraction subtle at 44 px                  |
| Menus, popovers, select, toast, floating windows                       | Candidate frosted values                     | Marker class in 3 shared recipes                    | —                                                                                                                              | Solid raised            | Light: reads as frosted. Dark: nearly indistinguishable from solid |
| Dialog / AlertDialog                                                   | Candidate dense values; existing `overlay`   | Marker class for panel + scrim (2 files)            | —                                                                                                                              | Solid / unblurred scrim | Scrim blur separate from panel; focus and blocking unchanged       |
| Drawer (mobile navigation)                                             | Candidate inspector values                   | None (existing `.drawer-panel` / `.drawer-overlay`) | —                                                                                                                              | Solid                   | OK                                                                 |
| Non-modal secondary pane (Activity history, session Context)           | Yes                                          | —                                                   | Docked pane, not a Drawer                                                                                                      | —                       | Unchanged, no dimming or blocking                                  |
| Active navigation                                                      | Side navigation already whole-item           | —                                                   | Tree link current-location bar has no stable hook → broad `[aria-current]::before` selector                                    | —                       | Bar hidden                                                         |
| Composer / session                                                     | Yes                                          | —                                                   | Brand-derived `surface-primary` / `focus-ring` assume a dark canvas → `!important` light overrides                             | —                       | Composer kept solid (input surface); user bubble OK in light       |
| Typography, radius, motion                                             | CRM values **not applied**                   | —                                                   | CRM title-lg 30 px, body-md 13 px / 1.55 change text metrics and row heights = geometry change                                 | —                       | Kept Nevo contracts                                                |

**Side observation (pre-existing, not caused by the experiment):** `--color-action-primary` is
declared on `:root` as `var(--color-brand-primary)`, so a runtime brand on `AppBackground` does
not reach action fills (progress bars stayed blue under the magenta brand). Today SpecFlow always
passes the default brand, so nothing is visibly wrong.

## Candidate extensions (not promoted)

Material colours `clear / frosted / dense / inspector` with edge and highlight values, backdrop
filters for clear / frosted / inspector / overlay, `shadow-material-clear`, refraction parameters.
All live under `--nevo-x-*` in the experiment file only. AI content/surface roles were not needed.

## Independent review

A separate reviewer agent (fresh context, code + screenshots + one live probe) reached the same
verdict independently. Findings worth keeping:

1. **Medium:** light-theme `--color-focus-ring` / `--color-surface-primary` overrides sit on
   `.bg-app-base`, so portaled menus, popovers and dialogs (rendered under `<body>`) keep the dark
   build-time focus ring `#739dff` ≈ 2.5:1 on a light menu. Same root cause exists in the shipped
   product: a runtime brand set inline on `AppBackground` never reaches portaled overlays.
2. **Medium:** desktop never gets a clear/optical host, so sampling and refraction are not
   demonstrated at desktop widths. Getting them there would need floating hosts, which the
   guardrails forbid.
3. **Low:** the `[aria-current]::before` selector is global; the unlayered material `background` /
   `position: relative` override consumer classes; `backdrop-filter` on drawer/floating window
   creates a containing block for fixed descendants; reduced-transparency fallback keeps rims;
   renderer only reacts to DOM insert/remove, not class changes; the entry point is in the public
   index rather than development-only.

Visual verdict (reviewer): dark ≈ baseline with a grayer canvas; light reads as flat white/gray
SaaS, the NOW card becomes the heaviest block, gray `surface-subtle` inputs look disabled; optics
on vs off nearly indistinguishable.

## Recommendation: DISCARD

- **Appearance not compelling.** In real Nevo use Glass appears only in overlays and on two 44 px
  mobile controls. Dark is near-baseline, light is a neutral theme rather than glass, and the lens
  is barely perceptible. The CRM look depends on floating desktop chrome Nevo does not have.
- **No bounded fix closes it.** More glass would need structural changes (floating headers) or
  heavier frosting, both excluded by the experiment. So not REVISE.
- **The DS part passed.** A complete light theme and a material layer were possible with tokens,
  one scoped stylesheet and five inert marker classes, with identical geometry. Gaps found, which
  can be proposed separately on their own merits:
  1. runtime brand and theme values do not reach portaled overlays (focus ring, surface-primary);
  2. ambient lighting is coupled to brand primary via inline styles (needs `!important` to theme);
  3. `action-primary` resolves on `:root`, so a runtime brand never reaches action fills;
  4. dark-only literals in `AppWorkspace.css` and the workspace rim;
  5. `::after` is reserved for hit areas, so decorative layers need a documented slot;
  6. tree current-location bar has no stable hook.

Keep production defaults as they are, close without merging, keep this report and the screenshot
branch as evidence.

## Owner feedback (2026-12-01)

The owner disagreed with DISCARD: the candidate looks more interesting than the current
appearance, especially for how small the change is. The only remark was that the overlay blur
was too strong. Applied in the same experiment branch:

- modal/drawer scrim blur 8 px → 3 px (`--nevo-x-backdrop-overlay`);
- light `focus-ring` / `surface-primary` now also set at `<html>` level, so portaled menus and
  dialogs get them (menu focus ring `#739dff` → `#2b6bff`; review finding 1).

Status: **REVISE**, decision with the owner. Still not for merge; any adoption would be a separate,
reviewed change that promotes only approved tokens/recipes.

## Iteration 2: control depth (2026-12-01)

Owner direction: controls on the glass workspace share the material language. Actions are
raised and form fields are recessed. A follow-up review asked for subtler depth and DS-clean hooks.

- Depth tokens (candidate): `depth-raised`, `depth-raised-accent`, `depth-pressed`,
  `depth-recessed`, `control-edge`, `field-fill`. They are inset light plus a soft contact
  shadow, about 40% weaker than the first attempt. Geometry and pseudo-element slots are untouched.
- Stable hook: `data-action-variant` added to `Button` and `IconButton`. It is inert in the
  default appearance and replaces the colour-utility selectors.
- Interactive and structural surfaces are separated: `surface-control` is unchanged, so group
  headers and tracks stay flat. Only text fields, input groups and select triggers get the
  recessed fill. Disabled stays flat on `surface-subtle`.
- States: hover strengthens the edge, pressed swaps raised for a shallow inset, focus keeps the
  existing ring.
- Floating ☰/⋯ clear fill made denser (dark 0.27 → 0.55, light 0.44 → 0.74). Worst-case icon
  contrast over scrolling content went from 2.1 / 2.4:1 to **3.2 / 3.5:1**, which meets 3:1.
  The lens has no effect on it.

DS findings added: buttons had no variant hook; `surface-control` mixes interactive and
structural roles; there are no shared depth/elevation-material tokens.

## Iteration 2 verification (2026-12-01)

The owner accepted the control direction ("no further control changes"). Verification of whole
screens followed. Controls themselves are unchanged.

- **Whole screens** (baseline / dark / light): new specification form, overview, list, tasks,
  documents, task detail, dialog, menus, focus, session (Storybook), mobile overview, drawer, form
  and documents. Geometry is unchanged.
- **States** in both themes, on the control-system catalog:
  - invalid keeps its red border;
  - disabled stays flat on `surface-subtle` and is clearly distinct from an enabled field;
  - focus keeps the ring;
  - pressed darkens the button and swaps the raised edge for a shallow inset.
- **Floating ☰/⋯ contrast sweep:** overview, list and tasks, every 30 px of scroll, both
  controls. The 0.55 fill still had a 2.8:1 dip in dark, so the clear fill was raised again to
  dark 0.76 and light 0.88. Worst case is now **4.5:1 dark, 4.0:1 light**; median 6.6 / 4.4.
  Blur radius had no measurable effect. The cost is less transparency: the controls read as
  smoked or frosted glass rather than clear glass.
- **Optics on/off** (6× edge crop and scroll filmstrips): at the fill needed for contrast, the
  displacement is practically invisible in both themes. The renderer is kept for now (owner:
  its value is visual), but on the current evidence it contributes nothing visible.

### Material consistency

| Layer                    | Material                                                                            | Assessment                                                                                            |
| ------------------------ | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Canvas                   | Neutral ambient, brand-independent                                                  | Consistent                                                                                            |
| Workspace                | Stable solid surface, top light rim                                                 | Consistent; same top-light direction as controls                                                      |
| Controls                 | Raised actions, recessed fields, shared depth tokens                                | Consistent; destructive and ghost stay flat by design                                                 |
| Overlays                 | Frosted (menus, popovers), dense (dialogs), inspector (drawer), separate 3 px scrim | Consistent density ladder; the rim is a 125° gradient vs a straight top highlight on controls (minor) |
| Floating controls        | Smoked/frosted clear material                                                       | Readable, but the least "glass" of the set now                                                        |
| Navigation               | No material, whole-row active highlight                                             | The odd one out: flat on canvas while everything else has depth                                       |
| Structural fills (light) | `surface-subtle` NOW card, group headers                                            | Heavier than the white raised controls; the main remaining light-theme imbalance                      |

Remaining candidates, none applied:

1. a navigation material on the existing sidebar (no layout change);
2. a lighter structural fill for the NOW card and group headers in light;
3. aligning the overlay rim with the controls' top-light direction.

## Iteration 3 (2026-12-01)

The owner accepted iteration 2 and asked for exactly three changes, plus removal of the
optical renderer. Everything else is unchanged.

1. **Active navigation material.** The sidebar background is unchanged. Only
   `[data-navigation-state='active']` rows become a thin glass pane: translucent fill, top light
   and a hairline edge, with no border or contact shadow, so they stay distinct from buttons.
   The same rule covers the mobile drawer.
2. **Lighter structural surfaces.** `surface-subtle` is now a tint over its parent: dark
   `rgba(255,255,255,.035)` (was `#292b2f`), light `rgba(35,39,47,.045)` (was `#e6e8eb`).
   `surface-control` follows it. The NOW card, the current-specification card, group headers and
   tracks are lighter, and the hierarchy is kept. Disabled fields remain distinct from enabled ones.
3. **One light direction.** Overlay rims (menus, popovers, dialogs, drawer) and the floating
   clear rim now use a straight top highlight, like the controls and the workspace rim. The
   125° and corner-radial gradients are gone.
4. **Optical renderer removed.** The entry point only sets appearance and theme;
   `&optics=` is gone. The floating controls use the CSS backdrop blur alone.
