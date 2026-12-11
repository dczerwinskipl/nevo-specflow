// Building blocks for the editorial brand book: the approved logo files inlined as they are (only
// their size and gradient ids change), the packaged Inter faces, the page grid and the palette.
// The mark is never redrawn, cropped in its construction, stretched or taken apart here: every
// logo on a page is one of the files in logos/, scaled uniformly.
import { readFileSync } from 'node:fs';
import { contrastRatio, formatRatio } from '../../lib/colour.mjs';
import { dataUri, escapeHtml } from '../../lib/html.mjs';
import { fromPackage } from '../../lib/paths.mjs';
import { readLucideIcon } from '../../lib/product.mjs';

export const h = escapeHtml;

/** The page format: 16:10 landscape, printed one page per sheet. `inset` is the one vertical margin: folio, logo, page number and foot lines all sit this far from the top or bottom edge. */
export const page = { width: 1440, height: 900, margin: 72, inset: 48, gutter: 24, columns: 12 };

const column = (page.width - 2 * page.margin - (page.columns - 1) * page.gutter) / page.columns;

/** Left edge of grid column `n` (1-based) and the width of a span of `count` columns. */
export const col = (n) => page.margin + (n - 1) * (column + page.gutter);
export const span = (count) => count * column + (count - 1) * page.gutter;

const logoFiles = new Set([
  'mark-colour',
  'mark-mono-ink',
  'mark-mono-white',
  'horizontal-colour-on-light',
  'horizontal-colour-on-light-accessible',
  'horizontal-colour-on-dark',
  'horizontal-mono-ink',
  'horizontal-mono-white',
  'stacked-colour-on-light',
  'stacked-colour-on-light-accessible',
  'stacked-colour-on-dark',
  'stacked-mono-ink',
  'stacked-mono-white',
]);

/** @font-face rules for the Inter files shipped in the brand package. */
export function packageFontFaces(brand) {
  return brand.typography.family.files
    .map(
      (file) =>
        `@font-face{font-family:'Inter';font-style:normal;font-weight:100 900;src:url(${dataUri(fromPackage(`fonts/${file}`), 'font/woff2')}) format('woff2')}`,
    )
    .join('');
}

/** `noLogo` replaces every logo with an empty box of its size (a no-logo test, never shipped). */
export function createKit(context, { noLogo = false } = {}) {
  const { brand, colours } = context;
  const sources = new Map();
  let uses = 0;

  /**
   * An approved logo file at a uniform scale, given by its height. Gradient ids get a per-use
   * prefix so one document can hold the same file many times.
   */
  function logo(file, { height, style = '', className = '' }) {
    if (!logoFiles.has(file)) {
      throw new Error(`brand book: unknown logo file ${file}`);
    }

    if (!sources.has(file)) {
      sources.set(file, readFileSync(fromPackage(`logos/${file}.svg`), 'utf8').trim());
    }

    const svg = sources.get(file);
    const [, vbWidth, vbHeight] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
    const width = Math.round(((Number(vbWidth) * height) / Number(vbHeight)) * 100) / 100;
    const prefix = `u${(uses += 1)}-`;

    if (noLogo) {
      return `<span class="logo ${className}" style="${style};width:${width}px;height:${height}px"></span>`;
    }

    return svg
      .replace(/ width="[^"]+" height="[^"]+"/, ` width="${width}" height="${height}"`)
      .replace(
        '<svg ',
        `<svg class="logo ${className}" style="${style}" aria-label="Nevo SpecFlow" `,
      )
      .replace(/<title>[^<]*<\/title>/, '')
      .replaceAll('id="', `id="${prefix}`)
      .replaceAll('url(#', `url(#${prefix}`);
  }

  /** Width of a logo file drawn at `height`. */
  function logoWidth(file, height) {
    if (!sources.has(file)) {
      logo(file, { height });
    }

    const [, vbWidth, vbHeight] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(sources.get(file));

    return (Number(vbWidth) * height) / Number(vbHeight);
  }

  const hex = (id) => colours.hex(id);
  const name = (id) => colours.get(id).name;
  const ratio = (fg, bg) => formatRatio(contrastRatio(hex(fg), hex(bg)));

  const iconDir = brand.iconography.examples.readFrom.path;
  const icon = (iconName, { size = 24, colour, stroke = 2 }) => {
    const { elements } = readLucideIcon(iconDir, iconName);
    const body = elements
      .map(
        (element) =>
          `<${element.tag} ${Object.entries(element.attributes)
            .map(([key, value]) => `${key}="${h(value)}"`)
            .join(' ')}/>`,
      )
      .join('');

    return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${colour}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  };

  return { context, brand, colours, logo, logoWidth, hex, name, ratio, icon };
}
