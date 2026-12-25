import type { AgentSkillFile } from '@nevo/specflow-contracts/settings';

import type { MarkdownFileResult } from '../files/read-markdown-file';

/** Whether the file a role names at `path` is there and can be shown, from the read of it. */
export function skillFile(read: MarkdownFileResult, path: string): AgentSkillFile {
  if (read.ok) {
    return read.file.relativePath === path
      ? { status: 'available' }
      : { status: 'unusable', reason: 'letter-case' };
  }

  switch (read.reason) {
    case 'not-found':
      return { status: 'missing' };
    case 'invalid-path':
    case 'outside':
      // The path of a valid role stays in the project, so only the system can refuse its name.
      return { status: 'unusable', reason: 'unreadable' };
    default:
      return { status: 'unusable', reason: read.reason };
  }
}
