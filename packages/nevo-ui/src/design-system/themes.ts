/*
 * Theme palettes: the single source of every theme-dependent colour role. The CSS is generated
 * from here (scripts/generate-design-tokens.mts → tokens.generated.css); see
 * docs/design-system/implementation/theming.md.
 *
 * A value may alias another role with `var(--color-<role>)`. Each generated theme block re-declares
 * every alias, because a `var()` resolves where it is declared.
 */

export const themeNames = ['dark', 'light'] as const;
export type ThemeName = (typeof themeNames)[number];

export const DEFAULT_THEME: ThemeName = 'dark';

export const colorRoles = [
  'canvas',
  'surface',
  'surface-raised',
  'surface-subtle',
  'surface-control',
  'surface-hover',
  'surface-selected',
  /* The darker tab strip behind editor tabs (ItemTabs density="rail"): the canvas at 60%, so the
     active tab, which takes the panel's own surface, reads as joined to the content below. */
  'tab-strip',
  'workspace-material',
  'workspace-edge',
  'overlay',
  'action-secondary',
  'action-secondary-hover',
  'border-default',
  'border-strong',
  'border-subtle',
  /* Boundary of state-bearing glyphs (unchecked Checkbox/Radio, OFF Switch): >= 3:1 non-text. */
  'border-control',
  /* A divider inside a section (between a section's groups or rows). */
  'divider',
  /* A divider between page sections: clearly stronger than any divider inside them. */
  'divider-section',
  'content-primary',
  'content-secondary',
  'content-muted',
  'content-placeholder',
  'content-on-primary',
  'action-danger',
  'action-danger-subtle',
  'status-info',
  'status-success',
  'status-attention',
  'status-danger',
  'content-error',
  'border-error',
  'scrollbar-thumb',
  'scrollbar-thumb-hover',
  'scroll-edge-indicator',
  /* The edge shadow on workspace surfaces, which keep the global scrollbar thumb. */
  'scroll-edge-indicator-workspace',
  /* The empty part of a progress track (continuous track, pending segments): a step above
     surface-control so the track reads as a whole bar on the workspace surface. */
  'progress-track',
] as const;
export type ColorRole = (typeof colorRoles)[number];

