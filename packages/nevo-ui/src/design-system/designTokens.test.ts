import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { appearances, DEFAULT_APPEARANCE } from './appearances';
import { brandScopeStyle, deriveBrandActions, DEFAULT_BRAND_PRIMARY } from './brand';
import { renderDesignTokensCss } from './designTokens';
import { colorRoles, themeNames, themePalettes } from './themes';

function splitLayers(value: string): string[] {
  const layers: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === '(') {
      depth += 1;
    }

    if (value[index] === ')') {
      depth -= 1;
    }

    if (value[index] === ',' && depth === 0) {
      layers.push(value.slice(start, index).trim());
      start = index + 1;
    }
  }

  layers.push(value.slice(start).trim());

  return layers;
}

function geometryOnly(value: string): string {
  return value.replace(/rgba?\([^)]*\)|#[\da-f]{3,8}\b/gi, '<color>');
}

function blockOf(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);

  return css.slice(start, css.indexOf('\n}', start));
}

const glass = appearances[DEFAULT_APPEARANCE];
const css = renderDesignTokensCss();

describe('design tokens', () => {
  it('keeps the generated stylesheet synchronized with themes.ts and appearances.ts', async () => {
    const generated = await readFile(
      path.resolve('src/design-system/tokens.generated.css'),
      'utf8',
    );

    expect(generated).toBe(css);
  });

  it('declares every role and material in each theme block, so a block works as a nested scope', () => {
    for (const theme of themeNames) {
      const block = blockOf(css, `[data-nevo-theme='${theme}']`);
      expect(block).toContain(`color-scheme: ${theme};`);
      for (const role of colorRoles) {
        expect(block, `${theme} ${role}`).toContain(
          `--color-${role}: ${themePalettes[theme][role]};`,
        );
      }

      for (const [name, value] of Object.entries(glass.themes[theme])) {
        expect(block, `${theme} ${name}`).toContain(`${name}: ${value};`);
      }
    }
  });

  it('gives both themes the same material and depth token set', () => {
    expect(Object.keys(glass.themes.light).sort()).toEqual(Object.keys(glass.themes.dark).sort());
  });

  it('derives brand roles wherever a theme or a brand scope is set', () => {
    const brand = blockOf(css, ':where(:root, [data-nevo-theme], [data-nevo-brand])');
    for (const token of [
      '--color-focus-ring: color-mix(in srgb, var(--color-action-primary)',
      '--color-surface-primary: color-mix(in srgb, var(--color-action-primary)',
      '--color-content-link: color-mix(in srgb, var(--brand-link-dark) calc(100% * var(--theme-weight-dark))',
      '--color-content-link-hover: color-mix(in srgb, var(--brand-link-hover-dark)',
      '--color-progress-fill: var(--color-action-primary)',
      '--drop-shadow-action-glow: 0 0 5px color-mix(',
    ]) {
      expect(brand).toContain(token);
    }

    expect(brand).not.toContain('--color-action-primary:');
    const theme = blockOf(css, '@theme static');
    for (const [name, value] of Object.entries(brandScopeStyle())) {
      expect(theme).toContain(`${name}: ${value};`);
    }

    expect(brandScopeStyle('#7C3AED')).toEqual({
      '--color-brand-primary': '#7c3aed',
      '--color-action-primary': '#7c3aed',
      '--color-action-primary-hover': '#6831c7',
      '--brand-focus-ring-white-dark': '34%',
      '--brand-link-dark': '#ccb2f8',
      '--brand-link-hover-dark': '#decefb',
      '--brand-focus-ring-white-light': '0%',
      '--brand-link-light': '#7135d8',
      '--brand-link-hover-light': '#5c2baf',
    });
    expect(() => brandScopeStyle('var(--unknown)')).toThrow(/hex value/);
  });

  it('keeps the ambient lighting neutral, parseable and the same shape in both themes', () => {
    for (const theme of themeNames) {
      const { '--background-image-app-base': appBase, '--background-image-workspace': workspace } =
        glass.themes[theme];
      expect(splitLayers(appBase)).toHaveLength(2);
      expect(splitLayers(workspace)).toHaveLength(1);
      expect(appBase).not.toContain('var(');
      expect(appBase).not.toContain('43, 107, 255');
    }

    expect(geometryOnly(glass.themes.light['--background-image-app-base'])).toBe(
      geometryOnly(glass.themes.dark['--background-image-app-base']),
    );
    expect(geometryOnly(glass.themes.light['--background-image-workspace'])).toBe(
      geometryOnly(glass.themes.dark['--background-image-workspace']),
    );
  });

  it('consumes themed shadows through their variable, never the inlined theme utility', async () => {
    // Tailwind inlines a theme shadow into `shadow-<name>`, which would freeze the dark value.
    const themed = Object.keys(glass.themes.dark)
      .filter((name) => name.startsWith('--shadow-'))
      .map((name) => name.slice('--shadow-'.length));
    const inlined = new RegExp(`(?<![\\w(-])shadow-(?:${themed.join('|')})(?![\\w-])`);
    const offenders: string[] = [];
    async function scan(directory: string): Promise<void> {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          await scan(file);
        } else if (/\.tsx?$/.test(entry.name) && inlined.test(await readFile(file, 'utf8'))) {
          offenders.push(file);
        }
      }
    }

    // Nevo UI and the SpecFlow UI, which composes the same recipes.
    await scan(path.resolve('src'));
    await scan(path.resolve('../specflow-ui/src'));
    expect(offenders).toEqual([]);
  });
});

