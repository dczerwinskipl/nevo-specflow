import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import type { TestProject } from 'vitest/node';

/**
 * Bundles the Session worker once per run, as the product does, so a Worker of a test loads one
 * JavaScript file (`src/session-worker.ts` reads the variable).
 *
 * Loading the raw sources instead lets Node strip the types of every file with its WebAssembly
 * compiler, again in each Worker. Past about 32 files a Worker calls one import of that compiler
 * more than 1000 times, V8 compiles a wrapper shared by the whole process, and the Workers that
 * tests start and stop hit a double free in V8 13.6 that kills the test process:
 * https://github.com/nodejs/node/issues/66366 (open for every Node 24 up to 24.24.0).
 */
export default async function bundleSessionWorker(project: TestProject) {
  const directory = await mkdtemp(join(tmpdir(), 'nevo-session-worker-'));
  const outfile = join(directory, 'session-worker.mjs');
  const bundle = async () => {
    await build({
      entryPoints: [fileURLToPath(new URL('../../src/session-worker.ts', import.meta.url))],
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
  process.env.NEVO_TEST_SESSION_WORKER = pathToFileURL(outfile).href;
  project.onTestsRerun(bundle);

  return () => rm(directory, { recursive: true, force: true });
}
