// HTML helpers shared by the artwork, the wordmark sheet and the book: escaping, data URIs, the
// embedded Inter faces, and an image registry that inlines each file once per document.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fromRepo, productSources } from './paths.mjs';

export const escapeHtml = (text) =>
  String(text).replace(
    /[&<>"]/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char],
  );

const mimeTypes = { '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' };

export function dataUri(file, type = mimeTypes[path.extname(file)]) {
  if (!type) {
    throw new Error(`brand: no MIME type for ${file}`);
  }

  return `data:${type};base64,${readFileSync(file).toString('base64')}`;
}

/** @font-face rules for the Inter files the product ships, as data URIs. */
export function interFontFaces() {
  const dir = path.join(fromRepo(productSources.interPackage), 'files');

  return ['inter-latin-wght-normal.woff2', 'inter-latin-ext-wght-normal.woff2']
    .map(
      (file) =>
        `@font-face{font-family:'Inter';font-style:normal;font-weight:100 900;src:url(${dataUri(path.join(dir, file), 'font/woff2')}) format('woff2')}`,
    )
    .join('');
}

/**
 * Images referenced from artwork. `inline` returns the data URI in place (one-off documents);
 * `shared` returns a CSS variable and collects each file once, for documents that repeat images.
 */
export function createImages(mode) {
  const files = new Map();

  return {
    /** A CSS `background-image` value for a repository file. */
    css(relative) {
      if (mode === 'inline') {
        return `url(${dataUri(fromRepo(relative))})`;
      }

      if (!files.has(relative)) {
        files.set(relative, `--img-${files.size + 1}`);
      }

      return `var(${files.get(relative)})`;
    },
    /** `:root` declarations for the shared mode. */
    rootCss() {
      return [...files]
        .map(([relative, name]) => `${name}:url(${dataUri(fromRepo(relative))});`)
        .join('');
    },
  };
}

/** A standalone page that renders one artwork fragment at its own size. */
export function artworkDocument({ width, height, html }) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${interFontFaces()}html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden}</style></head><body>${html}</body></html>`;
}

/** Inline style attribute from an object (numbers become px, except unitless properties). */
const unitless = new Set(['opacity', 'font-weight', 'z-index', 'flex', 'flex-grow', 'line-height']);
export function style(properties) {
  return Object.entries(properties)
    .filter(([, value]) => value !== undefined && value !== null && value !== false)
    .map(
      ([key, value]) =>
        `${key}:${typeof value === 'number' && !unitless.has(key) ? `${value}px` : value}`,
    )
    .join(';');
}

/** `<tag style="…">content</tag>`. */
export const el = (tag, properties, content = '') =>
  `<${tag} style="${style(properties)}">${content}</${tag}>`;

/** Pixel size of a WebP file (VP8X, VP8L or VP8 header). */
export function webpSize(relative) {
  const data = readFileSync(fromRepo(relative));
  if (data.toString('ascii', 0, 4) !== 'RIFF' || data.toString('ascii', 8, 12) !== 'WEBP') {
    throw new Error(`brand: ${relative} is not a WebP file`);
  }

  const chunk = data.toString('ascii', 12, 16);
  if (chunk === 'VP8X') {
    return [1 + data.readUIntLE(24, 3), 1 + data.readUIntLE(27, 3)];
  }

  if (chunk === 'VP8L') {
    const bits = data.readUInt32LE(21);

    return [1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff)];
  }

  if (chunk === 'VP8 ') {
    return [data.readUInt16LE(26) & 0x3fff, data.readUInt16LE(28) & 0x3fff];
  }

  throw new Error(`brand: unknown WebP chunk ${chunk} in ${relative}`);
}
