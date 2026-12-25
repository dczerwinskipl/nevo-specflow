import type { WorkspaceFileErrorCode } from '@nevo/specflow-contracts/workspaces';

/** Why Settings does not show a file, as the reader is told: the key of the sentence. */
const refusals = {
  WORKSPACE_FILE_NOT_FOUND: 'notFound',
  WORKSPACE_FILE_TOO_LARGE: 'tooLarge',
  WORKSPACE_FILE_ACCESS_DENIED: 'notShown',
  WORKSPACE_FILE_INVALID_PATH: 'notShown',
  WORKSPACE_UNAVAILABLE: 'noProject',
} as const satisfies Record<WorkspaceFileErrorCode, string>;

/** `undefined` for a failure of another kind, such as no answer. */
export const fileRefusal = (code: string | undefined) =>
  code !== undefined && Object.hasOwn(refusals, code)
    ? refusals[code as WorkspaceFileErrorCode]
    : undefined;
