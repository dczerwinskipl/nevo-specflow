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

/** A Markdown file of the project folder as it is now, under the rules of the Session's file read. */
export async function readMarkdownFile(
  projectRoot: string,
  path: string,
): Promise<MarkdownFileResult> {
  const result = await readWorkspaceFilePreview(projectRoot, path);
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
