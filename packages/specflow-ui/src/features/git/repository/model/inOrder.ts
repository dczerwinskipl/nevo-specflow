import { message, type Message } from '../../../../i18n/message';
import { isUntouched, openPullOf, type RepositoryModel } from './model';

/** What this page did last, while it is worth saying. */
export type PageNews =
  | { readonly kind: 'pushed'; readonly count: number }
  | { readonly kind: 'pulled' }
  /** `target`: what was merged. */
  | { readonly kind: 'updated'; readonly target: string };

export interface InOrder {
  /** An operation of this page ended well: its check is green. */
  readonly isNews: boolean;
  readonly lines: readonly Message[];
}

/** What needs nothing, in one line instead of an empty section each. */
export function inOrder(
  model: RepositoryModel,
  {
    news,
    isFetched,
    saysNothingYet,
  }: {
    readonly news?: PageNews | undefined;
    /** The last fetch succeeded, or there is nowhere to fetch from: else nobody knows what the target has. */
    readonly isFetched: boolean;
    /** The page says elsewhere that nothing was changed yet. */
    readonly saysNothingYet: boolean;
  },
): InOrder {
  const target = model.target ?? '';
  if (news) {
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

    return { isNews: true, lines: [line] };
  }

  if (isUntouched(model)) {
    return { isNews: false, lines: saysNothingYet ? [] : [message('git.page.inOrder.noCommits')] };
  }

  const isPushed = model.remote !== undefined && model.unpushed.total === 0;

  return {
    isNews: false,
    lines: [
      ...(model.files.length === 0
        ? [message(isPushed ? 'git.page.inOrder.committedAndPushed' : 'git.page.inOrder.committed')]
        : isPushed
          ? [message('git.page.inOrder.nothingToPush')]
          : []),
      ...(model.incoming.total === 0 && model.target && model.preview?.relation && isFetched
        ? [message('git.page.inOrder.upToDate', { target })]
        : []),
    ],
  };
}
