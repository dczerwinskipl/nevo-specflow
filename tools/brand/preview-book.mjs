// Renders every page of the brand book to PNG at 2x, for review outside the brand package. It
// writes nothing into the package; `pnpm brand:build` produces the shipped HTML and PDF.
//
//   node tools/brand/preview-book.mjs <output-dir> [--only=<page numbers, comma separated>]
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createContext } from './build.mjs';
import { packageFontFaces, page } from './book/editorial/kit.mjs';
import { bookPages } from './book/editorial/book.mjs';
import { editorialCss } from './book/editorial/style.mjs';
import { openRenderer } from './lib/render.mjs';
import { verifyScreenshots } from './stages/screenshots.mjs';

const args = process.argv.slice(2);
const outDir = path.resolve(args.find((arg) => !arg.startsWith('--')) ?? 'brand-book-pages');
const only = args
  .find((arg) => arg.startsWith('--only='))
  ?.slice(7)
  .split(',')
  .map(Number);

const context = await createContext();
context.screenshots = verifyScreenshots(context.brand);
const { kit, pages } = bookPages(context);
const css = editorialCss({ kit, fontFaces: packageFontFaces(context.brand) });
const documentFor = (html) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${css}html,body{background:none}</style></head><body>${html}</body></html>`;

mkdirSync(outDir, { recursive: true });
if (!only) {
  for (const file of readdirSync(outDir).filter((name) => name.endsWith('.png'))) {
    rmSync(path.join(outDir, file));
  }
}

const renderer = await openRenderer();
try {
  for (const [index, entry] of pages.entries()) {
    const number = index + 1;
    if (only && !only.includes(number)) {
      continue;
    }

    const png = await renderer.html(documentFor(entry.html), {
      width: page.width,
      height: page.height,
      scale: 2,
    });
    const name = `page-${String(number).padStart(2, '0')}.png`;
    writeFileSync(path.join(outDir, name), png);
    console.log(`wrote ${name}`);
  }
} finally {
  await renderer.close();
}
