import { lstat, open, type FileHandle } from 'node:fs/promises';
import { join, posix } from 'node:path';

export const MAX_NEVOIGNORE_BYTES = 64 * 1024;

const BUILTIN_EXACT_FILENAMES = new Set([
  'secrets.json',
  '.npmrc',
  '.netrc',
  'id_rsa',
  'id_ed25519',
]);

const BUILTIN_SUFFIXES = ['.pem', '.key', '.pfx', '.p12'] as const;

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

/**
 * Checks built-in sensitive file and internal Runtime state exclusions using segment/name checks
 * rather than globbing, so hidden parent directories (e.g. `.hidden/.env`, `.hidden/server.pem`)
 * are never skipped.
 */
export function isBuiltinExcluded(
  relativePosixPath: string,
  options: { caseInsensitive?: boolean } = {},
): boolean {
  const caseInsensitive = options.caseInsensitive ?? process.platform === 'win32';
  const target = normalizeForMatch(relativePosixPath, caseInsensitive);
  const segments = target.split('/').filter((s) => s.length > 0);
  if (segments.length === 0) {
    return false;
  }

  const isNevoLocalScratch =
    target === '.nevo/local/scratch' || target.startsWith('.nevo/local/scratch/');
  if (!isNevoLocalScratch && (target === '.nevo/local' || target.startsWith('.nevo/local/'))) {
    return true;
  }

  for (const segment of segments) {
    if (segment === '.git' || segment === '.env' || segment.startsWith('.env.')) {
      return true;
    }
  }

  const base = segments.at(-1)!;
  if (BUILTIN_EXACT_FILENAMES.has(base)) {
    return true;
  }

  return BUILTIN_SUFFIXES.some((suffix) => base.endsWith(suffix));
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

async function readBoundedUtf8(handle: FileHandle, maxBytes: number): Promise<string | undefined> {
  const chunk = Buffer.allocUnsafe(Math.min(16 * 1024, maxBytes + 1));
  const chunks: Buffer[] = [];
  let total = 0;

  while (true) {
    const remaining = maxBytes + 1 - total;
    const toRead = Math.min(chunk.length, remaining);
    const { bytesRead } = await handle.read(chunk, 0, toRead, total);
    if (bytesRead === 0) {
      break;
    }

    total += bytesRead;
    if (total > maxBytes) {
      return undefined;
    }

    chunks.push(Buffer.from(chunk.subarray(0, bytesRead)));
  }

  return Buffer.concat(chunks, total).toString('utf8');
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

    const content = await readBoundedUtf8(handle, MAX_NEVOIGNORE_BYTES);
    if (content === undefined) {
      return [];
    }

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
