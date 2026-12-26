import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { BundledThirdPartyPackage } from './bundle.ts';

/**
 * What `playwright-core` needs to drive an installed browser, and the notices of what is compiled into
 * it. Its trace viewer, recorder and browser downloads stay out: the product never uses them.
 */
const FILES = [
  'index.js',
  'package.json',
  'browsers.json',
  'lib/bootstrap.js',
  'lib/coreBundle.js',
  'lib/package.js',
  'lib/serverRegistry.js',
  'lib/serverRegistry.js.LICENSE',
  'lib/utilsBundle.js',
  'lib/utilsBundle.js.LICENSE',
  'LICENSE',
  'NOTICE',
  'ThirdPartyNotices.txt',
];

/** It reads files beside itself, so it travels as files and not inside the bundle. */
export function copyBrowserDriver(outputDir: string): BundledThirdPartyPackage {
  const require = createRequire(new URL('../../specflow-runtime/package.json', import.meta.url));
  const name = 'playwright-core';
  const root = dirname(require.resolve(`${name}/package.json`));
  const destination = join(outputDir, 'native', name);
  rmSync(destination, { recursive: true, force: true });
  for (const file of FILES) {
    const target = join(destination, file);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(root, file), target);
  }

  return { name, root };
}
