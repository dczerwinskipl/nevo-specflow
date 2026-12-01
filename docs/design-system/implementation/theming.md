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

- `@theme static`: dark palette, glass dark values and the default brand. It registers the Tailwind
  utilities and is what an element sees without a theme attribute (Figma capture, unit tests).
- The brand block, `:where(:root, [data-nevo-theme], [data-nevo-brand])`: derives
  `action-primary`, `action-primary-hover`, `focus-ring`, `surface-primary`, `progress-fill` and the
  action glow with `color-mix()` from `--color-brand-primary` and the theme's derivation parameters.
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

`cn` is plain `clsx`, not tailwind-merge: a consumer class for the same property as a recipe class
does not replace it, and the order of the compiled CSS decides. A state that must change a recipe's
border, fill or shadow uses a variant utility (for example Pagination's selected page,
`aria-[current=page]:border-border-strong`), which comes after the plain recipe utility.

## Brand scope

`AppBackground brandPrimary` sets only `--color-brand-primary` (`brandScopeStyle`) and marks its
element with `data-nevo-brand`. The brand block re-derives the brand roles there, so a runtime
brand reaches action fills and the brand surface of its subtree. The ambient light belongs to the
appearance and never follows the brand. Portaled overlays render under `<body>`, outside a brand
scope: they use the page brand.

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
  every text background, and each step of the hierarchy is at least 1.2x lower in contrast; text on
  `surface-primary` keeps 4.5:1 for several brand hues.
- Storybook has a theme toolbar; Chromatic snapshots visual stories in dark and light modes.
  `Nevo UI/Foundations/Themes` shows both themes side by side as nested scopes.
