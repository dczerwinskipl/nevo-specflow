import { createHash } from 'node:crypto';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';

import { currentClientRead } from '../../../git/client-read';
import { isBinaryContent } from '../../../specs/branch-update/markers';
import { isAbsent } from '../../../specs/document-rules/errno';
import { READ_OPEN_FLAGS } from '../../../specs/document-rules/verified-file';
import { isUnderLinkedFolder, readSymbolicLink } from '../../../specs/document-rules/working-file';

const CHUNK_BYTES = 64 * 1024;
const NEWLINE = 0x0a;

/** What a path of the checkout holds now. */
export type HeldNow =
  | { readonly state: 'absent' }
  /** A folder, a special file or a file that cannot be opened. */
  | { readonly state: 'no-file' }
  /** Behind a linked folder: not the checkout's, and never opened. */
  | { readonly state: 'elsewhere' }
  | { readonly state: 'link'; readonly content: string; readonly target: string }
  | {
      readonly state: 'file';
      /** The hash of its bytes. */
      readonly content: string;
      readonly bytes: number;
      readonly lines: number;
      /** By its first bytes, as Git tells it. */
      readonly binary: boolean;
      readonly executable: boolean;
    };

/**
 * Reads a path of the checkout as a stream; a symbolic link is read itself and never followed, nor is
 * a linked folder on the way. `folders`: as `known` of `isUnderLinkedFolder`.
 */
export async function readHeldNow(
  root: string,
  path: string,
  folders?: Map<string, Promise<boolean>>,
): Promise<HeldNow> {
  const absolute = join(root, path);
  try {
    if (await isUnderLinkedFolder(root, path, folders)) {
      return { state: 'elsewhere' };
    }

    const link = await readSymbolicLink(absolute);
    if (link) {
      return { state: 'link', content: link.sha256, target: link.target };
    }

    if (!(await lstat(absolute)).isFile()) {
      return { state: 'no-file' };
    }

    const handle = await open(absolute, READ_OPEN_FLAGS);
    try {
      const stat = await handle.stat();
      const hash = createHash('sha256');
      const buffer = Buffer.allocUnsafe(Math.max(1, Math.min(CHUNK_BYTES, stat.size)));
      let bytes = 0;
      let lines = 0;
      let last = NEWLINE;
      let binary = false;
      for (;;) {
        currentClientRead()?.throwIfLeft();
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
        if (bytesRead === 0) {
          break;
        }

        const chunk = buffer.subarray(0, bytesRead);
        hash.update(chunk);
        binary ||= bytes === 0 && isBinaryContent(chunk);
        for (let at = chunk.indexOf(NEWLINE); at >= 0; at = chunk.indexOf(NEWLINE, at + 1)) {
          lines += 1;
        }

        bytes += bytesRead;
        last = chunk[bytesRead - 1]!;
      }

      return {
        state: 'file',
        content: hash.digest('hex'),
        bytes,
        // A last line without its newline is a line.
        lines: last === NEWLINE ? lines : lines + 1,
        binary,
        executable: (stat.mode & 0o100) !== 0,
      };
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (isAbsent(error)) {
      return { state: 'absent' };
    }

    if (typeof (error as NodeJS.ErrnoException).code === 'string') {
      return { state: 'no-file' };
    }

    throw error;
  }
}

/** The hash of what a path holds, as the manifest names it; `undefined` without a file. */
export const contentOf = (held: HeldNow): string | undefined =>
  held.state === 'file' || held.state === 'link' ? held.content : undefined;
