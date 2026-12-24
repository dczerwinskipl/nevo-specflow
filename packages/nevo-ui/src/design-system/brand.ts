import type { CSSProperties } from 'react';

import { hexFromRgb, mixRgb, normalizeHex, rgbFromHex, type RgbColor } from './color';
import {
  brandActionHoverBlack,
  brandDerivations,
  themeNames,
  themePalettes,
  type ThemeName,
} from './themes';

export const DEFAULT_BRAND_PRIMARY = '#2b6bff';

/** WCAG AA for the white label (`content-on-primary`, white in every theme) on a primary action. */
export const ON_PRIMARY_MIN_CONTRAST = 4.5;
/** WCAG non-text contrast of the focus ring against the canvas and the workspace of each theme. */
export const FOCUS_RING_MIN_CONTRAST = 3;
/** Least contrast between an action fill and its hover, so hovering is visible on any brand. */
export const HOVER_MIN_CONTRAST = 1.25;
/** WCAG AA for link text, also on the brand surface. */
export const LINK_MIN_CONTRAST = 4.5;

const black: RgbColor = { r: 0, g: 0, b: 0 };
const white: RgbColor = { r: 255, g: 255, b: 255 };

function luminance({ r, g, b }: RgbColor): number {
  const linear = [r, g, b].map((channel) => {
    const value = channel / 255;

    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
}

function contrast(first: RgbColor, second: RgbColor): number {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);

  return (light! + 0.05) / (dark! + 0.05);
}

/** The colour `color-mix(in srgb, …)` paints, rounded to whole channels. */
function mixed(source: RgbColor, target: RgbColor, share: number): RgbColor {
  return rgbFromHex(hexFromRgb(mixRgb(source, target, share)));
}

/** Smallest share, in 1% steps from `start`, for which `passes` holds (or 100%). */
function smallestShare(start: number, passes: (share: number) => boolean): number {
  for (let percent = Math.round(start * 100); percent < 100; percent += 1) {
    if (passes(percent / 100)) {
      return percent / 100;
    }
  }

  return 1;
}

export interface BrandActions {
  primary: string;
  actionPrimary: string;
  actionPrimaryHover: string;
  /** Share of white mixed into the focus ring per theme (the generated brand block applies it). */
  focusRingWhite: Record<ThemeName, number>;
  link: Record<ThemeName, string>;
  linkHover: Record<ThemeName, string>;
}

/**
 * A link in the colour of the brand: the brand mixed with the theme's `linkTarget` in 1% steps
 * until it stands out from the workspace as much as the link of the default brand does and passes
 * `LINK_MIN_CONTRAST` on the brand surface. The default brand keeps its own links.
 */
function deriveLink(
  theme: ThemeName,
  brand: RgbColor,
  action: RgbColor,
  role: 'link' | 'linkHover',
): string {
  const derivation = brandDerivations[theme];
  if (hexFromRgb(brand) === DEFAULT_BRAND_PRIMARY) {
    return derivation[role];
  }

  const workspace = rgbFromHex(themePalettes[theme]['workspace-material']);
  const brandSurface = mixed(
    rgbFromHex(derivation.surfacePrimaryBase),
    action,
    derivation.surfacePrimaryBrand,
  );
  const target = rgbFromHex(derivation.linkTarget);
  const clear = contrast(rgbFromHex(derivation[role]), workspace);
  const share = smallestShare(0, (candidate) => {
    const link = mixed(brand, target, candidate);

    return contrast(link, workspace) >= clear && contrast(link, brandSurface) >= LINK_MIN_CONTRAST;
  });

  return hexFromRgb(mixed(brand, target, share));
}

/**
 * Brand roles that need a contrast search, which CSS `color-mix()` cannot do:
 * - the action fill: the brand itself when white text already reaches `ON_PRIMARY_MIN_CONTRAST`,
 *   otherwise the brand darkened toward black in 1% steps until it does;
 * - the hover: the fill with 16% more black, or, when that is not visibly different (a near-black
 *   fill), the fill lightened just enough while white text still passes;
 * - the focus ring: the fill with the theme's share of white, raised in 1% steps until the ring
 *   reaches `FOCUS_RING_MIN_CONTRAST` on the theme's canvas and workspace;
 * - the link and its hover per theme (`deriveLink`).
 */
export function deriveBrandActions(primary = DEFAULT_BRAND_PRIMARY): BrandActions {
  const normalized = normalizeHex(primary);
  const source = rgbFromHex(normalized);
  const action = mixed(
    source,
    black,
    smallestShare(
      0,
      (share) => contrast(mixed(source, black, share), white) >= ON_PRIMARY_MIN_CONTRAST,
    ),
  );

  let hover = mixed(action, black, brandActionHoverBlack);
  if (contrast(hover, action) < HOVER_MIN_CONTRAST) {
    hover = mixed(
      action,
      white,
      smallestShare(brandActionHoverBlack, (share) => {
        const lighter = mixed(action, white, share);

        return (
          contrast(lighter, action) >= HOVER_MIN_CONTRAST &&
          contrast(lighter, white) >= ON_PRIMARY_MIN_CONTRAST
        );
      }),
    );
  }

  const focusRingWhite = Object.fromEntries(
    themeNames.map((theme) => {
      const backgrounds = [
        themePalettes[theme].canvas,
        themePalettes[theme]['workspace-material'],
      ].map(rgbFromHex);

      return [
        theme,
        smallestShare(brandDerivations[theme].focusRingWhite, (share) =>
          backgrounds.every(
            (background) =>
              contrast(mixed(action, white, share), background) >= FOCUS_RING_MIN_CONTRAST,
          ),
        ),
      ];
    }),
  ) as Record<ThemeName, number>;

  const links = (role: 'link' | 'linkHover') =>
    Object.fromEntries(
      themeNames.map((theme) => [theme, deriveLink(theme, source, action, role)]),
    ) as Record<ThemeName, string>;

  return {
    primary: normalized,
    actionPrimary: hexFromRgb(action),
    actionPrimaryHover: hexFromRgb(hover),
    focusRingWhite,
    link: links('link'),
    linkHover: links('linkHover'),
  };
}

const percent = (value: number) => `${Number((value * 100).toFixed(2))}%`;

export type BrandScopeStyle = CSSProperties & {
  '--color-brand-primary': string;
  '--color-action-primary': string;
  '--color-action-primary-hover': string;
} & Record<
    | `--brand-focus-ring-white-${ThemeName}`
    | `--brand-link-${ThemeName}`
    | `--brand-link-hover-${ThemeName}`,
    string
  >;

/**
 * The brand of a subtree: the brand, its action fills, its per-theme focus-ring shares and links. The
 * element must also carry `data-nevo-brand`, where the generated brand block derives the focus
 * ring, `surface-primary`, links, the progress fill and the action glow for the current theme. Ambient
 * light belongs to the appearance, not the brand.
 */
export function brandScopeStyle(primary = DEFAULT_BRAND_PRIMARY): BrandScopeStyle {
  const actions = deriveBrandActions(primary);

  return {
    '--color-brand-primary': actions.primary,
    '--color-action-primary': actions.actionPrimary,
    '--color-action-primary-hover': actions.actionPrimaryHover,
    ...(Object.fromEntries(
      themeNames.flatMap((theme) => [
        [`--brand-focus-ring-white-${theme}`, percent(actions.focusRingWhite[theme])],
        [`--brand-link-${theme}`, actions.link[theme]],
        [`--brand-link-hover-${theme}`, actions.linkHover[theme]],
      ]),
    ) as Omit<
      BrandScopeStyle,
      '--color-brand-primary' | '--color-action-primary' | '--color-action-primary-hover'
    >),
  };
}
