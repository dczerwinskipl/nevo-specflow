---
id: design-system.implementation.tailwind.styling-guidelines
type: engineering
title: Tailwind styling guidelines
status: current
read_when:
  - composing Tailwind classes on a component
  - adding a component variant
  - mapping domain state to visual tone
  - deciding whether to use @apply or a CSS file
summary: >
  Class-composition pipeline: static local layout inline, reusable variants via tailwind-variants (`tv`),
  domain state resolved to a semantic tone before classes, explicit conditional
  composition, and a narrow @apply policy.
related:
  - design-system.implementation.react.component-guidelines
  - design-system.principles.ui-ux-guidelines
---

# Tailwind styling guidelines

The workspace uses Tailwind CSS 4. Geometry and typography tokens live in
`packages/nevo-ui/src/design-system/foundations.css`; colour, material, depth and ambient tokens are generated
per theme from TypeScript into `tokens.generated.css` (see
[Themes, appearance and brand](../theming.md)). Consume themed shadows as `shadow-(--shadow-…)`,
never as the inlined `shadow-<name>` theme utility. The package includes `@source './';` so Tailwind
sees classes authored inside the reusable library when a consumer imports the stylesheet.
The sans-serif face (`--font-sans`, Inter) is shipped by the design system itself; see
[Typography and shipped fonts](../library-packaging.md#typography-and-shipped-fonts).

## 1. Local static layout

One-off layout for a single component: Tailwind classes inline on the element. No
abstraction.

## 2. Reusable component variants

A component with real variants (size, tone, emphasis) uses a variant utility
(`tv` from `tailwind-variants/lite`) with named variants, not a pile of ternaries in JSX.

## 3. Domain state → tone → classes

Never map a raw domain value straight to color classes in markup. Resolve it in stages:

```text
domain state (e.g. task.status)
  → semantic tone (success | warning | error | info | running | neutral)
    → variant classes
```

The tone vocabulary is shared with the [UI/UX guidelines](../../principles/ui-ux-guidelines.md).
State uses color; type uses shape.

## 4. DOM and interaction state

Hover / focus / active / disabled / `aria-*` state uses Tailwind state variants
(`hover:`, `focus-visible:`, `data-[state=open]:`), not JS toggling classes.

## 5. Conditional composition

Compose conditional classes explicitly through a `clsx` / `cn` helper. Keep the
conditions readable; if a component needs a large conditional class matrix, that is a
signal to split it (see [React guidelines](../react/component-guidelines.md)).

Reusable Nevo components and their consumers use the exported `cn` helper. It preserves `clsx`
inputs and resolves conflicting utilities in argument order, with consumer classes last. Nevo's
named typography sizes are registered with the merger separately from colours. Spacing and radius
utilities accept named theme tokens without a duplicated token inventory. Background-image names
come from the appearance tokens, so an ambient image does not replace the background colour;
themed shadow variables are resolved independently. Do not use Tailwind's leading or trailing `!`
modifier. Keep state/specificity policy with the component owner rather than escalating selectors
in consumers.

## 6. Source detection

Tailwind's content/source scanning must see every file that produces classes. Don't
build class name strings by concatenation that the scanner can't follow
(`` `text-${color}-500` ``) — enumerate the full class names.

Applications and examples import the Nevo UI stylesheet from `@nevo/ui/styles.css`; they own only
their product/example-specific additions. Shared tokens or reusable component styles MUST NOT be
forked into an application stylesheet.

A utility whose theme token does not exist (for example `text-body-xs` or `text-content-info`)
compiles to nothing, so the element silently inherits its surroundings. Use only roles defined in
the Nevo UI `@theme` (including the generated one). `pnpm --filter @nevo/ui check:token-classes` lists semantic colour,
typography and spacing utilities without a matching token in `packages/nevo-ui/src`,
`packages/specflow-ui/src` and `examples` (`--strict` exits non-zero; pass directories to narrow
the scan). Nevo UI itself is held to zero violations by its unit tests.

## 7. Multi-slot components

A component that styles several internal elements exposes per-slot class props or a
slot-based variant definition rather than leaking a single `className` onto an ambiguous
element.

## 8. CSS and `@apply`

Prefer utilities. Use a real CSS file with `@apply` only for a genuinely reusable
primitive (a base control style shared across many components) or something utilities
can't express. `@apply` is not a way to hide a long class list you didn't want to look
at.

## Inspection checklist

- [ ] Static one-off layout inline; real variants via a variant utility?
- [ ] Domain state resolved to a semantic tone before classes?
- [ ] Interaction state via Tailwind state variants, not JS class toggling?
- [ ] Conditional classes explicit and readable?
- [ ] All class names statically visible to Tailwind's scanner?
- [ ] `@apply` limited to reusable primitives?
