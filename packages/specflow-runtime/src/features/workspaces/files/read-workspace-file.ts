import { constants } from 'node:fs';
import { lstat, open, realpath, type FileHandle } from 'node:fs/promises';
import { basename, isAbsolute, join, posix, resolve, win32 } from 'node:path';
import type {
  WorkspaceFileContent,
  WorkspaceFileErrorCode,
} from '@nevo/specflow-contracts/workspaces';
import { isWorkspacePathExcluded, loadNevoIgnorePatterns } from './exclusions';
import { classifyFileByName, isLikelyUtf8Text, validateImageMagicBytes } from './media-types';

export const MAX_TEXT_PREVIEW_BYTES = 1024 * 1024; // 1 MiB
export const MAX_IMAGE_PREVIEW_BYTES = 10 * 1024 * 1024; // 10 MiB
export const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024; // 25 MiB

const WINDOWS_RESERVED_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
]);

/** What exactly was refused; one `code` covers several. */
export type WorkspaceFileRefusal =
  | 'invalid-path'
  | 'outside'
  | 'excluded'
  | 'link'
  | 'not-a-file'
  | 'too-large'
  | 'not-found'
  | 'unreadable';

export interface WorkspaceFileReadFailure {
  readonly ok: false;
  readonly code: WorkspaceFileErrorCode;
  readonly reason: WorkspaceFileRefusal;
  readonly message: string;
}

export type WorkspaceFilePreviewResult =
  { readonly ok: true; readonly file: WorkspaceFileContent } | WorkspaceFileReadFailure;

export type WorkspaceFileRawResult =
  | {
      readonly ok: true;
      readonly relativePath: string;
      readonly name: string;
      readonly mediaType: string;
      readonly size: number;
      readonly isValidatedImage: boolean;
      readonly data: Buffer;
    }
  | WorkspaceFileReadFailure;

export interface WorkspaceFileOptions {
  readonly platform?: NodeJS.Platform;
}

function isInsideRoot(root: string, candidate: string, platform: NodeJS.Platform): boolean {
  const pathImpl = platform === 'win32' ? win32 : posix;
  const normalizedRoot = platform === 'win32' ? root.toLowerCase() : root;
  const normalizedCandidate = platform === 'win32' ? candidate.toLowerCase() : candidate;
  const rel = pathImpl.relative(normalizedRoot, normalizedCandidate);

  return rel !== '' && !rel.startsWith('..') && !pathImpl.isAbsolute(rel);
}

function relativePosixFromRoot(root: string, candidate: string, platform: NodeJS.Platform): string {
  const pathImpl = platform === 'win32' ? win32 : posix;

  return pathImpl.relative(root, candidate).replaceAll('\\', '/');
}

function normalizeCandidateInput(rawPath: string): string | undefined {
  let trimmed = rawPath.trim();
  if (trimmed === '' || trimmed.includes('\0')) {
    return undefined;
  }

  if (trimmed.startsWith('file://')) {
    try {
      const url = new URL(trimmed);
      if (url.protocol !== 'file:') {
        return undefined;
      }

      trimmed = decodeURIComponent(url.pathname);
      if (/^\/[a-zA-Z]:\//.test(trimmed)) {
        trimmed = trimmed.slice(1);
      }
    } catch {
      return undefined;
    }
  }

  return trimmed;
}

function hasUnsafeSegment(segments: readonly string[], platform: NodeJS.Platform): boolean {
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') {
      return true;
    }

    // Reject Windows Alternate Data Streams (e.g. file.txt:stream or file.txt:$DATA) and
    // colon characters in relative path segments.
    if (segment.includes(':')) {
      return true;
    }

    if (platform === 'win32') {
      const base = segment.split('.')[0]?.toLowerCase() ?? '';
      if (WINDOWS_RESERVED_NAMES.has(base) || segment.endsWith(' ') || segment.endsWith('.')) {
        return true;
      }
    }
  }

  return false;
}

