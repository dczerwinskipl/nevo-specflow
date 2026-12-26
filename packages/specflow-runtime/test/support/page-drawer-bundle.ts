import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import type { TestProject } from 'vitest/node';

/** Bundles the program that draws pages as the product does, so tests run the sources they test. */
export default async function bundlePageDrawer(project: TestProject) {
  const directory = await mkdtemp(join(tmpdir(), 'nevo-page-drawer-'));
  const outfile = join(directory, 'page-drawer.mjs');
  const bundle = async () => {
    await build({
      entryPoints: [fileURLToPath(new URL('../../src/page-drawer.ts', import.meta.url))],
      outfile,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node24',
      packages: 'bundle',
      logLevel: 'silent',
    });
  };

  await bundle();
  process.env.NEVO_TEST_PAGE_DRAWER = outfile;
  project.onTestsRerun(bundle);

  return () => rm(directory, { recursive: true, force: true });
}
