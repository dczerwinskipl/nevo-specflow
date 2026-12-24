import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { appearances, DEFAULT_APPEARANCE } from './appearances';
import { DEFAULT_BRAND_PRIMARY, deriveBrandActions } from './brand';
import { mixRgb, rgbFromHex, type RgbColor } from './color';
import { brandDerivations, themeNames, themePalettes, type ThemeName } from './themes';

const css = readFileSync(new URL('../design-system.css', import.meta.url), 'utf8');

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const opaque = ({ r, g, b }: RgbColor) => `rgba(${r}, ${g}, ${b}, 1)`;

/** Brand roles as `brandScopeStyle` and the generated brand block derive them (sRGB). */
function brandColors(theme: ThemeName, primary: string): Record<string, string> {
  const actions = deriveBrandActions(primary);
  const action = rgbFromHex(actions.actionPrimary);
  const derivation = brandDerivations[theme];

  return {
    'action-primary': opaque(action),
    'action-primary-hover': opaque(rgbFromHex(actions.actionPrimaryHover)),
    'focus-ring': opaque(mixRgb(action, { r: 255, g: 255, b: 255 }, actions.focusRingWhite[theme])),
    'surface-primary': opaque(
      mixRgb(action, rgbFromHex(derivation.surfacePrimaryBase), 1 - derivation.surfacePrimaryBrand),
    ),
    'content-link': opaque(rgbFromHex(actions.link[theme])),
    'content-link-hover': opaque(rgbFromHex(actions.linkHover[theme])),
  };
}

function tokenValue(
  theme: ThemeName,
  name: string,
  primary: string,
  visited = new Set<string>(),
): string {
  if (visited.has(name)) {
    throw new Error(`Circular color token reference: ${name}`);
  }

  visited.add(name);
  const palette: Record<string, string> = themePalettes[theme];
  const materials: Record<string, string> = appearances[DEFAULT_APPEARANCE].themes[theme];
  const value = brandColors(theme, primary)[name] ?? palette[name] ?? materials[`--color-${name}`];
  const reference = value?.match(/^var\(--color-([\w-]+)\)$/i)?.[1];
  if (reference) {
    return tokenValue(theme, reference, primary, visited);
  }

  if (!value || !(/^#[0-9a-f]{6}$/i.test(value) || /^rgba?\(/i.test(value))) {
    throw new Error(`Missing explicit color token: ${theme} ${name}`);
  }

  return value;
}

function parseColor(value: string): Rgba {
  if (value.startsWith('#')) {
    return {
      r: Number.parseInt(value.slice(1, 3), 16),
      g: Number.parseInt(value.slice(3, 5), 16),
      b: Number.parseInt(value.slice(5, 7), 16),
      a: 1,
    };
  }

  const channels = value.match(/[\d.]+/g)?.map(Number);
  if (!channels || channels.length < 3) {
    throw new Error(`Unsupported color: ${value}`);
  }

  return { r: channels[0]!, g: channels[1]!, b: channels[2]!, a: channels[3] ?? 1 };
}

function composite(foreground: Rgba, background: Rgba): Rgba {
  return {
    r: foreground.r * foreground.a + background.r * (1 - foreground.a),
    g: foreground.g * foreground.a + background.g * (1 - foreground.a),
    b: foreground.b * foreground.a + background.b * (1 - foreground.a),
    a: 1,
  };
}

function luminance(color: Rgba): number {
  const channels = [color.r, color.g, color.b].map((channel) => channel / 255);
  const linear = channels.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );

  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
}

/** Contrast of a token over a stack of translucent surface tokens painted on the canvas. */
function contrastOver(
  theme: ThemeName,
  foregroundToken: string,
  surfaces: string[],
  primary = DEFAULT_BRAND_PRIMARY,
): number {
  const color = (name: string) => parseColor(tokenValue(theme, name, primary));
  let background = color('canvas');
  for (const surface of surfaces) {
    background = composite(color(surface), background);
  }

  const foreground = composite(color(foregroundToken), background);
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);

  return (values[0]! + 0.05) / (values[1]! + 0.05);
}

const workspace = ['workspace-material'];

/** Every background that carries body text: shell, workspace, rows, fields and panels. */
const textBackgrounds: [string, string[]][] = [
  ['canvas', []],
  ['surface', ['surface']],
  ['raised', ['surface-raised']],
  ['workspace', workspace],
  ['a subtle block on the workspace', [...workspace, 'surface-subtle']],
  ['a field', [...workspace, 'surface-field']],
  ['a hovered row', [...workspace, 'surface-hover']],
  ['a selected row', [...workspace, 'surface-selected']],
  ['the active navigation row', ['navigation-active']],
  ['a menu', ['material-frosted']],
  ['a dialog', ['material-dense']],
  ['a drawer', ['material-inspector']],
];

const hierarchy = ['content-primary', 'content-secondary', 'content-muted'] as const;

const brandHues: [string, string][] = [
  ['blue (default)', DEFAULT_BRAND_PRIMARY],
  ['magenta', '#c026d3'],
  ['green', '#16a34a'],
  ['orange', '#ea580c'],
  ['yellow', '#eab308'],
  ['cyan', '#06b6d4'],
  ['red', '#ef4444'],
  ['purple', '#7c3aed'],
  ['navy', '#000080'],
  ['black', '#000000'],
];

