// Ships dist/theme.css: the token-only entry a consumer's Tailwind build references.
//
// Vite would compile the @theme blocks into plain custom properties, which a consumer's Tailwind
// cannot read back, so src/theme.css is shipped as source with its own files inlined.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = await readFile(resolve(packageDirectory, 'src/theme.css'), 'utf8');
const parts = [];
let end = 0;

for (const match of source.matchAll(/^@import '(\.\/[^']+)';\n/gm)) {
  parts.push(
    source.slice(end, match.index),
    await readFile(resolve(packageDirectory, 'src', match[1]), 'utf8'),
  );
  end = match.index + match[0].length;
}

await writeFile(
  resolve(packageDirectory, 'dist/theme.css'),
  [...parts, source.slice(end)].join(''),
);
