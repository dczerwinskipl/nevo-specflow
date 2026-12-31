import { message, type Message } from '../../../../i18n/message';
import { isUntouched, openPullOf, type BranchModel } from './model';

/** What this page did last, while it is worth saying. */
export type PageNews =
  | { readonly kind: 'pushed'; readonly count: number }
  | { readonly kind: 'pulled' }
  /** `target`: what was merged. */
  | { readonly kind: 'updated'; readonly target: string }
  /** `isVerified`: Git confirmed that the branch is at `sha` again. */
  | {
      readonly kind: 'aborted';
      readonly target: string;
      readonly sha: string;
      readonly isVerified: boolean;
    };

export interface InOrder {
  /** `done`: an operation of this page ended well; `check`: it ended, and somebody has to look. */
  readonly mark: 'done' | 'check' | 'quiet';
  readonly lines: readonly Message[];
  /** Said apart from what is in order: somebody has to look. */
  readonly takenBack?: Message | undefined;
}

/** What needs nothing, in one line instead of an empty section each. */
export function inOrder(
  model: BranchModel,
  {
    news,
    isFetched,
    isOld,
    saysNothingYet,
    integrated,
    takenBack,
  }: {
    readonly news?: PageNews | undefined;
    /** The last fetch succeeded, or there is nowhere to fetch from: else nobody knows what the target has. */
    readonly isFetched: boolean;
    /** Read before the last operation of this page. */
    readonly isOld: boolean;
    /** The page says elsewhere that nothing was changed yet. */
    readonly saysNothingYet: boolean;
    /** What of the branch the target has, when it has all of it. */
    readonly integrated?: Message | undefined;
    /** Merged work that the target no longer has; said only when nothing else of the branch waits. */
    readonly takenBack?: Message | undefined;
  },
): InOrder {
  const target = model.target ?? '';
  if (news) {
    if (news.kind === 'aborted') {
      return {
        mark: news.isVerified ? 'done' : 'check',
        lines: [
          message(
            news.isVerified ? 'git.page.inOrder.aborted' : 'git.page.inOrder.abortedUnverified',
            { target: news.target, sha: news.sha.slice(0, 7) },
          ),
        ],
      };
    }

    const line =
      news.kind === 'pushed'
        ? message('git.page.inOrder.pushed', {
            commits: message('git.page.commits', { count: news.count }),
          })
        : news.kind === 'pulled'
          ? message('git.page.inOrder.pulled')
          : message(
              model.remote && openPullOf(model)
                ? 'git.page.inOrder.updatedPushNext'
                : 'git.page.inOrder.updated',
              { target: news.target },
            );

    return { mark: 'done', lines: [line] };
  }

  // Nothing is said to be in order that nobody could look at.
  if (!model.areFilesKnown || isOld) {
    return { mark: 'quiet', lines: [] };
  }

  if (isUntouched(model)) {
    return { mark: 'quiet', lines: saysNothingYet ? [] : [message('git.page.inOrder.noCommits')] };
  }

  return {
    mark: 'quiet',
    lines: [
      // Without a folder nothing is there to commit.
      ...(model.fileCount === 0 && model.hasFolder
        ? [
            message(
              model.isPushed ? 'git.page.inOrder.committedAndPushed' : 'git.page.inOrder.committed',
            ),
          ]
        : model.isPushed
          ? [message('git.page.inOrder.nothingToPush')]
          : []),
      ...(model.incoming.total === 0 &&
      !model.isIntegration &&
      model.target &&
      model.preview?.relation &&
      isFetched
        ? [message('git.page.inOrder.upToDate', { target })]
        : []),
      ...(integrated && model.fileCount === 0
        ? [message('git.page.sentence', { text: integrated })]
        : []),
    ],
    // New work in a file that was taken back is not told from it: what still waits is asked of Git and
    // the host.
    ...(takenBack &&
    model.fileCount === 0 &&
    model.unpushed.total === 0 &&
    openPullOf(model) === undefined
      ? { takenBack: message('git.page.sentence', { text: takenBack }) }
      : {}),
  };
}
