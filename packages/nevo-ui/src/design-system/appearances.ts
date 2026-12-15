import type { ThemeName } from './themes';

/*
 * Appearances: the material layer on top of a theme palette (fills, depth, ambient lighting).
 * `glass` is the default appearance and sets no attribute. Another appearance is added here; the
 * generator then emits `[data-nevo-appearance='<name>'][data-nevo-theme=…]` blocks for it. See
 * docs/design-system/implementation/theming.md.
 *
 * Keys are full custom-property names. Shadows are consumed as `shadow-(--shadow-…)`: Tailwind
 * inlines a theme shadow into its utility, which would freeze it to the default theme.
 */

export type AppearanceTokens = Readonly<Record<`--${string}`, string>>;

export interface Appearance {
  /** Values that differ per theme. */
  themes: Record<ThemeName, AppearanceTokens>;
  /** Values every theme shares. */
  shared: AppearanceTokens;
}

export const DEFAULT_APPEARANCE = 'glass';

export const appearances = {
  glass: {
    themes: {
      dark: {
        /* Clear: compact controls that float over scrolling content. */
        '--color-material-clear': 'rgba(24, 25, 28, 0.76)',
        '--color-material-clear-edge': 'rgba(255, 255, 255, 0.075)',
        '--color-material-clear-highlight': 'rgba(255, 255, 255, 0.44)',
        '--color-material-clear-highlight-side': 'rgba(255, 255, 255, 0.1)',
        /* Frosted: menus, popovers, toasts and floating windows. */
        '--color-material-frosted': 'rgba(31, 32, 35, 0.58)',
        '--color-material-frosted-edge': 'rgba(255, 255, 255, 0.065)',
        '--color-material-frosted-highlight': 'rgba(255, 255, 255, 0.42)',
        /* Dense: dialogs, which carry forms. Inspector: translucent frosted drawers. */
        '--color-material-dense': 'rgba(32, 33, 36, 0.88)',
        '--color-material-inspector': 'rgba(32, 33, 36, 0.72)',
        /* Controls: actions are raised, form fields recessed. */
        '--color-surface-field': 'rgba(0, 0, 0, 0.14)',
        '--color-control-edge': 'rgba(255, 255, 255, 0.075)',
        /* The active navigation row: a thin glass pane, never a button. */
        '--color-navigation-active': 'rgba(255, 255, 255, 0.07)',
        '--shadow-raised': 'inset 0 1px 0 rgba(255, 255, 255, 0.06), 0 1px 1px rgba(0, 0, 0, 0.18)',
        '--shadow-raised-accent':
          'inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 1px rgba(0, 0, 0, 0.2)',
        '--shadow-pressed': 'inset 0 1px 1px rgba(0, 0, 0, 0.25)',
        '--shadow-recessed':
          'inset 0 1px 1px rgba(0, 0, 0, 0.24), inset 0 -1px 0 rgba(255, 255, 255, 0.04)',
        '--shadow-navigation-active':
          'inset 0 1px 0 rgba(255, 255, 255, 0.09), inset 0 0 0 1px rgba(255, 255, 255, 0.04)',
        '--shadow-material': '0 12px 30px -15px #0008',
        '--shadow-material-clear': '0 2px 6px -3px rgba(0, 0, 0, 0.4)',
        '--shadow-floating-nav':
          '0 12px 32px -2px rgba(0, 0, 0, 0.85), 0 4px 12px -1px rgba(0, 0, 0, 0.65)',
        '--shadow-sheet':
          'inset 0 1px 0 rgb(255 255 255 / 0.09), inset 0 0 0 1px rgb(255 255 255 / 0.025), 0 -8px 24px rgb(0 0 0 / 0.2)',
        /* Neutral ambient lighting, independent of the brand. */
        '--background-image-app-base':
          'radial-gradient(ellipse 52% 56% at 1% 0%, rgba(185, 185, 188, 0.2), transparent 100%), radial-gradient(ellipse 38% 30% at 99% 100%, rgba(110, 110, 115, 0.056), transparent 100%)',
        '--background-image-workspace':
          'radial-gradient(ellipse 34% 24% at 0% 0%, rgba(255, 255, 255, 0.045) 0%, transparent 72%)',
      },
      light: {
        '--color-material-clear': 'rgba(246, 247, 249, 0.88)',
        '--color-material-clear-edge': 'rgba(73, 80, 92, 0.1)',
        '--color-material-clear-highlight': 'rgba(255, 255, 255, 0.82)',
        '--color-material-clear-highlight-side': 'rgba(255, 255, 255, 0.18)',
        '--color-material-frosted': 'rgba(247, 248, 250, 0.72)',
        '--color-material-frosted-edge': 'rgba(255, 255, 255, 0.18)',
        '--color-material-frosted-highlight': 'rgba(255, 255, 255, 0.76)',
        '--color-material-dense': 'rgba(249, 250, 251, 0.91)',
        '--color-material-inspector': 'rgba(249, 250, 251, 0.78)',
        '--color-surface-field': 'rgba(35, 39, 47, 0.02)',
        '--color-control-edge': 'rgba(35, 39, 47, 0.11)',
        '--color-navigation-active': 'rgba(255, 255, 255, 0.62)',
        '--shadow-raised':
          'inset 0 1px 0 rgba(255, 255, 255, 0.9), 0 1px 1.5px rgba(35, 39, 47, 0.07)',
        '--shadow-raised-accent':
          'inset 0 1px 0 rgba(255, 255, 255, 0.18), 0 1px 1.5px rgba(35, 39, 47, 0.14)',
        '--shadow-pressed': 'inset 0 1px 1px rgba(35, 39, 47, 0.1)',
        '--shadow-recessed':
          'inset 0 1px 1px rgba(35, 39, 47, 0.06), inset 0 -1px 0 rgba(255, 255, 255, 0.8)',
        '--shadow-navigation-active':
          'inset 0 1px 0 rgba(255, 255, 255, 0.95), inset 0 0 0 1px rgba(35, 39, 47, 0.06)',
        '--shadow-material': '0 12px 32px -17px #242b3b46',
        '--shadow-material-clear': '0 2px 6px -3px rgba(39, 45, 54, 0.16)',
        '--shadow-floating-nav':
          '0 8px 20px -4px rgba(15, 23, 42, 0.24), 0 2px 6px -1px rgba(15, 23, 42, 0.14)',
        '--shadow-sheet':
          'inset 0 1px 0 rgb(255 255 255 / 0.8), inset 0 0 0 1px rgb(35 39 47 / 0.06), 0 -8px 24px rgb(36 43 59 / 0.08)',
        '--background-image-app-base':
          'radial-gradient(ellipse 52% 56% at 1% 0%, rgba(255, 255, 255, 0.25), transparent 100%), radial-gradient(ellipse 38% 30% at 99% 100%, rgba(128, 133, 141, 0.07), transparent 100%)',
        '--background-image-workspace':
          'radial-gradient(ellipse 34% 24% at 0% 0%, rgba(255, 255, 255, 0.6) 0%, transparent 72%)',
      },
    },
    shared: {
      '--backdrop-material-clear': 'blur(10px) saturate(0.52)',
      '--backdrop-material-frosted': 'blur(16px) saturate(0.92)',
      '--backdrop-material-inspector': 'blur(10px) saturate(0.75)',
      '--backdrop-material-scrim': 'blur(3px)',
      /* The top-light rim of the workspace surface. */
      '--background-image-workspace-rim':
        'linear-gradient(90deg, rgba(255, 255, 255, 0.14) 0%, rgba(255, 255, 255, 0.065) 18%, rgba(255, 255, 255, 0.018) 52%, rgba(255, 255, 255, 0.055) 84%, rgba(255, 255, 255, 0.1) 100%)',
      '--shadow-workspace-rim':
        'inset 0 1px 0 rgba(255, 255, 255, 0.075), inset 0 0 0 1px rgba(255, 255, 255, 0.025)',
    },
  },
} as const satisfies Record<string, Appearance>;

export type AppearanceName = keyof typeof appearances;
