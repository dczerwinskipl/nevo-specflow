import { access, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await readFile(resolve(packageDirectory, 'package.json'), 'utf8'));
const targets = Object.values(manifest.exports).flatMap((entry) =>
  typeof entry === 'string' ? [entry] : Object.values(entry),
);

for (const target of targets) {
  if (!target.startsWith('./dist/')) {
    throw new Error(`Package export must target dist: ${target}`);
  }

  await access(resolve(packageDirectory, target));
}

// The Nevo brand is its own entry: an application with another brand must not load it with the
// components, and the entry must still find its styles in the shared stylesheet.
async function modulesLoadedBy(entry, loaded = new Map()) {
  const file = resolve(packageDirectory, entry);
  if (!loaded.has(file)) {
    const source = await readFile(file, 'utf8');
    loaded.set(file, source);
    for (const [, specifier] of source.matchAll(/(?:from|import)\s*["'](\.[^"']+)["']/g)) {
      await modulesLoadedBy(resolve(dirname(file), specifier), loaded);
    }
  }

  return loaded;
}

const isBrandCode = (source) => source.includes('--nevo-mark-ribbon-start');
if ([...(await modulesLoadedBy('dist/index.js')).values()].some(isBrandCode)) {
  throw new Error('The main entry must not load the Nevo brand; it belongs to @nevo/ui/brand.');
}

const brandEntry = manifest.exports['./brand'].import;
if (![...(await modulesLoadedBy(brandEntry)).values()].some(isBrandCode)) {
  throw new Error('@nevo/ui/brand must contain the Nevo mark.');
}

const styles = await readFile(resolve(packageDirectory, 'dist/styles.css'), 'utf8');
if (!styles.startsWith("@import './fonts/inter.css';")) {
  throw new Error('dist/styles.css must import the shipped Inter @font-face rules first.');
}

// The slogan's letter spacing is used by the brand entry alone.
if (!styles.includes('letter-spacing:.34em')) {
  throw new Error('dist/styles.css must contain the styles of @nevo/ui/brand.');
}

if (/data:font\//.test(styles)) {
  throw new Error('Fonts must ship as files, not base64 data inside dist/styles.css.');
}

const fontCss = await readFile(resolve(packageDirectory, 'dist/fonts/inter.css'), 'utf8');
for (const [, file] of fontCss.matchAll(/url\('\.\/([^']+)'\)/g)) {
  await access(resolve(packageDirectory, 'dist/fonts', file));
}

if (!/font-display:\s*swap/.test(fontCss)) {
  throw new Error('Shipped Inter @font-face rules must use font-display: swap.');
}

await access(resolve(packageDirectory, 'dist/fonts/LICENSE'));

const theme = await readFile(resolve(packageDirectory, 'dist/theme.css'), 'utf8');
const themeImports = [...theme.matchAll(/@import '([^']+)'/g)].map((match) => match[1]);
if (themeImports.join() !== 'tailwindcss/theme.css' || !theme.includes('--spacing-control-')) {
  throw new Error(
    'dist/theme.css must inline the Nevo UI tokens after the Tailwind default theme.',
  );
}

if (manifest.dependencies?.react || manifest.dependencies?.['react-dom']) {
  throw new Error('React runtimes must remain peer dependencies of @nevo/ui.');
}

console.log(`Verified ${targets.length} packaged @nevo/ui export targets.`);
