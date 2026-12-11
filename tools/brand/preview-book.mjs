// Renders a preview of the editorial brand book (cover directions and representative pages) as
// PNG files at 2x and one combined PDF. It writes outside the brand package and does not touch
// the shipped book, examples or markdown.
//
//   node tools/brand/preview-book.mjs [output-dir] [--only=<name,...>] [--no-logo]
//     [--screenshot=<png>]
//
// --screenshot is a product screen captured at device scale 2 from the real app (1440 × 900 CSS
// px); the presentation page crops it onto its content slide. It is read at render time and never
// stored with the generator, so the preview never shows a stale screen.
//
// --no-logo draws every logo as an empty box: a test of whether the pages still read as the
// brand without it. Its output is for inspection only.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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

const screenshotPath = args.find((arg) => arg.startsWith('--screenshot='))?.slice(13);
const screenshot = screenshotPath && readScreenshot(screenshotPath);

const context = await createContext();
const { pages, documentFor, combined, size } = editorialPreview(context, {
  noLogo: args.includes('--no-logo'),
  screenshot,
});
mkdirSync(outDir, { recursive: true });
if (!only) {
  // A full run owns the directory: remove PNG and PDF files left from earlier page sets.
  for (const file of readdirSync(outDir).filter((name) => /\.(png|pdf)$/.test(name))) {
    rmSync(path.join(outDir, file));
  }
}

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

/** A PNG captured at device scale 2, as a data URI with its size in CSS px. */
function readScreenshot(file) {
  const png = readFileSync(path.resolve(file));

  return {
    uri: `data:image/png;base64,${png.toString('base64')}`,
    width: png.readUInt32BE(16) / 2,
    height: png.readUInt32BE(20) / 2,
  };
}
