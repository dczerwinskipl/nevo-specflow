// Outlines the wordmark candidates listed in brand.json (logo.wordmark) into the small SVG path
// files under source/wordmarks/. Run it only when a candidate changes; the build itself never needs
// font files. The outliner (fontkit) and the candidate fonts are NOT repository dependencies:
// install them in a scratch directory outside the repository and pass that directory:
//
//   npm install --prefix <scratch> fontkit@3 @fontsource-variable/nunito \
//     @fontsource/m-plus-rounded-1c @fontsource/baloo-2
//   node tools/brand/outline-wordmarks.mjs --fonts <scratch>
//
// Inter comes from the repository's own @fontsource-variable/inter (the product font).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { loadBrand } from './lib/brand.mjs';
import { fromPackage, fromRepo, productSources } from './lib/paths.mjs';

const fontsIndex = process.argv.indexOf('--fonts');
if (fontsIndex < 0 || !process.argv[fontsIndex + 1]) {
  throw new Error('usage: node tools/brand/outline-wordmarks.mjs --fonts <scratch dir>');
}

const scratch = path.resolve(process.argv[fontsIndex + 1]);
const require = createRequire(path.join(scratch, 'package.json'));
const fontkit = require('fontkit');
const packageJson = (dir) => JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
const fontkitVersion = packageJson(path.join(scratch, 'node_modules', 'fontkit')).version;

function packageDirOf(name) {
  const scratchDir = path.join(scratch, 'node_modules', ...name.split('/'));
  if (existsSync(scratchDir)) {
    return scratchDir;
  }

  if (name === '@fontsource-variable/inter') {
    return fromRepo(productSources.interPackage);
  }

  throw new Error(`Font package ${name} is not installed in ${scratch}`);
}

const round = (value) => Math.round(value * 100) / 100;
const commandLetters = {
  moveTo: 'M',
  lineTo: 'L',
  quadraticCurveTo: 'Q',
  bezierCurveTo: 'C',
  closePath: 'Z',
};

function outline(candidate, text) {
  const dir = packageDirOf(candidate.font.package);
  let font = fontkit.openSync(path.join(dir, ...candidate.font.file.split('/')));
  if (candidate.font.variableAxis) {
    font = font.getVariation({ wght: candidate.weight });
  }

  const scale = 100 / font.unitsPerEm;
  const run = font.layout(text);
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  let pen = 0;
  let d = '';
  run.glyphs.forEach((glyph, index) => {
    const position = run.positions[index];
    for (const { command, args } of glyph.path.commands) {
      const points = [];
      for (let k = 0; k < args.length; k += 2) {
        const x = round((pen + position.xOffset + args[k]) * scale);
        const y = round(-(position.yOffset + args[k + 1]) * scale);
        points.push(x, y);
        bounds.minX = Math.min(bounds.minX, x);
        bounds.maxX = Math.max(bounds.maxX, x);
        bounds.minY = Math.min(bounds.minY, y);
        bounds.maxY = Math.max(bounds.maxY, y);
      }

      d += commandLetters[command] + points.join(' ');
    }

    pen += position.xAdvance;
  });
  const glyphTop = (codePoint) => round(font.glyphForCodePoint(codePoint).bbox.maxY * scale);

  return {
    d,
    bounds,
    metrics: {
      advance: round(pen * scale),
      xHeight: glyphTop(0x78),
      capHeight: glyphTop(0x48),
      space: round(font.layout(' ').advanceWidth * scale),
    },
    version: packageJson(dir).version,
  };
}

const brand = loadBrand();
const { wordmark } = brand.logo;
const jobs = [
  ...wordmark.candidates.map((candidate) => ({ candidate, text: 'nevo' })),
  ...wordmark.productWord.candidates.map((candidate) => ({
    candidate,
    text: wordmark.productWord.text,
  })),
];
for (const { candidate, text } of jobs) {
  const { d, bounds, metrics, version } = outline(candidate, text);
  const viewBox = [bounds.minX, bounds.minY, bounds.maxX - bounds.minX, bounds.maxY - bounds.minY]
    .map(round)
    .join(' ');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" data-text="${text}" data-font-size="100" data-advance="${metrics.advance}" data-x-height="${metrics.xHeight}" data-cap-height="${metrics.capHeight}" data-space="${metrics.space}">
<!--
  Wordmark candidate ${candidate.id}: "${text}" outlined from ${candidate.family} ${candidate.weight}${candidate.font.variableAxis ? ' (instance of the variable wght axis)' : ''}.
  Font: ${candidate.font.package}@${version}, ${candidate.font.file}. Licence: ${candidate.licence} (outlined artwork may be distributed).
  Outlined by tools/brand/outline-wordmarks.mjs with fontkit ${fontkitVersion} (default layout features, kerning on).
  Units: font-size 100 (1 unit = 1/100 em), baseline at y = 0, y grows downward.
  Metrics: advance ${metrics.advance}, x-height ${metrics.xHeight}, cap height ${metrics.capHeight}, space ${metrics.space}.
-->
<path d="${d}"/>
</svg>
`;
  writeFileSync(fromPackage(`${wordmark.sourceDir}/${candidate.file}`), svg);
  console.log(`${candidate.file}: advance ${metrics.advance}, x-height ${metrics.xHeight}`);
}
