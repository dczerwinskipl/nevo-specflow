// Renders a preview of the editorial brand book (cover directions and representative pages) as
// PNG files at 2x and one combined PDF. It writes outside the brand package and does not touch
// the shipped book, examples or markdown.
//
//   node tools/brand/preview-book.mjs [output-dir] [--only=<name,...>]
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createContext } from './build.mjs';
import { openRenderer } from './lib/render.mjs';
import { editorialPreview } from './book/editorial/preview.mjs';

const args = process.argv.slice(2);
const outDir = path.resolve(args.find((arg) => !arg.startsWith('--')) ?? 'brand-book-preview');
const only = args
  .find((arg) => arg.startsWith('--only='))
  ?.slice(7)
  .split(',');

const context = await createContext();
const { pages, documentFor, combined, size } = editorialPreview(context);
mkdirSync(outDir, { recursive: true });

const renderer = await openRenderer();
try {
  for (const entry of pages) {
    if (only && !only.some((name) => entry.name.includes(name))) {
      continue;
    }

    const png = await renderer.html(documentFor(entry), { ...size, scale: 2 });
    writeFileSync(path.join(outDir, `${entry.name}.png`), png);
    console.log(`wrote ${entry.name}.png`);
  }

  if (!only) {
    writeFileSync(path.join(outDir, 'preview.pdf'), await renderer.pdf(combined, size));
    console.log('wrote preview.pdf');
  }
} finally {
  await renderer.close();
}
