import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Runs `run` with the arguments that make Git read `paths` from a file (NUL separated) and removes
 * the file afterwards: the command line is capped (about 32K on Windows). `--literal-pathspecs`
 * before the command keeps every entry a plain path.
 */
export async function withPathspecFile<T>(
  paths: readonly string[],
  run: (fileArguments: readonly string[]) => Promise<T>,
): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), 'nevo-paths-'));
  try {
    const file = join(directory, 'paths');
    await writeFile(file, paths.map((path) => path + '\0').join(''));

    return await run(['--pathspec-from-file=' + file, '--pathspec-file-nul']);
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