function resolveRelativePosixPath(
  workspaceRoot: string,
  physicalRoot: string,
  rawPath: string,
  platform: NodeJS.Platform,
): { ok: true; relativePosixPath: string } | WorkspaceFileReadFailure {
  const normalizedInput = normalizeCandidateInput(rawPath);
  if (normalizedInput === undefined) {
    return {
      ok: false,
      code: 'WORKSPACE_FILE_INVALID_PATH',
      reason: 'invalid-path',
      message: 'Invalid file path.',
    };
  }

  const slashNormalized = normalizedInput.replaceAll('\\', '/');
  // Reject UNC paths and drive-relative paths like C:foo.ts
  if (slashNormalized.startsWith('//') || /^[a-zA-Z]:[^/]/.test(slashNormalized)) {
    return {
      ok: false,
      code: 'WORKSPACE_FILE_ACCESS_DENIED',
      reason: 'outside',
      message: 'File path is outside the workspace.',
    };
  }

  const looksAbsolute =
    slashNormalized.startsWith('/') ||
    /^[a-zA-Z]:\//.test(slashNormalized) ||
    isAbsolute(normalizedInput);

  let relPosix: string;
  if (looksAbsolute) {
    const pathImpl = platform === 'win32' ? win32 : posix;
    const candidateResolved = pathImpl.resolve(normalizedInput);
    const matchesRegistered = isInsideRoot(workspaceRoot, candidateResolved, platform);
    const matchesPhysical = isInsideRoot(physicalRoot, candidateResolved, platform);
    if (!matchesRegistered && !matchesPhysical) {
      return {
        ok: false,
        code: 'WORKSPACE_FILE_ACCESS_DENIED',
        reason: 'outside',
        message: 'File path is outside the workspace.',
      };
    }

    const baseRoot = matchesPhysical ? physicalRoot : workspaceRoot;
    const rawRel = pathImpl.relative(
      platform === 'win32' ? baseRoot.toLowerCase() : baseRoot,
      platform === 'win32' ? candidateResolved.toLowerCase() : candidateResolved,
    );
    const originalRel = pathImpl.relative(baseRoot, candidateResolved);
    if (
      rawRel === '' ||
      rawRel.startsWith('..') ||
      pathImpl.isAbsolute(rawRel) ||
      originalRel.startsWith('..')
    ) {
      return {
        ok: false,
        code: 'WORKSPACE_FILE_ACCESS_DENIED',
        reason: 'outside',
        message: 'File path is outside the workspace.',
      };
    }

    relPosix = originalRel.replaceAll('\\', '/');
  } else {
    relPosix = slashNormalized.replace(/^\/+/, '');
    if (relPosix.startsWith('./')) {
      relPosix = relPosix.slice(2);
    }
  }

  const segments = relPosix.split('/').filter((s) => s !== '.');
  if (segments.length === 0 || hasUnsafeSegment(segments, platform)) {
    return {
      ok: false,
      code: segments.includes('..')
        ? 'WORKSPACE_FILE_ACCESS_DENIED'
        : 'WORKSPACE_FILE_INVALID_PATH',
      reason: segments.includes('..') ? 'outside' : 'invalid-path',
      message: segments.includes('..')
        ? 'Path traversal outside the workspace is not allowed.'
        : 'Invalid file path.',
    };
  }

  return { ok: true, relativePosixPath: segments.join('/') };
}

/**
 * Reads at most `maxBytes` from an open handle. If the file contains (or grows to) more than
 * `maxBytes`, stops immediately and returns `{ ok: false, tooLarge: true }` without buffering
 * unbounded data into memory.
 */
async function readBounded(
  handle: FileHandle,
  maxBytes: number,
): Promise<
  { readonly ok: true; readonly data: Buffer } | { readonly ok: false; readonly tooLarge: true }