export const themePalettes: Record<ThemeName, Record<ColorRole, string>> = {
  dark: {
    canvas: '#151618',
    surface: '#202124',
    'surface-raised': '#292b2e',
    'surface-subtle': 'rgba(255, 255, 255, 0.035)',
    'surface-control': 'var(--color-surface-subtle)',
    'surface-hover': 'rgba(255, 255, 255, 0.055)',
    'surface-selected': 'rgba(255, 255, 255, 0.075)',
    'tab-strip': 'rgba(21, 22, 24, 0.6)',
    'workspace-material': '#1c1d20',
    'workspace-edge': 'rgba(255, 255, 255, 0.09)',
    overlay: 'rgba(0, 0, 0, 0.25)',
    'action-secondary': 'rgba(255, 255, 255, 0.055)',
    'action-secondary-hover': 'rgba(255, 255, 255, 0.08)',
    'border-default': 'rgba(255, 255, 255, 0.07)',
    'border-strong': 'rgba(255, 255, 255, 0.16)',
    'border-subtle': 'rgba(255, 255, 255, 0.045)',
    'border-control': 'rgba(255, 255, 255, 0.35)',
    divider: 'var(--color-border-default)',
    'divider-section': 'var(--color-border-strong)',
    'content-primary': '#f0f0f2',
    'content-secondary': '#b3b5bb',
    'content-muted': '#a0a3ab',
    'content-placeholder': 'var(--color-content-secondary)',
    'content-on-primary': '#ffffff',
    'action-danger': '#f36262',
    'action-danger-subtle': 'rgba(243, 98, 98, 0.05)',
    'status-info': '#60a5fa',
    'status-success': '#82d1ac',
    'status-attention': '#e0b775',
    'status-danger': '#f87171',
    'content-error': '#f36262',
    'border-error': '#f36262',
    'scrollbar-thumb': 'rgba(255, 255, 255, 0.16)',
    'scrollbar-thumb-hover': 'rgba(255, 255, 255, 0.26)',
    'scroll-edge-indicator': 'color-mix(in srgb, var(--color-content-primary) 8%, transparent)',
    'scroll-edge-indicator-workspace': 'rgba(0, 0, 0, 0.34)',
    'progress-track': 'rgba(255, 255, 255, 0.08)',
  },
  light: {
    canvas: '#f0f1f3',
    surface: '#fbfbfc',
    'surface-raised': '#ffffff',
    'surface-subtle': 'rgba(35, 39, 47, 0.045)',
    'surface-control': 'var(--color-surface-subtle)',
    'surface-hover': 'rgba(36, 40, 47, 0.055)',
    'surface-selected': 'rgba(36, 40, 47, 0.075)',
    'tab-strip': 'rgba(240, 241, 243, 0.6)',
    'workspace-material': '#fbfbfc',
    'workspace-edge': 'rgba(35, 39, 47, 0.1)',
    overlay: 'rgba(24, 27, 34, 0.19)',
    'action-secondary': 'rgba(255, 255, 255, 0.8)',
    'action-secondary-hover': '#ffffff',
    'border-default': 'rgba(35, 39, 47, 0.085)',
    'border-strong': 'rgba(35, 39, 47, 0.19)',
    'border-subtle': 'rgba(35, 39, 47, 0.05)',
    'border-control': 'rgba(35, 39, 47, 0.55)',
    divider: 'var(--color-border-default)',
    'divider-section': 'var(--color-border-strong)',
    'content-primary': '#24272d',
    'content-secondary': '#555a63',
    'content-muted': '#636973',
    'content-placeholder': 'var(--color-content-secondary)',
    'content-on-primary': '#ffffff',
    'action-danger': '#d42222',
    'action-danger-subtle': 'rgba(212, 34, 34, 0.03)',
    'status-info': '#2563eb',
    'status-success': '#23745b',
    'status-attention': '#946018',
    'status-danger': '#c62828',
    'content-error': '#c62828',
    'border-error': '#c62828',
    'scrollbar-thumb': 'rgba(35, 39, 47, 0.22)',
    'scrollbar-thumb-hover': 'rgba(35, 39, 47, 0.34)',
    'scroll-edge-indicator': 'color-mix(in srgb, var(--color-content-primary) 8%, transparent)',
    'scroll-edge-indicator-workspace': 'rgba(35, 39, 47, 0.12)',
    'progress-track': 'rgba(35, 39, 47, 0.1)',
  },
};

/**
 * How each theme derives brand-dependent roles from `--color-brand-primary`:
 * - `focusRingWhite`: the least share of white mixed into the focus ring, which starts from the
 *   action fill (already dark enough for white text, so 3:1 on a light canvas). A dark brand gets
 *   more white where the theme needs it (`deriveBrandActions`);
 * - `surfacePrimaryBrand` over `surfacePrimaryBase`: the share of the action fill in
 *   `surface-primary`, a quiet "this one is mine" surface (a user's own chat bubble), never an
 *   action fill itself. Starting from the action fill keeps a light brand's tint dark enough;
 * - `link` and `linkHover`: the links of the default brand. Links of any other brand are that
 *   brand mixed with `linkTarget` until they are as clear as these (`deriveBrandActions`).
 */
export interface BrandDerivation {
  focusRingWhite: number;
  surfacePrimaryBrand: number;
  surfacePrimaryBase: string;
  link: string;
  linkHover: string;
  linkTarget: string;
}

export const brandDerivations: Record<ThemeName, BrandDerivation> = {
  dark: {
    focusRingWhite: 0.34,
    surfacePrimaryBrand: 0.45,
    surfacePrimaryBase: '#000000',
    link: '#9abfff',
    linkHover: '#c0d6ff',
    linkTarget: '#ffffff',
  },
  light: {
    focusRingWhite: 0,
    surfacePrimaryBrand: 0.055,
    surfacePrimaryBase: themePalettes.light.canvas,
    link: '#275cae',
    linkHover: '#1d4a91',
    linkTarget: '#000000',
  },
};

/** Theme-independent brand derivation: hover darkening of the action fill and its glow alpha. */
export const brandActionHoverBlack = 0.16;
export const brandActionGlowAlpha = 0.38;
