// `@nevo/specflow dogfood` — build + pack the real distributable, install
// that tarball globally with pnpm, and smoke the installed `nevo-specflow`.

import { delimiter } from 'node:path';

import { run, StepFailedError } from './exec.ts';
import { packProduct, type PackResult } from './pack.ts';
import { findRepoRoot, repoPaths } from './paths.ts';
import { resolveProductVersion } from './version.ts';

export interface DogfoodResult extends PackResult {
  readonly globalBinDir: string;
  readonly checks: readonly string[];
}

export interface DogfoodInstallOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly log?: (line: string) => void;
  readonly pack?: typeof packProduct;
  readonly runCommand?: typeof run;
}

/** Replaces pre-release/build suffix with `alpha.YYYYMMDDHHmmss` for local dogfood builds. */
export function formatDogfoodVersion(baseVersion: string, now: Date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  const stamp =
    `${String(now.getFullYear())}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const core = baseVersion.split(/[+-]/u)[0]!;

  return `${core}-alpha.${stamp}`;
}

export async function dogfoodInstall(options: DogfoodInstallOptions = {}): Promise<DogfoodResult> {
  const log = options.log ?? (() => undefined);
  const pack = options.pack ?? packProduct;
  const runCommand = options.runCommand ?? run;
  const repoRoot = findRepoRoot(process.cwd());
  const dogfoodVersion = options.pack
    ? undefined
    : formatDogfoodVersion(
        resolveProductVersion({
          repoRoot,
          releaseBin: repoPaths(repoRoot).releaseBin,
          env: options.env,
        }),
      );

  const packed = await pack({
    env: options.env,
    log,
    ...(dogfoodVersion !== undefined ? { version: dogfoodVersion } : {}),
  });

  log(`installing globally: pnpm add -g ${packed.tarball}`);
  runCommand('pnpm', ['add', '-g', packed.tarball], { cwd: repoRoot, env: options.env });

  const globalBinDir = runCommand('pnpm', ['bin', '-g'], {
    cwd: repoRoot,
    env: options.env,
  });
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...options.env,
    PATH: `${globalBinDir}${delimiter}${process.env.PATH ?? ''}`,
  };

  const nevoSpecFlow = (args: string[]): string => runCommand('nevo-specflow', args, { env });
  const checks: string[] = [];

  const version = nevoSpecFlow(['--version']);
  if (version !== packed.version) {
    throw new StepFailedError(
      `installed \`nevo-specflow --version\` printed ${JSON.stringify(version)}, ` +
        `expected the packed version ${JSON.stringify(packed.version)}`,
    );
  }

  checks.push(`nevo-specflow --version -> ${version}`);

  const help = nevoSpecFlow(['--help']);
  for (const needle of ['nevo-specflow', 'start', 'auth']) {
    if (!help.includes(needle)) {
      throw new StepFailedError(
        `\`nevo-specflow --help\` is missing ${JSON.stringify(needle)}:\n${help}`,
      );
    }
  }

  checks.push('nevo-specflow --help -> ok');

  const startHelp = nevoSpecFlow(['start', '--help']);
  if (!/SpecFlow local server/iu.test(startHelp)) {
    throw new StepFailedError(
      `\`nevo-specflow start --help\` does not describe the local SpecFlow server:\n${startHelp}`,
    );
  }

  checks.push('nevo-specflow start --help -> ok');

  return { ...packed, globalBinDir, checks };
}