> {
  const chunkSize = Math.min(64 * 1024, maxBytes + 1);
  const chunk = Buffer.allocUnsafe(chunkSize);
  const chunks: Buffer[] = [];
  let total = 0;

  while (true) {
    const remaining = maxBytes + 1 - total;
    const toRead = Math.min(chunkSize, remaining);
    const { bytesRead } = await handle.read(chunk, 0, toRead, total);
    if (bytesRead === 0) {
      break;
    }

    total += bytesRead;
    if (total > maxBytes) {
      return { ok: false, tooLarge: true };
    }

    chunks.push(Buffer.from(chunk.subarray(0, bytesRead)));
  }

  return { ok: true, data: Buffer.concat(chunks, total) };
}

/**
 * Opens a regular workspace file after validating boundary containment, exclusions, and symlinks/
 * junctions.
 *
 * Security note on TOCTOU: Node.js does not expose `openat2` / `O_PATH` dirfd traversal. We
 * mitigate path-replacement races by walking every segment with `lstat`, opening with
 * `O_RDONLY | O_NOFOLLOW`, and verifying that the opened file descriptor's `(dev, ino)` matches
 * `lstat(targetPath)` and `realpath(targetPath)` remains inside `physicalRoot` and passes
 * canonical-path exclusions.
 */
async function openValidatedRegularFile(
  workspaceRoot: string,
  rawPath: string,
  options: WorkspaceFileOptions = {},
): Promise<
  | {
      ok: true;
      handle: FileHandle;
      size: number;
      relativePath: string;
      name: string;
    }
  | WorkspaceFileReadFailure