describe.each(themeNames)('WCAG 2.2 AA semantic color pairs (%s)', (theme) => {
  const contrast = (foreground: string, surfaces: string[] = []) =>
    contrastOver(theme, foreground, surfaces);

  it.each(textBackgrounds)(
    'keeps every text level at 4.5:1 and each step at least 1.2x apart on %s',
    (_label, surfaces) => {
      const [primary, secondary, muted] = hierarchy.map((token) => contrast(token, surfaces)) as [
        number,
        number,
        number,
      ];
      expect(muted).toBeGreaterThanOrEqual(4.5);
      expect(secondary).toBeGreaterThanOrEqual(4.5);
      expect(primary / secondary).toBeGreaterThanOrEqual(1.2);
      expect(secondary / muted).toBeGreaterThanOrEqual(1.2);
    },
  );

  it.each([
    ['placeholder on a field', 'content-placeholder', [...workspace, 'surface-field']],
    ['placeholder on workspace', 'content-placeholder', workspace],
    ['link content on canvas', 'content-link', []],
    ['link content on workspace', 'content-link', workspace],
    ['hovered link content on canvas', 'content-link-hover', []],
    ['primary Button content', 'content-on-primary', ['action-primary']],
    ['secondary Button content', 'content-secondary', [...workspace, 'action-secondary']],
    [
      'hovered secondary Button content',
      'content-primary',
      [...workspace, 'action-secondary-hover'],
    ],
    ['ghost Button content', 'content-muted', workspace],
    ['destructive Button content on canvas', 'action-danger', []],
    ['destructive Button content on workspace', 'action-danger', workspace],
    ['destructive Button content in a dialog', 'action-danger', ['material-dense']],
    ['destructive Button content on raised', 'action-danger', ['surface-raised']],
    ['a danger menu item', 'action-danger', ['material-frosted']],
    [
      'a highlighted danger menu item',
      'action-danger',
      ['material-frosted', 'action-danger-subtle'],
    ],
    ['info status content', 'status-info', workspace],
    ['success status content', 'status-success', workspace],
    ['attention status content', 'status-attention', workspace],
    ['danger status content', 'status-danger', workspace],
    ['danger status text on workspace', 'status-danger', workspace],
    ['error text on workspace', 'content-error', workspace],
    ['error text in a dialog', 'content-error', ['material-dense']],
    ['error text on raised', 'content-error', ['surface-raised']],
  ])('%s has at least 4.5:1 text contrast', (_label, foreground, surfaces) => {
    expect(contrast(foreground, surfaces)).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ['control border on workspace', workspace],
    ['control border on canvas', []],
    ['control border on a field', [...workspace, 'surface-field']],
    ['control border in a menu', ['material-frosted']],
    ['control border in a dialog', ['material-dense']],
    ['control border on raised', ['surface-raised']],
  ])('%s keeps 3:1 non-text contrast', (_label, surfaces) => {
    expect(contrast('border-control', surfaces)).toBeGreaterThanOrEqual(3);
  });

  it('keeps the Switch ON track, thumb and OFF-state thumb distinguishable from the surface', () => {
    expect(contrast('action-primary', workspace)).toBeGreaterThanOrEqual(3);
    expect(contrast('content-primary', [...workspace, 'surface-control'])).toBeGreaterThanOrEqual(
      3,
    );
  });

  it('keeps the shared focus indicator above 3:1 on canvas, workspace and raised surfaces', () => {
    expect(contrast('focus-ring')).toBeGreaterThanOrEqual(3);
    expect(contrast('focus-ring', workspace)).toBeGreaterThanOrEqual(3);
    expect(contrast('focus-ring', ['surface-raised'])).toBeGreaterThanOrEqual(3);
  });

  describe.each(brandHues)('with a %s brand', (_label, primary) => {
    it('keeps the white label on the primary action and its hover at 4.5:1', () => {
      for (const fill of ['action-primary', 'action-primary-hover']) {
        expect(
          contrastOver(theme, 'content-on-primary', [fill], primary),
          fill,
        ).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('keeps text on the brand surface (surface-primary) at 4.5:1', () => {
      for (const foreground of ['content-primary', 'content-link']) {
        expect(
          contrastOver(theme, foreground, ['surface-primary'], primary),
          foreground,
        ).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('keeps links as clear as those of the default brand on every text background', () => {
      for (const [label, surfaces] of textBackgrounds) {
        for (const link of ['content-link', 'content-link-hover']) {
          expect(
            contrastOver(theme, link, surfaces, primary),
            `${link} on ${label}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    it('keeps the focus ring at 3:1 on canvas and workspace', () => {
      expect(contrastOver(theme, 'focus-ring', [], primary)).toBeGreaterThanOrEqual(3);
      expect(contrastOver(theme, 'focus-ring', workspace, primary)).toBeGreaterThanOrEqual(3);
    });
  });
});

it('draws the focus indicator from the shared focus-ring token', () => {
  expect(css).toContain('outline: 2px solid var(--color-focus-ring)');
});
