/*
 * Action depth: primary and secondary actions are raised and press in; disabled actions are flat.
 * Shadows use the `shadow-(--shadow-…)` form so the per-theme value applies (see appearances.ts).
 */
export const actionVariantClasses = {
  primary:
    'border-transparent bg-action-primary text-content-on-primary shadow-(--shadow-raised-accent) hover:bg-action-primary-hover active:shadow-(--shadow-pressed) disabled:shadow-none',
  secondary:
    'border-control-edge bg-action-secondary text-content-secondary shadow-(--shadow-raised) hover:border-border-strong hover:bg-action-secondary-hover hover:text-content-primary active:shadow-(--shadow-pressed) disabled:border-border-default disabled:shadow-none',
  ghost:
    'border-transparent bg-transparent text-content-muted hover:bg-surface-hover hover:text-content-primary',
  destructive:
    'border-action-danger/40 bg-transparent text-action-danger hover:border-action-danger/60 hover:bg-action-danger-subtle',
} as const;

export const fastColorTransitionClassName =
  'transition-colors [transition-duration:var(--motion-duration-fast)] [transition-timing-function:var(--motion-ease-standard)] motion-reduce:transition-none';

export type ActionVariant = keyof typeof actionVariantClasses;

/**
 * Expands the interactive hit area of a visually smaller control to `--target-size`
 * (24px on every pointer, 44px on coarse pointers) with a pseudo-element owned by the control.
 * Layout and visual size are untouched; clicks on the pseudo-element hit the control itself.
 * It defaults to `relative`; a later `absolute`/`fixed` utility passed through `cn` replaces that
 * position while keeping the owned pseudo-element hit area.
 */
export const hitAreaClassName =
  "relative after:absolute after:left-1/2 after:top-1/2 after:size-[max(100%,var(--target-size))] after:-translate-x-1/2 after:-translate-y-1/2 after:content-['']";

/** Same as `hitAreaClassName` but expands only the block axis (text-width labels already span the row). */
export const hitAreaBlockClassName =
  "relative after:absolute after:inset-x-0 after:top-1/2 after:h-[max(100%,var(--target-size))] after:-translate-y-1/2 after:content-['']";

/**
 * Holds a checkbox, radio or switch beside its label, in an `items-baseline` row that sets the text
 * size. The empty character gives the control a line of text to stand in the middle of, so its
 * centre meets the first line of the label at every text size, whatever that line starts with (a
 * badge, an icon), and stays there when the label wraps. `String.raw` keeps the escape the way
 * Tailwind reads it here.
 */
export const labelledControlClassName = String.raw`inline-flex shrink-0 items-center before:content-['\200b']`;
