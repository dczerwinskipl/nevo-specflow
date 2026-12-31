import type { RepositoryBranchUpdateResult } from '@nevo/specflow-contracts/specs';
import { message } from '../../../i18n/message';
import { firstBlockerText, plainFailure, type RemoteNotice } from '../remote/outcomes';
import { branchUpdateRefusal } from './api';

const attention = (text: RemoteNotice['text'], detail?: string): RemoteNotice => ({
  tone: 'attention',
  text,
  detail,
});

/**
 * An update of a branch by its name that changed nothing. `undefined`: it happened, or the branch has
 * everything already, and the state read again says so.
 */
export function namedUpdateNotice(result: RepositoryBranchUpdateResult): RemoteNotice | undefined {
  if (result.updated) {
    return undefined;
  }

  switch (result.reason) {
    case 'up-to-date':
      return undefined;
    case 'busy':
    case 'unfinished-operation':
    case 'changed-meanwhile':
      return attention(message(`git.branchUpdate.byName.${result.reason}`));
    case 'dirty':
      return attention(message('git.remote.pullDirty'));
    case 'conflicts':
      return attention(
        message('git.branchUpdate.byName.conflicts', { count: result.total }),
        result.paths.join('\n'),
      );
    case 'ignored-file-in-the-way': {
      const { paths, count } = result;

      return attention(
        message('git.branchUpdate.byName.overwrites', { count, path: paths[0] ?? '' }),
        count > 1 ? paths.join('\n') : undefined,
      );
    }
  }
}

/** The preview that was confirmed is not the one of now, or asks what nobody answered: it is read again. */
export function isOldPreview(error: unknown): boolean {
  const code = branchUpdateRefusal(error)?.code;

  return code === 'BRANCH_UPDATE_STALE' || code === 'BRANCH_UPDATE_CONFIRMATION_REQUIRED';
}

/** Why the update was refused or failed. */
export function namedUpdateErrorNotice(error: unknown): RemoteNotice {
  const body = branchUpdateRefusal(error);
  const blocked = firstBlockerText(body?.blockers);
  if (blocked) {
    return attention(blocked);
  }

  return body?.reason === 'merge-failed'
    ? { tone: 'danger', text: message('git.branchUpdate.byName.failed'), detail: body.message }
    : {
        tone: 'danger',
        text: plainFailure(
          error,
          message('git.page.noRight.update'),
          message('git.remote.pullUnknown'),
        ),
      };
}
