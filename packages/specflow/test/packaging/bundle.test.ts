// bundleProduct is the one place esbuild is used. Prove it: (1) injects the
// version via `--define`, (2) writes a node-executable ESM file with the
// shebang banner, (3) produces a self-contained file (a fixture importing a
// sibling module resolves without leaving anything to require at runtime).

import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { bundleProduct } from '../../packaging/bundle';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nevo-bundle-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('bundleProduct', () => {
  it('injects NEVO_SPECFLOW_VERSION_INJECTED and emits a runnable ESM file with a shebang', async () => {
    writeFileSync(join(dir, 'sibling.ts'), 'export const marker = () => "sibling-ok";\n');
    const uiSourceDir = join(dir, 'ui-dist');
    mkdirSync(uiSourceDir, { recursive: true });
    writeFileSync(join(uiSourceDir, 'index.html'), '<!doctype html><title>SpecFlow</title>\n');
    const definitionsSourceDir = join(dir, 'seed-definitions');
    mkdirSync(join(definitionsSourceDir, 'document-type'), { recursive: true });
    writeFileSync(
      join(definitionsSourceDir, 'document-type', 'overview.yaml'),
      'kind: document-type\n',
    );

    writeFileSync(
      join(dir, 'entry.ts'),
      [
        'import { marker } from "./sibling.js";',
        'declare const NEVO_SPECFLOW_VERSION_INJECTED: string;',
        'process.stdout.write(`${NEVO_SPECFLOW_VERSION_INJECTED} ${marker()}`);',
        '',
      ].join('\n'),
    );

    const { outfile, thirdPartyPackages } = await bundleProduct({
      entry: 'entry.ts',
      outfile: 'out/bundle.js',
      version: '9.9.9-test.1',
      cwd: dir,
      uiSourceDir,
      definitionsSourceDir,
    });

    expect(readFileSync(outfile, 'utf8').split('\n')[0]).toBe('#!/usr/bin/env node');
    expect(readFileSync(join(dir, 'out', 'ui', 'index.html'), 'utf8')).toContain('SpecFlow');
    // The seed files sit next to the bundle, as data.
    expect(
      readFileSync(join(dir, 'out', 'definitions', 'document-type', 'overview.yaml'), 'utf8'),
    ).toBe('kind: document-type\n');
    // The driver of the workstation's browser works from the copied files alone.
    const driver = createRequire(outfile)('./native/playwright-core/index.js') as {
      chromium: { name(): string };
    };
    expect(driver.chromium.name()).toBe('chromium');
    // The program that uses it starts from the output alone, and ends with its input.
    execFileSync('node', [join(dir, 'out', 'page-drawer.js')], { input: '' });
    expect(thirdPartyPackages.map(({ name }) => name)).toContain('playwright-core');
    const stdout = execFileSync('node', [outfile], { encoding: 'utf8' });
    // version was baked in, and the sibling module was bundled (not left as an import).
    expect(stdout).toBe('9.9.9-test.1 sibling-ok');
  });
});
