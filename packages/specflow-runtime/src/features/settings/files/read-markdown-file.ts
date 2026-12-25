import type { SettingsFileRefusal } from '@nevo/specflow-contracts/settings';
import type {
  WorkspaceFileContent,
  WorkspaceFileErrorCode,
} from '@nevo/specflow-contracts/workspaces';

import { readWorkspaceFilePreview } from '../../workspaces';

export type MarkdownFileResult =
  | { readonly ok: true; readonly file: WorkspaceFileContent & { readonly text: string } }
  | {
      readonly ok: false;
      readonly code: WorkspaceFileErrorCode;
      readonly reason: SettingsFileRefusal;
      readonly message: string;
    };

/** An absolute path, of any system, or a URL (`file:`). */
const ABSOLUTE = /^\s*(?:[/\\]|[a-z][a-z0-9+.-]*:)/iu;

const isLocal = (path: string): boolean => /^\.nevo\/local(?:\/|$)/iu.test(path);

/**
 * A Markdown file of the project folder as it is now, under the rules of the Session's file read.
 * Stricter in two things: the path is relative, and nothing of `.nevo/local` is shown (a Session shows
 * the scratch files of its agent).
 */
export async function readMarkdownFile(
  projectRoot: string,
  path: string,
): Promise<MarkdownFileResult> {
  if (ABSOLUTE.test(path)) {
    return {
      ok: false,
      code: 'WORKSPACE_FILE_ACCESS_DENIED',
      reason: 'outside',
      message: 'The path must be relative to the project folder.',
    };
  }

  const result = await readWorkspaceFilePreview(projectRoot, path);
  // The path the reader found: the asked one can spell the same folder in another way.
  if (isLocal(result.ok ? result.file.relativePath : path)) {
    return {
      ok: false,
      code: 'WORKSPACE_FILE_ACCESS_DENIED',
      reason: 'excluded',
      message: 'Access to this file is denied.',
    };
  }

  if (!result.ok) {
    return result;
  }

  const { file } = result;
  if (file.mediaType !== 'text/markdown') {
    return {
      ok: false,
      code: 'WORKSPACE_FILE_ACCESS_DENIED',
      reason: 'not-markdown',
      message: 'Settings shows only Markdown files.',
    };
  }

  // The reader leaves the text out exactly when the file is over its limit.
  if (file.text === undefined) {
    return {
      ok: false,
      code: 'WORKSPACE_FILE_TOO_LARGE',
      reason: 'too-large',
      message: 'The file is too large to show.',
    };
  }

  return { ok: true, file: { ...file, text: file.text } };
}
