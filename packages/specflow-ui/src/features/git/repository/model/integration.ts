import type { BranchComparison } from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../../i18n/message';
import type { BranchModel } from './model';

/** Files whose difference the page can open, from `base` to the head of the branch. */
export interface BranchFiles {
  readonly base: string;
  readonly paths: readonly string[];
  readonly total: number;
}

/**
 * How the branch stands against the integration branch. Two answers, never mixed: what Git counts as
 * commits outside the history of the integration branch, and which files it does not have by content.
 */
export interface BranchState {
  /** Which of its commits were merged through a pull request; absent where none is known to be. */
  readonly merged?: Message | undefined;
  /** All of it is there, or nothing is known about it: a sentence, not a row. */
  readonly said?: { readonly kind: 'integrated' | 'unknown'; readonly text: Message } | undefined;
  /**
   * The files a merge would still bring. `label`: where they are not what all of the branch's commits
   * changed, because some of the work is there already or nobody knows whether it is.
   */
  readonly changes?: (BranchFiles & { readonly label?: Message | undefined }) | undefined;
  /**
   * Merged work that the integration branch no longer has: a revert, or somebody removed it on
   * purpose. It does not wait for anything, and it is older than `changes`.
   */
  readonly takenBack?: (BranchFiles & { readonly label: Message }) | undefined;
  /** What the branch changed since it began, when it is not known what of it was merged. */
  readonly whole?: { readonly base: string; readonly paths?: undefined } | undefined;
}

function mergedOf({ total, merged }: BranchComparison['commits']): Message | undefined {
  const brought = merged.reduce((sum, { count }) => sum + count, 0);
  if (total === 0 || brought === 0) {
    return undefined;
  }

  const isAll = brought >= total;

  return message(isAll ? 'git.page.branch.historyAllMerged' : 'git.page.branch.historyMerged', {
    commits: message('git.page.commits', { count: total }),
    count: isAll ? total : brought,
    references: merged.map(({ reference }) => reference),
  });
}

/** `undefined`: the branch has nothing of its own yet, or that is not read yet. */
export function branchState(
  model: BranchModel,
  { isRead }: { readonly isRead: boolean },
): BranchState | undefined {
  const { comparison, mergeBase, pulls, arePullsKnown } = model;
  const target = model.target ?? '';
  if (!comparison) {
    if (!isRead || model.ahead === 0 || model.isIntegration) {
      return undefined;
    }

    // Without the right to see the changes, and while an update is open, nothing is compared.
    return !model.canView || !model.preview
      ? {}
      : {
          said: { kind: 'unknown', text: unknownText(model, 'failed') },
          ...(mergeBase ? { whole: { base: mergeBase } } : {}),
        };
  }

  const { commits, integration } = comparison;
  const hasMerged = commits.merged.length > 0 || pulls.some(({ state }) => state === 'merged');
  if (commits.total === 0 && !hasMerged) {
    return undefined;
  }

  // Work that went in some other way, or where nobody says what was merged, is not told from the
  // rest: then no number says what waits.
  const isPlain =
    integration.state === 'changes' && arePullsKnown && !hasMerged && !integration.takenBack;
  const merged = mergedOf(commits);
  switch (integration.state) {
    case 'integrated':
      return {
        merged,
        said: {
          kind: 'integrated',
          text: message(hasMerged ? 'git.page.branch.integrated' : 'git.page.branch.noChanges', {
            target,
          }),
        },
      };
    case 'unknown':
      return {
        merged,
        said: { kind: 'unknown', text: unknownText(model, integration.reason) },
        ...(mergeBase ? { whole: { base: mergeBase } } : {}),
      };
    case 'changes': {
      const { takenBack } = integration;
      const taken = new Set(takenBack?.paths);
      const paths = integration.paths.filter((path) => !taken.has(path));
      const total = integration.total - (takenBack?.total ?? 0);

      return {
        merged,
        ...(total > 0
          ? {
              changes: {
                base: integration.base,
                paths,
                total,
                ...(isPlain
                  ? {}
                  : {
                      label: message('git.page.branch.notIntegrated', { count: total, target }),
                    }),
              },
            }
          : {}),
        ...(takenBack
          ? {
              takenBack: {
                base: takenBack.base,
                paths: takenBack.paths,
                total: takenBack.total,
                label:
                  takenBack.references.length > 0
                    ? message('git.page.branch.takenBackAfter', {
                        target,
                        references: takenBack.references,
                        count: takenBack.total,
                      })
                    : message('git.page.branch.takenBack', {
                        target,
                        count: takenBack.total,
                      }),
              },
            }
          : {}),
      };
    }
  }
}

type UnknownReason = Extract<BranchComparison['integration'], { state: 'unknown' }>['reason'];

export function unknownText(
  { target = '', pullHost }: BranchModel,
  reason: UnknownReason,
): Message {
  if (reason === 'host-unread' && pullHost === 'none') {
    return message('git.page.branch.unknownAlone', { target });
  }

  return reason === 'host-unread' && pullHost === 'other'
    ? message('git.page.branch.unknownWithoutHost', { target })
    : message('git.page.branch.unknown', {
        target,
        reason: message(`git.page.branch.unknownReason.${reason}`, { target }),
      });
}

/** Merged work that the integration branch changed later: a fact for the details, never a warning. */
export const laterChanges = ({ comparison, target }: BranchModel): readonly Message[] =>
  (comparison?.changedLater ?? []).map(({ reference, files }) =>
    reference
      ? message('git.page.details.changedLaterOf', {
          target: target ?? '',
          count: files,
          reference,
        })
      : message('git.page.details.changedLater', { target: target ?? '', count: files }),
  );
