import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { build } from 'tsdown';
import { afterEach, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
let fixture: string | undefined;

afterEach(() => {
  if (fixture) {
    rmSync(fixture, { recursive: true, force: true });
    fixture = undefined;
  }
});

/**
 * Rolldown may load a module through an import before it has resolved the same module as an entry.
 * The build then shipped `extra.js` without `extra.d.ts`, at random. The plugin here only makes that
 * order certain; the patch of `rolldown-plugin-dts` in `patches/` keeps the declaration
 * (https://github.com/sxzz/rolldown-plugin-dts/issues/419).
 */
it('declares an entry that another entry imports before the entry itself is resolved', async () => {
  fixture = mkdtempSync(join(repoRoot, '.tmp-declaration-entries-'));
  mkdirSync(join(fixture, 'src'));
  writeFileSync(
    join(fixture, 'package.json'),
    '{ "name": "@nevo/test-entries", "type": "module" }',
  );
  writeFileSync(
    join(fixture, 'tsconfig.json'),
    '{ "extends": "../tsconfig.package-neutral.json", "include": ["src/**/*.ts"] }',
  );
  writeFileSync(join(fixture, 'src', 'index.ts'), "export { extra } from './extra';\n");
  writeFileSync(join(fixture, 'src', 'extra.ts'), 'export const extra: number = 2;\n');

  let importedFirst = false;
  const transformed = Promise.withResolvers<boolean>();

  // The options that decide about declarations are those of `tools/build-package.mjs`.
  await build({
    config: false,
    cwd: fixture,
    entry: { index: join(fixture, 'src', 'index.ts'), extra: join(fixture, 'src', 'extra.ts') },
    root: 'src',
    outDir: 'dist',
    format: 'esm',
    platform: 'neutral',
    fixedExtension: false,
    dts: { resolver: 'tsc', sourcemap: false },
    report: false,
    logLevel: 'silent',
    tsconfig: 'tsconfig.json',
    plugins: [
      {
        name: 'hold-entry-until-imported',
        resolveId: {
          order: 'pre',
          async handler(source, importer, { isEntry }) {
            if (!importer && isEntry && source.endsWith('extra.ts')) {
              // Without an import before the entry this order is gone: let the build end and fail below.
              importedFirst = await Promise.race([transformed.promise, setTimeout(2000, false)]);
            }

            return null;
          },
        },
        transform: {
          order: 'post',
          handler(_code, id) {
            if (id.endsWith('extra.ts')) {
              transformed.resolve(true);
            }
          },
        },
      },
    ],
  });

  expect(importedFirst).toBe(true);
  expect(readdirSync(join(fixture, 'dist')).sort()).toEqual([
    'extra.d.ts',
    'extra.js',
    'index.d.ts',
    'index.js',
  ]);
}, 30_000);
