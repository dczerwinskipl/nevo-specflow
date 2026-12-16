import { lstat, open } from 'node:fs/promises';
import { join, posix } from 'node:path';

const MAX_NEVOIGNORE_BYTES = 64 * 1024;

/**
 * Built-in sensitive file and internal Runtime state exclusions.
 * These are always enforced and cannot be overridden by `.nevoignore` or agent configuration.
 * Note: `.nevo/local` is excluded (workstation-local state and auth), while legitimate project
 * files under `.nevo/` (such as `.nevo/specs/...` or `.nevo/agent-instructions.md`) remain readable.
 */
const BUILTIN_EXCLUSION_PATTERNS: readonly string[] = [
  '.env',
  '**/.env',
  '.env.*',
  '**/.env.*',
  '.git',
  '.git/**',
  '**/.git',
  '**/.git/**',
  'secrets.json',
  '**/secrets.json',
  '.npmrc',
  '**/.npmrc',
  '.netrc',
  '**/.netrc',
  'id_rsa',
  '**/id_rsa',
  'id_ed25519',
  '**/id_ed25519',
  '**/*.pem',
  '**/*.key',
  '**/*.pfx',
  '**/*.p12',
  '.nevo/local',
  '.nevo/local/**',
];

function normalizeForMatch(value: string, caseInsensitive: boolean): string {
  return caseInsensitive ? value.toLowerCase() : value;
}

function compileIgnorePattern(rawLine: string, caseInsensitive: boolean): string[] {
  const trimmed = rawLine.trim();
  if (trimmed === '' || trimmed.startsWith('#')) {
    return [];
  }

  // Project-specific rules may only add exclusions, never negate built-in exclusions.
  if (trimmed.startsWith('!')) {
    return [];
  }

  let pattern = trimmed.replaceAll('\\', '/');
  const anchored = pattern.startsWith('/');
  if (anchored) {
    pattern = pattern.slice(1);
  }

  const directoryOnly = pattern.endsWith('/');
  if (directoryOnly) {
    pattern = pattern.slice(0, -1);
  }

  if (pattern === '') {
    return [];
  }

  const normalized = normalizeForMatch(pattern, caseInsensitive);
  const hasSlash = normalized.includes('/');

  if (directoryOnly) {
    return anchored || hasSlash
      ? [normalized, `${normalized}/**`]
      : [normalized, `${normalized}/**`, `**/${normalized}`, `**/${normalized}/**`];
  }

  if (anchored || hasSlash) {
    return [normalized];
  }

  return [normalized, `**/${normalized}`];
}

export function isBuiltinExcluded(
  relativePosixPath: string,
  options: { caseInsensitive?: boolean } = {},
): boolean {
  const caseInsensitive = options.caseInsensitive ?? process.platform === 'win32';
  const target = normalizeForMatch(relativePosixPath, caseInsensitive);

  return BUILTIN_EXCLUSION_PATTERNS.some((pattern) =>
    posix.matchesGlob(target, normalizeForMatch(pattern, caseInsensitive)),
  );
}

export function parseNevoIgnore(
  content: string,
  options: { caseInsensitive?: boolean } = {},
): readonly string[] {
  const caseInsensitive = options.caseInsensitive ?? process.platform === 'win32';
  const patterns: string[] = [];

  for (const line of content.split(/\r?\n/)) {
    patterns.push(...compileIgnorePattern(line, caseInsensitive));
  }

  return patterns;
}

export async function loadNevoIgnorePatterns(
  physicalWorkspaceRoot: string,
  options: { caseInsensitive?: boolean } = {},
): Promise<readonly string[]> {
  const ignorePath = join(physicalWorkspaceRoot, '.nevoignore');
  let stat;
  try {
    stat = await lstat(ignorePath);
  } catch {
    return [];
  }

  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_NEVOIGNORE_BYTES) {
    return [];
  }

  const handle = await open(ignorePath, 'r');
  try {
    const fileStat = await handle.stat();
    if (!fileStat.isFile() || fileStat.size > MAX_NEVOIGNORE_BYTES) {
      return [];
    }

    const content = await handle.readFile({ encoding: 'utf8' });

    return parseNevoIgnore(content, options);
  } finally {
    await handle.close();
  }
}

export function isWorkspacePathExcluded(
  relativePosixPath: string,
  nevoIgnorePatterns: readonly string[],
  options: { caseInsensitive?: boolean } = {},
): boolean {
  if (isBuiltinExcluded(relativePosixPath, options)) {
    return true;
  }

  const caseInsensitive = options.caseInsensitive ?? process.platform === 'win32';
  const target = normalizeForMatch(relativePosixPath, caseInsensitive);

  return nevoIgnorePatterns.some((pattern) => posix.matchesGlob(target, pattern));
}
