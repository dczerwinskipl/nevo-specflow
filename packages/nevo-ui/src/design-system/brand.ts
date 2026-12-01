import type { CSSProperties } from 'react';

import { normalizeHex } from './color';

export const DEFAULT_BRAND_PRIMARY = '#2b6bff';

export type BrandScopeStyle = CSSProperties & {
  '--color-brand-primary': string;
};

/**
 * The brand of a subtree. It sets only `--color-brand-primary`; the element must also carry
 * `data-nevo-brand`, where the generated brand block derives action fills, the focus ring and
 * `surface-primary` for the current theme. Ambient lighting belongs to the appearance, not the brand.
 */
export function brandScopeStyle(primary = DEFAULT_BRAND_PRIMARY): BrandScopeStyle {
  return { '--color-brand-primary': normalizeHex(primary) };
}
