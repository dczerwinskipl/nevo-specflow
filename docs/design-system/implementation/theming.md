---
id: design-system.implementation.theming
type: engineering
title: Themes, appearance and brand
status: current
read_when:
  - changing a colour, material, depth or ambient token
  - adding a theme or an appearance
  - styling a floating, overlay or form surface
  - switching or reading the theme in an application
  - scoping a runtime brand colour
summary: >
  Nevo UI colours come from three separate layers: theme (light or dark palette), appearance
  (materials, control depth, ambient light) and brand (one primary colour). One TypeScript source
  generates the CSS; materials are unlayered recipes; the theme preference is applied before the
  first paint and kept by ThemeProvider.
related:
  - design-system.implementation.tailwind.styling-guidelines
  - design-system.implementation.library-packaging
  - design-system.implementation.react.component-input-and-overlay-patterns
  - design-system.implementation.storybook.guidelines
---

# Themes, appearance and brand

Three independent layers decide how a Nevo UI surface looks:

| Layer      | Decides                                                     | Source                                              |
| ---------- | ----------------------------------------------------------- | --------------------------------------------------- |
| Theme      | the colour palette: `dark` (default) or `light`             | `packages/nevo-ui/src/design-system/themes.ts`      |
| Appearance | materials, control depth, active navigation, ambient light  | `packages/nevo-ui/src/design-system/appearances.ts` |
| Brand      | one primary colour; action fills, focus ring, brand surface | `--color-brand-primary` (`brand.ts`, `themes.ts`)   |

The default appearance is `glass`. Its accepted reference is the Liquid Glass experiment (branch
`experiment/liquid-glass`, PR #236, and its `RESULTS.md` under
`docs/ideas/specflow-ui/examples/liquid-glass-experiment/` on that branch).

## Tokens: one source, generated CSS

`themes.ts` and `appearances.ts` are the only place colour, material, depth and ambient values are
written. `pnpm --filter @nevo/ui generate:tokens` renders `src/design-system/tokens.generated.css`
(the package build runs it first; a unit test fails when the file is out of date). Never edit the
generated file or put colour values into `design-system.css`.

The generated file has four parts:

- `@theme static`: dark palette, glass dark values and the default brand with its action fills. It
  registers the Tailwind utilities and is what an element sees without a theme attribute (Figma
  capture, unit tests).
- The brand block, `:where(:root, [data-nevo-theme], [data-nevo-brand])`: derives `focus-ring`,
  `surface-primary`, `progress-fill` and the action glow from `--color-action-primary` with
  `color-mix()`. The focus ring takes the current theme's white share: each theme block sets
  `--theme-weight-<theme>` to 1 for itself and 0 for the others, which picks one of the brand's
  `--brand-focus-ring-white-<theme>` shares. The same weights pick `content-link` and
  `content-link-hover` out of `--brand-link-<theme>` and `--brand-link-hover-<theme>`.
- One full, unlayered block per theme, `[data-nevo-theme='dark' | 'light']`. Each declares every
  role and material, including aliases such as `divider` or `content-placeholder`: a `var()` alias
  resolves where it is declared, so a nested scope must re-declare it.
- Blocks for every non-default appearance (none today).

A theme block works on `<html>` and as a nested scope: `<div data-nevo-theme="light">` renders its
subtree in light, whatever the page theme is.

### Themed shadows

Tailwind inlines a theme shadow into its utility, so `shadow-raised` would keep the dark value in
every theme. Consume themed shadows through their variable: `shadow-(--shadow-raised)`,
`active:shadow-(--shadow-pressed)`. A unit test rejects the inlined form in Nevo UI sources.

## Material recipes

