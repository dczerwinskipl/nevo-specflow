import { CLOSING_STEPS, type SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../i18n/message';
import type { OperationProgressStep } from '../../../shared/operations/progress/OperationProgress';
import type { ClosingTone, LineTarget, NextAction, NextStep } from './action';

type Standing = NonNullable<SpecificationClosing['standing']>;

/** After so many looks without an answer the host is said to be silent, not what was known before. */
const FAILED_LOOKS = 3;

/** How long a merge may need to be seen in the integration branch; the Runtime waits as long. */
const MERGE_ARRIVES_MS = 10 * 60_000;

/** How long the line may name a time that is over: the last look before the merge takes a few seconds. */
const LAST_LOOK_MS = 60_000;

/** What a cancel waits for too: SpecFlow has to reach the host to close the pull request. */
const isOutOfReach = ({ standing }: SpecificationClosing) =>
  standing?.kind === 'not-fetched' ||
  standing?.kind === 'signed-out' ||
  standing?.kind === 'no-access' ||
  standing?.kind === 'git-failed';

/**
 * Whether it goes on only after somebody did something: the same rule as the attention of the list,
 * which the Runtime decides. One that is being cancelled keeps what it waited for before. A `cleanup`
 * says that the removal of the worktree stopped; while it runs there is none.
 */
export function isClosingStopped(closing: SpecificationClosing, now: number): boolean {
  const { standing, failedAt, cancelling, cleanup } = closing;
  if (cleanup !== undefined) {
    return true;
  }

  if (failedAt !== undefined || (standing?.failedLooks ?? 0) >= FAILED_LOOKS) {
    return true;
  }

  if (cancelling) {
    return isOutOfReach(closing);
  }

  switch (standing?.kind) {
    case undefined:
    case 'ci-running':
    case 'host-silent':
      return false;
    case 'merge-not-in-main':
      return now - Date.parse(standing.at) >= MERGE_ARRIVES_MS;
    default:
      return true;
  }
}

/**
 * Whether what stopped it went wrong: an error, a refusal, failed CI, or something that is not as the
 * Close left it. Otherwise nothing did, and it waits only for the part of a person. A worktree that is
 * still on disk is no failure: the Specification is closed.
 */
export function hasClosingFailed(closing: SpecificationClosing, now: number): boolean {
  const { standing, failedAt } = closing;
  if (!isClosingStopped(closing, now) || closing.cleanup !== undefined) {
    return false;
  }

  if (failedAt !== undefined || isSilent(closing)) {
    return true;
  }

  switch (standing?.kind) {
    case undefined:
    case 'ci-running':
    case 'ci-silent':
    case 'ci-unknown':
    case 'review':
    case 'host-rules':
    case 'merge-by-hand':
    case 'signed-out':
    case 'no-access':
    case 'not-allowed':
    case 'main-not-level':
      return false;
    // Signing in is the part of a person, whether Git or the host asks for it.
    case 'not-fetched':
      return standing.reason !== 'auth';
    case 'ci-failed':
    case 'push-refused':
    case 'request-refused':
    case 'merge-refused':
    case 'host-silent':
    case 'git-failed':
    case 'specification-changed-in-main':
    case 'other-changes':
    case 'other-base':
    case 'request-closed':
    case 'merge-not-in-main':
    case 'files-changed':
      return true;
  }
}

const toneOf = (closing: SpecificationClosing, now: number): ClosingTone =>
  hasClosingFailed(closing, now) ? 'failed' : isClosingStopped(closing, now) ? 'waits' : 'going-on';

/** The parts of a closing: done, the one it is at (failed when it went wrong there), and those to come. */
export function closingSteps(
  closing: SpecificationClosing,
  now: number,
): readonly OperationProgressStep[] {
  const at = CLOSING_STEPS.indexOf(closing.step);

  return CLOSING_STEPS.map((step, index) => ({
    id: step,
    label: message(`git.next.closing.step.${step}`),
    status:
      index < at
        ? 'done'
        : index > at
          ? 'pending'
          : hasClosingFailed(closing, now)
            ? 'failed'
            : 'running',
  }));
}

export interface ClosingNames {
  readonly host: Message | string;
  /** The integration branch, or how to call it where its name is not known. */
  readonly target: Message | string;
  readonly now: number;
  readonly locale: string;
}

/**
 * What a closing waits for: its line, and the one thing to do where it does not go on by itself. The
 * Runtime does the closing, so a line without an action asks for nothing. Only a worktree that is still
 * on disk has none here either: what to do with it is asked where its files can be listed.
 */
export function closingAction(closing: SpecificationClosing, names: ClosingNames): NextAction {
  const { changeRequest, standing } = closing;
  const kind = standing?.kind === 'main-not-level' ? 'main-not-level' : 'closing';
  const isStopped = isClosingStopped(closing, names.now);
  const text = lineOf(closing, names, isStopped);
  const action = isStopped && closing.cleanup === undefined ? stepOf(closing) : undefined;
  // Only a line that names the pull request leads to it.
  const to: LineTarget | undefined =
    changeRequest && text.values?.request !== undefined ? { url: changeRequest.url } : undefined;

  return {
    kind,
    tone: toneOf(closing, names.now),
    // With the same page behind the button the line is only a line.
    line: { text, ...(to && action?.do !== 'open-request' ? { to } : {}) },
    ...(action ? { action } : {}),
  };
}

const isSilent = ({ standing }: SpecificationClosing) =>
  standing?.kind === 'host-silent' || (standing?.failedLooks ?? 0) >= FAILED_LOOKS;

/** Why the worktree of a closed Specification is still on disk. */
const LEFT = {
  'files-in-use': 'workflowExecution.close.pending.inUse',
  'files-need-decision': 'workflowExecution.close.pending.worktreeLeft',
  interrupted: 'workflowExecution.close.pending.worktreeLeft',
  'worktree-changed': 'workflowExecution.close.pending.onDisk',
} as const satisfies Record<NonNullable<SpecificationClosing['cleanup']>, string>;

/** With the value `request` only where the text names the pull request. */
function lineOf(closing: SpecificationClosing, names: ClosingNames, isStopped: boolean): Message {
  const { cancelling, changeRequest, standing, step, failedAt } = closing;
  const { host, target } = names;
  if (closing.cleanup !== undefined) {
    return message(LEFT[closing.cleanup]);
  }

  if (isStopped && isSilent(closing)) {
    return message('git.next.closing.host-silent', { host });
  }

  if (failedAt !== undefined) {
    return message(cancelling ? 'git.next.closing.cancelFailed' : 'git.next.closing.failed');
  }

  if (cancelling && !isOutOfReach(closing)) {
    return message('git.next.closing.cancelling');
  }

  const request = changeRequest
    ? message('git.next.closing.requestNumbered', { number: changeRequest.number })
    : message('git.next.closing.request');
  if (!standing || standing.kind === 'host-silent') {
    return step === 'local-branch' || step === 'worktree'
      ? message(`git.next.closing.running.${step}`, { target })
      : message(`git.next.closing.running.${step}`, { request });
  }

  switch (standing.kind) {
    case 'main-not-level':
      return mainNotLevel(standing, target);
    case 'merge-not-in-main':
      return message(
        isStopped ? 'git.next.closing.merge-not-in-main' : 'git.next.closing.merge-arrives',
        { request, target },
      );
    case 'not-fetched':
    case 'push-refused':
    case 'request-refused':
    case 'merge-refused':
      return refusedFor(standing.kind, standing.reason, { request, host, target });
    case 'ci-running': {
      const until = Date.parse(closing.firstCheckUntil ?? '');

      return names.now < until + LAST_LOOK_MS
        ? message('git.next.closing.first-check', {
            request,
            time: new Intl.DateTimeFormat(names.locale, { timeStyle: 'short' }).format(until),
          })
        : message('git.next.closing.ci-running', { request });
    }

    case 'ci-silent':
    case 'ci-failed':
    case 'ci-unknown':
    case 'review':
    case 'merge-by-hand':
    case 'other-changes':
    case 'other-base':
    case 'request-closed':
      return message(`git.next.closing.${standing.kind}`, { request });
    default:
      return message(`git.next.closing.${standing.kind}`, { host, target });
  }
}

/** The steps to and at the host that were refused, each for the reason that says what to do. */
function refusedFor(
  kind: 'not-fetched' | 'push-refused' | 'request-refused' | 'merge-refused',
  reason: Standing['reason'],
  {
    request,
    ...names
  }: Pick<ClosingNames, 'host' | 'target'> & {
    readonly request: Message;
  },
): Message {
  switch (reason) {
    case 'new-commits':
    case 'changed':
      return message(`git.next.closing.because.${reason}`, { request });
    case 'auth':
    case 'no-remote':
    case 'pre-push-hook':
    case 'remote':
    case 'other-repository':
    case 'nothing-new':
    case 'branch-not-found':
    case 'not-confirmed':
      return message(`git.next.closing.because.${reason}`, names);
    // Both are said of the integration branch.
    case 'no-integration-branch':
    case 'base-not-found':
      return message('git.next.closing.because.no-integration-branch', names);
    case 'blocked':
      return message('git.next.closing.host-rules', names);
    case 'not-open':
      return message('git.next.closing.request-closed', { request });
    default:
      return message(`git.next.closing.${kind}`, names);
  }
}

/** What helps it on. After it did not, or where only another try can tell: look again. */
function stepOf({
  changeRequest,
  standing,
  failedAt,
  cancelling,
  ...closing
}: SpecificationClosing): NextStep {
  const again = { do: 'resume-closing' } as const;
  if (cancelling || failedAt !== undefined || isSilent({ ...closing, standing })) {
    return again;
  }

  switch (standing?.kind) {
    case 'files-changed':
      return { do: 'cancel-closing' };
    case 'not-allowed':
      return { do: 'take-closing' };
    case 'main-not-level':
      return standing.reason === 'own-commits' ? { do: 'open-project' } : again;
    case 'ci-silent':
    case 'ci-failed':
    case 'ci-unknown':
    case 'review':
    case 'host-rules':
    case 'merge-by-hand':
    case 'merge-refused':
    case 'specification-changed-in-main':
    case 'other-changes':
    case 'other-base':
    case 'request-closed':
    case 'merge-not-in-main':
      // The CI/CD page has the pull requests of the branch, and this one has a branch of its own.
      return changeRequest ? { do: 'open-request', ...changeRequest } : again;
    default:
      return again;
  }
}

/** Closed already: only the local integration branch has not followed. */
function mainNotLevel({ reason, count = 0 }: Standing, target: Message | string): Message {
  switch (reason) {
    case 'own-commits':
      return message('git.next.main.own-commits', { count, target });
    case 'dirty':
      return message('git.next.main.dirty', { count });
    case 'not-fetched':
    case 'not-on-remote':
    case 'main-folder-elsewhere':
    case 'busy':
    case 'unfinished-operation':
    case 'ignored-file-in-the-way':
    case 'archive-missing':
    case 'specification-unreadable':
    case 'binding-changed':
      return message(`git.next.main.${reason}`, { target });
    default:
      return message('git.next.main.other', { target });
  }
}

/** What to do about it, for a person who sees only that the Specification is closed. */
export function mainNotLevelHelp(
  { reason, count = 0 }: Pick<Standing, 'reason' | 'count'>,
  target: string,
): Message | undefined {
  switch (reason) {
    case 'own-commits':
    case 'dirty':
      return message(`git.next.main.help.${reason}`, { count });
    case 'main-folder-elsewhere':
    case 'unfinished-operation':
    case 'ignored-file-in-the-way':
    case 'archive-missing':
    case 'specification-unreadable':
      return message(`git.next.main.help.${reason}`, { target });
    default:
      return undefined;
  }
}
