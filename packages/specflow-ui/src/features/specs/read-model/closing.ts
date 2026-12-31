import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';

/** How often a Specification that is being closed is read again. */
export const CLOSING_REFRESH_MS = 10_000;

/**
 * Whether a closing can soon stand elsewhere. Once the Specification is closed, that is so only until
 * something holds what is left, such as the cleanup of the worktree, which can wait for days.
 */
export const isClosingUnderWay = (closing: SpecificationClosing | undefined): boolean =>
  closing !== undefined &&
  (closing.closedAt === undefined ||
    (closing.standing ?? closing.cleanup ?? closing.failedAt) === undefined);

/**
 * Whether SpecFlow tries again by itself to remove a worktree that is still on disk. That is minutes
 * away, so it is read on a return to the page and not by time.
 */
export const isRemovedLater = (closing: SpecificationClosing | undefined): boolean =>
  closing?.cleanup === 'files-in-use' || closing?.cleanup === 'interrupted';

/** Reads again while `isUnderWay`, and at once on a return to the page, where the interval rests. */
export const closingRefresh = (isUnderWay: boolean) => ({
  interval: isUnderWay ? CLOSING_REFRESH_MS : (false as const),
  onReturn: isUnderWay ? ('always' as const) : false,
});

/**
 * Whether a closing got further than `before` in what other lists show: the Specification is in the
 * archive, or the closing is over and its worktree gone. Nobody tells a page that.
 */
export const hasClosingEnded = (
  before: SpecificationClosing | undefined,
  after: SpecificationClosing | undefined,
): boolean =>
  before !== undefined &&
  (after?.operationId !== before.operationId ||
    (before.closedAt === undefined && after.closedAt !== undefined));
