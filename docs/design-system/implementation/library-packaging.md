---
id: design-system.implementation.library-packaging
type: engineering
title: UI library packaging boundary
status: current
read_when:
  - changing @nevo/ui, @nevo/figma-core, or @nevo/figma-capture exports, build output, CSS, or peer dependencies
  - preparing reusable UI code for extraction or publication
  - building another application's navigation, account menu or sign-in page on @nevo/ui
summary: >
  Build and package contract for reusable UI and neutral Figma infrastructure without
  introducing a release model for the internal monorepo packages.
related:
  - design-system.principles.system-boundary
  - design-system.implementation.ownership-and-tooling
  - engineering.repository.product-packaging
---

# UI library packaging boundary

`@nevo/ui`, `@nevo/figma-core`, and `@nevo/figma-capture` remain private workspace packages.
Private status controls release policy; it does not justify source-only package exports.

Their package exports MUST point at generated `dist/` JavaScript and declarations. A package build
MUST produce and verify every exported target. React and React DOM are host-owned peer dependencies,
with local dev dependencies available for build and tests.

Production source in reusable packages MUST use the neutral TypeScript profile and MUST NOT see
Node globals. Node-powered generators, Vite configuration, and tests that need filesystem access
use separate Node-profile projects. `@nevo/figma-core` contains no React runtime; React capture
metadata belongs to `@nevo/figma-capture`.

`@nevo/ui/design-system/theme-preference` is the framework-free theme preference module (for
example `renderThemeBootstrapScript`) for build tools such as a Vite `transformIndexHtml` plugin;
it has no React or CSS dependency. See [Themes, appearance and brand](theming.md).

`@nevo/ui/styles.css` is the explicit style entry. It contains the compiled semantic tokens,
Tailwind utilities used by the package, component-specific CSS, and the current global application
base. Consumers import it once. Splitting the global base/reset from component and token CSS is a
future compatibility project because it changes application rendering responsibility; do not create
an undocumented second CSS path in an unrelated component change.

`@nevo/ui/theme.css` holds tokens only and emits no component or base CSS. An application with its own
Tailwind build references it (`@reference '@nevo/ui/theme.css'`); without it, a token utility that no
Nevo UI component uses is silently missing. The tokens come from `src/design-system/foundations.css`
(geometry and typography) and `tokens.generated.css` (colours, materials and depth), and
`scripts/ship-theme.mjs` inlines both.

Such an application also lists the package as a Tailwind source
(`@source '<node_modules>/@nevo/ui/dist'`). Otherwise a plain utility it generates for itself, such as
`flex-col`, lands after the responsive variants compiled into `styles.css` and overrides them inside
Nevo UI components.

`@nevo/ui/brand` holds the logo and colours of the Nevo product family: `NevoBrandLogo`, `NevoMark`,
`defaultNevoBrand` and `deriveNevoMarkPalette`. The main entry never loads it, so an application with
a brand of its own does not get ours; `verify-package.mjs` checks this and that `styles.css` has the
styles of the brand entry.

## Product shell for an application

These parts of `@nevo/ui` give an application the same shell as SpecFlow. They know no router, i18n
library or session: the application passes texts, links and data. Texts have English defaults.

| Part                                | The application supplies                                                                                         |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `AppNavigationFrame`                | `brand`, `footer`, `label` (names the landmark); `children` scroll between them. Goes to `AppShell` `navigation` |
| `NavigationList`, `NavigationRow`   | the items; `renderLink` draws the router's link                                                                  |
| `AccountMenu`                       | `userName`, `onSignOut` (without it there is no Sign out), `labels`; settings as `children`                      |
| `ThemeMenuItems`                    | `labels`; the choice belongs to `ThemeProvider`                                                                  |
| `LanguageMenuItems`, `LanguageMenu` | `languages`, `value`, `onValueChange`, `labels`. `LanguageMenu` is the button for pages without navigation       |
| `StandaloneScreen`                  | `brand(size)`, `action`, and the props of `StandaloneShell`, for example for a sign-in page                      |
| `StandaloneScreenHeader`            | `title`, `description`                                                                                           |
| `useAppNavigationFocus`             | a call of the returned function for each navigation the router has committed                                     |

```tsx
function Navigation() {
  const router = useRouter();
  const focusCommittedPage = useAppNavigationFocus();
  // Closes the Drawer on a phone and moves the focus to the new page.
  useEffect(
    () =>
      router.subscribe('onResolved', ({ pathChanged, hashChanged }) =>
        focusCommittedPage({ pathChanged, hashChanged, hash: router.state.location.hash }),
      ),
    [router, focusCommittedPage],
  );

  return (
    <AppNavigationFrame
      brand={<NevoBrandLogo brand="nevo" product="cloud" type="horizontal" />}
      footer={
        <AccountMenu userName={user.name} onSignOut={signOut}>
          <LanguageMenuItems languages={languages} value={language} onValueChange={setLanguage} />
          <MenuSeparator />
          <ThemeMenuItems />
        </AccountMenu>
      }
      label="Product navigation"
    >
      <NavigationList>{/* NavigationRow items */}</NavigationList>
    </AppNavigationFrame>
  );
}
```

The page title must be an `h1` that can take focus (`tabIndex={-1}`) inside an `AppWorkspace`, and so
must a section that a `#hash` names.

## Tarballs for applications outside this repository

`pnpm ui:pack [--to <directory>]` builds `@nevo/ui` and `@nevo/http-client` and packs them for a
`file:` dependency. The internal Figma packages travel inside the `@nevo/ui` tarball, because no
registry has them. The version ends with the commit and a hash of the content
(`0.0.0-g<commit>.h<hash>`): npm and pnpm keep the installed package when a tarball changes under the
same version.

## Typography and shipped fonts

The design system ships its sans-serif face. Inter (variable, weights 100-900, SIL OFL 1.1) is
bundled with `@nevo/ui`; consumers do not install, link or fetch it separately, and no CDN or
runtime network request is involved. `--font-sans` in `design-system/foundations.css` names `Inter` first, so
text measures the same on every machine instead of falling back to Segoe UI, DejaVu Sans or
another system font. Geometry-sensitive stories and tests may rely on this.

- The `@font-face` rules live in `packages/nevo-ui/src/design-system/fonts.css`. They cover the
  Latin and Latin Extended subsets (Latin Extended carries the Polish diacritics), use
  `font-display: swap`, and rely on `unicode-range` so a subset is fetched only when a glyph needs it.
- The woff2 files come from the exact-pinned `@fontsource-variable/inter` dev dependency.
  `scripts/ship-fonts.mjs` copies them and their licence to `dist/fonts/` after `vite build` and makes
  `dist/styles.css` start with `@import './fonts/inter.css';`. Vite library mode would otherwise
  inline the fonts as base64 into `styles.css`; `verify-package.mjs` fails the build if it does.
- Consumers import `@nevo/ui/styles.css` as before; their Tailwind/Vite pipeline resolves the import
  and emits the font files as hashed assets.
- `--font-mono` is a system monospace stack and is intentionally not shipped.
- To add a script (for example Cyrillic) or an italic, extend `fonts.css` with the matching files
  from the same package; do not link a hosted font.

TypeScript path aliases MAY continue to target source inside this monorepo for fast authoring and
cross-package checking. The package build is the proof that the external boundary does not depend on
those aliases.

This contract is separate from SpecFlow product packaging. Product packaging may bundle workspace
packages into one installable artifact; it does not define the future publication model for the UI
library.