> {
  const platform = options.platform ?? process.platform;
  const caseInsensitive = platform === 'win32';

  let physicalRoot: string;
  try {
    const rootStat = await lstat(workspaceRoot);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
      return {
        ok: false,
        code: 'WORKSPACE_UNAVAILABLE',
        reason: 'unreadable',
        message: 'The workspace root is unavailable.',
      };
    }

    physicalRoot = await realpath(workspaceRoot);
  } catch {
    return {
      ok: false,
      code: 'WORKSPACE_UNAVAILABLE',
      reason: 'unreadable',
      message: 'The workspace root is unavailable.',
    };
  }

  const resolvedRel = resolveRelativePosixPath(workspaceRoot, physicalRoot, rawPath, platform);
  if (!resolvedRel.ok) {
    return resolvedRel;
  }

  const { relativePosixPath } = resolvedRel;
  const nevoIgnorePatterns = await loadNevoIgnorePatterns(physicalRoot, { caseInsensitive });
  if (isWorkspacePathExcluded(relativePosixPath, nevoIgnorePatterns, { caseInsensitive })) {
    return {
      ok: false,
      code: 'WORKSPACE_FILE_ACCESS_DENIED',
      reason: 'excluded',
      message: 'Access to this file is denied.',
    };
  }

  const segments = relativePosixPath.split('/');
  let current = physicalRoot;
  for (let i = 0; i < segments.length; i++) {
    current = join(current, segments[i]!);
    let entryStat;
    try {
      entryStat = await lstat(current);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return {
          ok: false,
          code: 'WORKSPACE_FILE_NOT_FOUND',
          reason: 'not-found',
          message: 'The requested file does not exist.',
        };
      }

      return {
        ok: false,
        code: 'WORKSPACE_FILE_ACCESS_DENIED',
        reason: 'unreadable',
        message: 'Access to this file is denied.',
      };
    }

    if (entryStat.isSymbolicLink()) {
      return {
        ok: false,
        code: 'WORKSPACE_FILE_ACCESS_DENIED',
        reason: 'link',
        message: 'Symbolic links and junctions cannot be accessed.',
      };
    }

    const isLast = i === segments.length - 1;
    if (!isLast && !entryStat.isDirectory()) {
      return {
        ok: false,
        code: 'WORKSPACE_FILE_NOT_FOUND',
        reason: 'not-found',
        message: 'The requested file does not exist.',
      };
    }

    if (isLast && !entryStat.isFile()) {
      return {
        ok: false,
        code: 'WORKSPACE_FILE_ACCESS_DENIED',
        reason: 'not-a-file',
        message: 'Only regular files can be opened.',
      };
    }
  }

  const targetPath = resolve(physicalRoot, ...segments);
  const noFollow = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;
  let handle: FileHandle;
  try {
    handle = await open(targetPath, constants.O_RDONLY | noFollow);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return {
        ok: false,
        code: 'WORKSPACE_FILE_NOT_FOUND',
        reason: 'not-found',
        message: 'The requested file does not exist.',
      };
    }

    return {
      ok: false,
      code: 'WORKSPACE_FILE_ACCESS_DENIED',
      reason: 'unreadable',
      message: 'Access to this file is denied.',
    };
  }

  try {
    const [fdStat, pathStat, actualRealPath] = await Promise.all([
      handle.stat(),
      lstat(targetPath),
      realpath(targetPath),
    ]);

    if (
      !fdStat.isFile() ||
      pathStat.isSymbolicLink() ||
      fdStat.dev !== pathStat.dev ||
      fdStat.ino !== pathStat.ino
    ) {
      await handle.close();

      return {
        ok: false,
        code: 'WORKSPACE_FILE_ACCESS_DENIED',
        reason: 'unreadable',
        message: 'Access to this file is denied.',
      };
    }

    if (!isInsideRoot(physicalRoot, actualRealPath, platform)) {
      await handle.close();

      return {
        ok: false,
        code: 'WORKSPACE_FILE_ACCESS_DENIED',
        reason: 'outside',
        message: 'Access to this file is denied.',
      };
    }

    // Re-check exclusions against the canonical relative path (catches Windows 8.3 aliases or
    // casing differences).
    const canonicalRelativePath = relativePosixFromRoot(physicalRoot, actualRealPath, platform);
    if (isWorkspacePathExcluded(canonicalRelativePath, nevoIgnorePatterns, { caseInsensitive })) {
      await handle.close();

      return {
        ok: false,
        code: 'WORKSPACE_FILE_ACCESS_DENIED',
        reason: 'excluded',
        message: 'Access to this file is denied.',
      };
    }

    return {
      ok: true,
      handle,
      size: fdStat.size,
      relativePath: canonicalRelativePath,
      name: basename(canonicalRelativePath),
    };
  } catch {
    await handle.close().catch(() => undefined);

    return {
      ok: false,
      code: 'WORKSPACE_FILE_ACCESS_DENIED',
      reason: 'unreadable',
      message: 'Access to this file is denied.',
    };
  }
}

