import type { CSSProperties } from 'react';

import { hexFromRgb, mixRgb, normalizeHex, rgbFromHex, type RgbColor } from './color';
import { brandActionHoverBlack } from './themes';

export const DEFAULT_BRAND_PRIMARY = '#2b6bff';

/** WCAG AA for the white label (`content-on-primary`, white in every theme) on a primary action. */
export const ON_PRIMARY_MIN_CONTRAST = 4.5;

const black: RgbColor = { r: 0, g: 0, b: 0 };

function luminance({ r, g, b }: RgbColor): number {
  const linear = [r, g, b].map((channel) => {
    const value = channel / 255;

    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
}

function contrastWithWhite(color: RgbColor): number {
  return 1.05 / (luminance(color) + 0.05);
}

export interface BrandActions {
  primary: string;
  actionPrimary: string;
  actionPrimaryHover: string;
}

/**
 * The primary action fill of a brand: the brand itself when white text already reaches
 * `ON_PRIMARY_MIN_CONTRAST`, otherwise the brand darkened in 1% steps toward black until it does.
 * Hover is that fill darkened further, so it passes too. CSS `color-mix()` cannot search for a
 * value, so this runs in TypeScript: `brandScopeStyle` and the generated default emit the result.
 */
export function deriveBrandActions(primary = DEFAULT_BRAND_PRIMARY): BrandActions {
  const normalized = normalizeHex(primary);
  const source = rgbFromHex(normalized);
  let action = rgbFromHex(normalized);
  for (
    let step = 1;
    contrastWithWhite(action) < ON_PRIMARY_MIN_CONTRAST && step <= 100;
    step += 1
  ) {
    action = rgbFromHex(hexFromRgb(mixRgb(source, black, step / 100)));
  }

  return {
    primary: normalized,
    actionPrimary: hexFromRgb(action),
    actionPrimaryHover: hexFromRgb(mixRgb(action, black, brandActionHoverBlack)),
  };
}

export type BrandScopeStyle = CSSProperties & {
  '--color-brand-primary': string;
  '--color-action-primary': string;
  '--color-action-primary-hover': string;
};

/**
 * The brand of a subtree: the brand and its derived action fills. The element must also carry
 * `data-nevo-brand`, where the generated brand block derives the focus ring, `surface-primary` and
 * the action glow for the current theme. Ambient light belongs to the appearance, not the brand.
 */
export function brandScopeStyle(primary = DEFAULT_BRAND_PRIMARY): BrandScopeStyle {
  const actions = deriveBrandActions(primary);

  return {
    '--color-brand-primary': actions.primary,
    '--color-action-primary': actions.actionPrimary,
    '--color-action-primary-hover': actions.actionPrimaryHover,
  };
}