`src/design-system/materials.css` holds the material recipes. They are unlayered on purpose: a
recipe wins over the fill and shadow utilities of its host. The host keeps its size, radius,
padding, position and border colour (`border-border-default`, or a semantic border such as a
notification's `border-action-primary/60`); a recipe never sets a border colour.

| Recipe               | Use                                                           |
| -------------------- | ------------------------------------------------------------- |
| `material-clear`     | compact controls floating over scrolling content              |
| `material-frosted`   | menus, popovers, Select content, toasts, floating windows     |
| `material-dense`     | Dialog and AlertDialog panels (they carry forms)              |
| `material-inspector` | Drawer panels                                                 |
| `material-scrim`     | the blurred backdrop of a modal Dialog, AlertDialog or Drawer |

The workspace's own floating controls take the clear recipe by selector, because consumers render
them: `.mobile-floating-navigation > button` and `.workspace-floating-pill` (a product control
floating over scrolling content, for example a "jump to latest" Button).

Glass is an intentional visual contract, not a defect to remove during UI review. Translucent
materials (including mobile navigation drawers) let blurred background shapes and colour show
through to convey depth and continuity. Backdrop blur suppresses background detail; complete
concealment of the underlying page is not the goal. The mere visibility of blurred content or
coloured patches is not a finding, including on mobile and over saturated actions.

Preserve the accepted material recipes and their opacity, blur, saturation, rim and shadow tokens.
Agents MUST NOT retune these values, replace translucent materials with opaque fills, or bypass the
recipes locally as incidental fixes in feature work. Any intentional departure from the approved
appearance requires explicit owner approval of the visual change before implementation. Passing
CI or an independent AI visual review does not constitute that approval.

If a material appears problematic, compare equivalent rendered states with the accepted reference
in both themes and relevant viewport sizes. Distinguish an observed defect (for example failed
foreground contrast, obscured controls or incorrect compositing) from a subjective preference.
Inspect computed styles and measure contrast on the composited backdrop where applicable; a
screenshot alone does not establish a readability failure. Report the evidence and propose a
scoped correction for approval rather than changing the shared material autonomously. Preserve
accessibility requirements and the existing reduced-transparency and unsupported-browser fallbacks.

Every recipe falls back to a solid `surface-raised` fill without backdrop blur when the user asks
for reduced transparency or the browser has no `backdrop-filter`.

### Pseudo-element slots

- `::before` is the material rim (the top light and hairline edge). A material host never uses
  `::before` for anything else.
- `::after` is the hit area (`hitAreaClassName`).

## Control depth

Depth lives in the shared recipes, not in attribute selectors:

- primary actions: `shadow-(--shadow-raised-accent)`; secondary actions: `border-control-edge` and
  `shadow-(--shadow-raised)`; both press in with `active:shadow-(--shadow-pressed)` and are flat
  when disabled (`actionVariantClasses`);
- form fields (TextInput, TextArea, InputGroup, Select trigger): `bg-surface-field`,
  `border-control-edge`, `shadow-(--shadow-recessed)`; hover, focus and invalid borders stay in
  `textControl.css` and `Select.css`; disabled fields are flat on `surface-subtle`;
- the active side-navigation row: `bg-navigation-active` with `shadow-(--shadow-navigation-active)`.

Structural surfaces (group headers, progress and segmented tracks) keep `surface-control`.

`cn` combines conditional classes with `clsx` and resolves conflicting Tailwind utilities with
`tailwind-merge`, configured for Nevo typography sizes and named geometry tokens. For the same property and
state, the last utility wins: a consumer's `pb-1` replaces a recipe's `pb-2`. Font size and text
colour remain independent, as do different responsive and interaction variants. Material classes
are component recipes, not interchangeable utilities. Express interaction changes through state
variants; do not use important modifiers to override recipes.

## Brand scope

Any brand colour is accepted. The primary action fill keeps the white label (`content-on-primary`)
at 4.5:1 or more: `deriveBrandActions` (`brand.ts`) uses the brand unchanged when it already
passes (the default `#2b6bff` does, at 4.52:1) and otherwise darkens it toward black in 1% steps
until it passes. The hover fill is that fill with 16% more black; when that is not visibly
different (a near-black fill, below 1.25:1 against it), the fill is lightened instead, as little as
needed while the white label still passes. The focus ring is the fill with the theme's share of
white (dark 34%, light 0%), raised in 1% steps until the ring reaches 3:1 on that theme's canvas and
workspace: navy needs 38% in dark, black 41%. `color-mix()` cannot search for a value, so all of
this runs in TypeScript; the default brand keeps exactly its previous fill, hover and ring.

Links follow the brand too. The default brand has its own link colours (`brandDerivations`). A link
of any other brand is that brand mixed with white (dark) or black (light) in 1% steps until it
stands out from the workspace as much as the default link does and reaches 4.5:1 on the brand
surface. The hover is found the same way against the default hover.

`AppBackground brandPrimary` sets `--color-brand-primary`, `--color-action-primary`,
`--color-action-primary-hover`, the per-theme focus-ring shares and the per-theme links
(`brandScopeStyle`) and marks its element with `data-nevo-brand`. The brand block re-derives the
focus ring, the brand surface, the links, the progress fill and the action glow there from the action fill, so a light brand keeps a 3:1 focus
ring on a light canvas, readable text on its brand surface and a glow of its own button colour. A
consumer may still override any of these roles inline on the same element; the inline value wins.
A consumer that overrides `--color-action-primary` inline must override
`--color-action-primary-hover` with it, or hover shows the derived fill of the brand. The ambient
light belongs to the appearance and never follows the brand.

### Portaled overlays

Menus, context menus, popovers, Select, Combobox, tooltips, dialogs, drawers, date/time pickers and
toasts carry the environment from the DOM location where their content is declared. This includes
`AppBackground brandPrimary`, inline brand overrides and raw nested `data-nevo-theme` scopes. The
portal stays under `<body>` or the caller's explicit `container`; its positioning, stacking, focus
and scroll-lock owners do not change.

The shared environment hook places an inert, non-rendering `template` at the content's source and
resolves its snapshot before the opening primitive mounts the panel, including `defaultOpen`.
Radix roots prepare registered sources in a layout phase before opening; React Aria and Toast
surfaces likewise wait for their snapshot. This avoids starting descendant colour transitions from
the page brand. Controlled state, change callbacks, focus, exit presence and portal hosts remain
owned by their existing primitives. While the panel is mounted the hook observes only
its source ancestors' theme, brand, style and class attributes, then disconnects on unmount. Nested
overlays inherit the environment of their declaring surface. No application-wide DOM observation or
polling is needed.

The copied brand inputs are `--color-brand-primary`, `--color-action-primary`,
`--color-action-primary-hover`, `--color-content-on-primary` and the per-theme
`--brand-focus-ring-white-*`, `--brand-link-*` and `--brand-link-hover-*` values. Ordinary
focus-ring, brand-surface, link, progress and action-glow roles are re-derived by the existing CSS on the panel. An effective inline override of one of those
derived roles is carried as well; an inner theme/brand host that re-declares it ends inheritance of
an outer override. Explicit attributes and inline styles on the overlay content take precedence over
the inherited environment, and standard derivations follow an explicitly overridden theme or fill.
Modal scrims receive the same source scope as their panel.

A Toast inherits where its `Toast` component is declared, even if its `ToastViewport` lies elsewhere.
A global notification service still uses its notification host's environment; calling `notify()` in
a locally branded region does not implicitly give that global host the caller's scope. Application
floating regions keep their explicit `AppFloatingOutlet` and its own environment.

## Theme API

`@nevo/ui` (and, framework-free, `@nevo/ui/design-system/theme-preference`) exports:

- `ThemePreference` (`'light' | 'dark' | 'system'`), `DEFAULT_THEME_PREFERENCE` (`'dark'`);
- `readThemePreference`, `resolveTheme`, `applyDocumentTheme(root, theme)` (sets
  `data-nevo-theme` and `color-scheme`);
- `renderThemeBootstrapScript({ storageKey, defaultPreference })`: an inline script for the start
  of `<head>` that applies the stored theme before the first paint;
- `ThemeProvider({ storageKey = 'nevo.theme', defaultPreference })` and `useTheme()`, which returns
  `{ preference, resolvedTheme, setPreference }`. The provider persists the preference, follows
  `prefers-color-scheme` live in System mode and follows changes made in other tabs.
- `ThemeMenuItems({ labels })`: the choice of Light, Dark and System inside a `MenuContent`, for
  example in an `AccountMenu`.

An application injects the bootstrap script and wraps its tree in `ThemeProvider` with the same
storage key. No stored value means the default preference (Dark).

## Adding a theme or an appearance

- **Theme:** add its name to `themeNames`, a full palette to `themePalettes`, its parameters to
  `brandDerivations` and its values to every appearance. Check the contrast tests.
- **Appearance:** add `appearances.<name>` with per-theme and shared values. The generator emits
  `[data-nevo-appearance='<name>'][data-nevo-theme=…]` blocks; the default appearance sets no
  attribute. Applying a non-default appearance (an `appearance` option of the provider and the
  bootstrap script) is added together with the first such appearance.

## Verification

- `contrast.test.ts` checks both themes: primary, secondary and muted text are at least 4.5:1 on
  every text background, and each step of the hierarchy is at least 1.2x lower in contrast. Over
  eight brand hues it checks the white label on the action fill and its hover (4.5:1), text on
  `surface-primary` (4.5:1), links on every text background (4.5:1) and the focus ring on canvas and workspace (3:1).
- Storybook has a theme toolbar; Chromatic snapshots visual stories in dark and light modes.
  `Nevo UI/Foundations/Themes` shows both themes side by side as nested scopes.