describe('brand action fills', () => {
  it('keeps the default brand exactly as before', () => {
    expect(deriveBrandActions(DEFAULT_BRAND_PRIMARY)).toEqual({
      primary: DEFAULT_BRAND_PRIMARY,
      actionPrimary: DEFAULT_BRAND_PRIMARY,
      actionPrimaryHover: '#245ad6',
      focusRingWhite: { dark: 0.34, light: 0 },
      link: { dark: '#9abfff', light: '#275cae' },
      linkHover: { dark: '#c0d6ff', light: '#1d4a91' },
    });
  });

  // [brand, action fill, hover, dark focus-ring share]; the light share is 0 for every hue.
  it.each([
    ['#2b6bff', '#2b6bff', '#245ad6', 0.34],
    ['#c026d3', '#c026d3', '#a120b1', 0.34],
    ['#16a34a', '#12873d', '#0f7133', 0.34],
    ['#ea580c', '#cc4d0a', '#ab4108', 0.34],
    ['#eab308', '#937105', '#7b5f04', 0.34],
    ['#06b6d4', '#048197', '#036c7f', 0.34],
    ['#ef4444', '#d73d3d', '#b53333', 0.34],
    ['#7c3aed', '#7c3aed', '#6831c7', 0.34],
    ['#000080', '#000080', '#292994', 0.38],
    ['#000000', '#000000', '#292929', 0.41],
  ])('derives %s: fill %s, hover %s, dark ring share %s', (brand, action, hover, darkRing) => {
    expect(deriveBrandActions(brand)).toMatchObject({
      primary: brand,
      actionPrimary: action,
      actionPrimaryHover: hover,
      focusRingWhite: { dark: darkRing, light: 0 },
    });
  });

  // [brand, dark link, light link]
  it.each([
    ['#16a34a', '#84ce9f', '#0f6c31'],
    ['#ea580c', '#f5af8a', '#a13d08'],
    ['#eab308', '#ebb714', '#755a04'],
    ['#7c3aed', '#ccb2f8', '#7135d8'],
    ['#000080', '#bdbdde', '#000080'],
  ])('derives the links of %s: %s in dark, %s in light', (brand, dark, light) => {
    expect(deriveBrandActions(brand).link).toEqual({ dark, light });
  });
});