export async function readWorkspaceFilePreview(
  workspaceRoot: string,
  rawPath: string,
  options: WorkspaceFileOptions = {},
): Promise<WorkspaceFilePreviewResult> {
  const opened = await openValidatedRegularFile(workspaceRoot, rawPath, options);
  if (!opened.ok) {
    return opened;
  }

  const { handle, size, relativePath, name } = opened;
  try {
    const classified = classifyFileByName(name);

    if (classified.kind === 'image') {
      if (size > MAX_IMAGE_PREVIEW_BYTES) {
        return {
          ok: true,
          file: {
            relativePath,
            name,
            kind: 'image',
            mediaType: classified.mediaType,
            size,
            tooLarge: true,
          },
        };
      }

      const headerBuf = Buffer.alloc(Math.min(16, size));
      if (headerBuf.length > 0) {
        await handle.read(headerBuf, 0, headerBuf.length, 0);
      }

      if (!validateImageMagicBytes(headerBuf, classified.extension)) {
        return {
          ok: true,
          file: {
            relativePath,
            name,
            kind: 'binary',
            mediaType: 'application/octet-stream',
            size,
            tooLarge: false,
          },
        };
      }

      return {
        ok: true,
        file: {
          relativePath,
          name,
          kind: 'image',
          mediaType: classified.mediaType,
          size,
          tooLarge: false,
        },
      };
    }

    if (classified.kind === 'binary') {
      const sampleSize = Math.min(8192, size);
      const sample = Buffer.alloc(sampleSize);
      if (sampleSize > 0) {
        await handle.read(sample, 0, sampleSize, 0);
      }

      if (sampleSize === 0 || isLikelyUtf8Text(sample)) {
        if (size > MAX_TEXT_PREVIEW_BYTES) {
          return {
            ok: true,
            file: {
              relativePath,
              name,
              kind: 'text',
              mediaType: 'text/plain',
              size,
              tooLarge: true,
            },
          };
        }

        const bounded = await readBounded(handle, MAX_TEXT_PREVIEW_BYTES);
        if (!bounded.ok) {
          return {
            ok: true,
            file: {
              relativePath,
              name,
              kind: 'text',
              mediaType: 'text/plain',
              size: MAX_TEXT_PREVIEW_BYTES + 1,
              tooLarge: true,
            },
          };
        }

        if (isLikelyUtf8Text(bounded.data)) {
          return {
            ok: true,
            file: {
              relativePath,
              name,
              kind: 'text',
              mediaType: 'text/plain',
              size: bounded.data.length,
              tooLarge: false,
              text: bounded.data.toString('utf8'),
            },
          };
        }
      }

      return {
        ok: true,
        file: {
          relativePath,
          name,
          kind: 'binary',
          mediaType: 'application/octet-stream',
          size,
          tooLarge: false,
        },
      };
    }

    if (size > MAX_TEXT_PREVIEW_BYTES) {
      return {
        ok: true,
        file: {
          relativePath,
          name,
          kind: 'text',
          mediaType: classified.mediaType,
          size,
          tooLarge: true,
        },
      };
    }

    const bounded = await readBounded(handle, MAX_TEXT_PREVIEW_BYTES);
    if (!bounded.ok) {
      return {
        ok: true,
        file: {
          relativePath,
          name,
          kind: 'text',
          mediaType: classified.mediaType,
          size: MAX_TEXT_PREVIEW_BYTES + 1,
          tooLarge: true,
        },
      };
    }

    return {
      ok: true,
      file: {
        relativePath,
        name,
        kind: 'text',
        mediaType: classified.mediaType,
        size: bounded.data.length,
        tooLarge: false,
        text: bounded.data.toString('utf8'),
      },
    };
  } finally {
    await handle.close();
  }
}

export async function readWorkspaceFileRaw(
  workspaceRoot: string,
  rawPath: string,
  options: WorkspaceFileOptions = {},
): Promise<WorkspaceFileRawResult> {
  const opened = await openValidatedRegularFile(workspaceRoot, rawPath, options);
  if (!opened.ok) {
    return opened;
  }

  const { handle, relativePath, name, size } = opened;
  try {
    if (size > MAX_DOWNLOAD_BYTES) {
      return {
        ok: false,
        code: 'WORKSPACE_FILE_TOO_LARGE',
        reason: 'too-large',
        message: 'The file exceeds the maximum download size.',
      };
    }

    const bounded = await readBounded(handle, MAX_DOWNLOAD_BYTES);
    if (!bounded.ok) {
      return {
        ok: false,
        code: 'WORKSPACE_FILE_TOO_LARGE',
        reason: 'too-large',
        message: 'The file exceeds the maximum download size.',
      };
    }

    const classified = classifyFileByName(name);
    const isValidatedImage =
      classified.kind === 'image' && validateImageMagicBytes(bounded.data, classified.extension);

    return {
      ok: true,
      relativePath,
      name,
      mediaType: isValidatedImage ? classified.mediaType : 'application/octet-stream',
      size: bounded.data.length,
      isValidatedImage,
      data: bounded.data,
    };
  } finally {
    await handle.close();
  }
}
