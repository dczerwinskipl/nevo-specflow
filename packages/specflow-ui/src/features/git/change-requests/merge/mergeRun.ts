import type { QueryClient } from '@tanstack/react-query';
import type {
  ChangeRequest,
  ChangeRequestDetails,
  HostingFailure,
  MergeChangeRequestRequest,
  MergeChangeRequestResult,
  MergeMethod,
} from '@nevo/specflow-contracts/specs';
import { isApiError } from '../../../../api';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { createLocalPreference } from '../../../../shared/state/localPreference';
import {
  changeRequestKeys,
  endOfReads,
  readAfterOperation,
  readCheckoutAndHostAgain,
  refKey,
  type BranchRef,
  type ChangeRequestsApi,
} from '../../read-model';
import {
  branchRemoteRefusal,
  isLeftToSpecification,
  isRefusedByClosing,
} from '../../remote/outcomes';

type NotMerged = Extract<MergeChangeRequestResult, { result: 'not-merged' }>;

/** Why nothing was merged: the answer of the Runtime, or that the request did not get that far. */
export type MergeRefusal =
  | Omit<NotMerged, 'result'>
  | {
      readonly reason: 'closing' | 'of-specification' | 'not-permitted' | 'not-found' | 'not-sent';
    };

/**
 * A merge the user confirmed, until its result shows. One request lasts up to about two minutes and
 * a proxy may cut it, so the run is kept in this browser: closing the dialog, leaving the page or
 * loading it again does not lose it, and the pull request, read again, says how it ended.
 */
export interface MergeRun {
  readonly request: MergeChangeRequestRequest;
  readonly startedAt: number;
  /** The Runtime said so. It holds until the pull request, read again, shows it. */
  readonly done?: 'merged' | 'queued';
  /** Until then the merge can come, or not show yet, without anyone; a read after it decides. */
  readonly until: number;
  /** Another merge of the same pull request runs instead. */
  readonly other?: { readonly method?: MergeMethod };
  /** It surely did not happen. */
  readonly refusal?: MergeRefusal;
  /** The pull request as it was read with the refusal. */
  readonly refusedAs?: RefusedState;
  /** When this browser stopped waiting for the answer, whichever it was, or for a lost one. */
  readonly answeredAt?: number;
  /** With `done`: merged with this commit in place of the confirmed one. */
  readonly mergedCommit?: string;
  /** When a tab read how it ended. It is over in another tab only once that one has read it too. */
  readonly ended?: number;
}

/** What is known about a run until the pull request itself shows how it ended. */
export type MergeProgress =
  | { readonly kind: 'sending' | 'checking' | 'not-confirmed' | 'queued' }
  | { readonly kind: 'merged'; readonly commit?: string | undefined }
  | { readonly kind: 'other'; readonly method?: MergeMethod }
  /** `silent`: who does not answer. */
  | { readonly kind: 'unknown'; readonly silent: 'host' | 'specflow' }
  | { readonly kind: 'refused'; readonly refusal: MergeRefusal };

/** The last read of the pull request, by the clock of this browser. */
export interface LastRead {
  readonly at: number;
  readonly failed?: 'host' | 'specflow' | undefined;
}

/** Longer than the Runtime watches a merge. */
const WATCH_MS = 150_000;
/** After that a merge is hardly to come: the page goes on following it only for so long. */
const FOLLOW_AFTER_MS = 2 * 60_000;
/** An older run says nothing about today's pull request. */
const KEEP_MS = 15 * 60_000;

type Runs = Readonly<Record<string, MergeRun>>;

/** One kept by an older version has no text of the squash commit: the Runtime would refuse it. */
const isWhole = (request: Partial<Record<string, unknown>>): boolean =>
  request.method !== 'squash' ||
  (typeof request.commitTitle === 'string' && typeof request.commitBody === 'string');

const isRun = (value: unknown): value is MergeRun =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as MergeRun).request === 'object' &&
  isWhole((value as MergeRun).request) &&
  typeof (value as MergeRun).startedAt === 'number' &&
  typeof (value as MergeRun).until === 'number';

/** What is merged stays merged, however long the host does not say it. */
const counts = ({ done, startedAt, ended }: MergeRun, now: number): boolean =>
  (done === 'merged' && ended === undefined) || now - (ended ?? startedAt) < KEEP_MS;

const recent = (runs: object): Runs =>
  Object.fromEntries(
    Object.entries(runs).filter(([, run]) => isRun(run) && counts(run, Date.now())) as [
      string,
      MergeRun,
    ][],
  );

const runs = createLocalPreference<Runs>({
  key: 'nevo-specflow.merge-runs',
  parse: (value) => (typeof value === 'object' && value !== null ? recent(value) : {}),
  fallback: {},
});
/** The ones whose request this window waits for. */
const sending = new Set<string>();

const keyOf = (ref: BranchRef, number: number) => `${refKey(ref)}/${number}`;

function keep(key: string, run: MergeRun | undefined): void {
  const { [key]: _old, ...others } = recent(runs.read());
  runs.write(run ? { ...others, [key]: run } : others);
}

export function useMergeRun(
  ref: BranchRef,
  number: number | undefined,
): { readonly run: MergeRun; readonly sending: boolean } | undefined {
  const key = number === undefined ? undefined : keyOf(ref, number);
  const run = runs.useValue()[key ?? ''];
  const now = useNow();

  return run && counts(run, now) ? { run, sending: sending.has(key ?? '') } : undefined;
}

export const forgetMerge = (ref: BranchRef, number: number): void =>
  keep(keyOf(ref, number), undefined);

/** This tab has read how it ended. */
export function endMerge(ref: BranchRef, number: number): void {
  const key = keyOf(ref, number);
  const run = runs.read()[key];
  if (run && run.ended === undefined) {
    keep(key, { ...run, ended: Date.now() });
  }
}

/** Whether the pull request, as it was read, shows how the run ended. */
export function isShown(
  run: MergeRun,
  { state, merge }: Pick<ChangeRequest, 'state' | 'merge'>,
  read?: LastRead,
): boolean {
  if (state !== 'open') {
    return true;
  }

  if (merge?.state === 'queued') {
    // It went through the queue already.
    return run.done !== 'merged';
  }

  if (!read || read.failed) {
    return false;
  }

  // What is merged is not open again, whichever read is the later one.
  if (run.done !== 'merged' && run.ended !== undefined && read.at >= run.ended) {
    return true;
  }

  if (run.done === undefined || read.at < run.until) {
    return false;
  }

  // The queue can put it out again. What is merged is open only in another repository, at the new
  // address of the remote: its pull request of this number has another commit.
  return (
    run.done === 'queued' ||
    (merge !== undefined &&
      merge.headCommit !== run.request.headCommit &&
      merge.headCommit !== run.mergedCommit)
  );
}

type MergeInput = Pick<ChangeRequest, 'headCommit' | 'merge' | 'ci'>;

/** What a merge depends on: with another one a refusal is about how the pull request was before. */
interface RefusedState {
  /** The commit and the result of its CI. */
  readonly version: string;
  /** Absent while the host still looked at it: the first answer after that is the one to compare. */
  readonly merge?: string;
}

const stateOf = ({ headCommit, merge, ci }: MergeInput): RefusedState => ({
  version: [headCommit, ci?.result].join(' '),
  ...(merge?.state === 'checking' ? {} : { merge: String(merge?.state) }),
});

/** Whether the pull request changed since a merge of it was refused. */
export const isChangedSinceRefusal = (
  { refusal, refusedAs }: MergeRun,
  changeRequest: MergeInput,
): boolean => {
  const { version, merge } = stateOf(changeRequest);

  return (
    refusal !== undefined &&
    refusedAs !== undefined &&
    // The host looks at it again now and then, and mostly comes to the same.
    merge !== undefined &&
    (version !== refusedAs.version || (refusedAs.merge !== undefined && merge !== refusedAs.merge))
  );
};

/** The host has looked at what it had not yet when the merge was refused: that is what it is about. */
export function settleRefusal(ref: BranchRef, number: number, changeRequest: MergeInput): void {
  const key = keyOf(ref, number);
  const run = runs.read()[key];
  const now = stateOf(changeRequest);
  if (
    run?.refusedAs &&
    run.refusedAs.merge === undefined &&
    now.merge !== undefined &&
    now.version === run.refusedAs.version
  ) {
    keep(key, { ...run, refusedAs: now });
  }
}

/** Whether the page reads the pull request again by itself because of a run. */
export const mayStillCome = (
  ref: BranchRef,
  number: number | undefined,
  changeRequest?: ChangeRequest,
  read?: LastRead,
): boolean => {
  const run = number === undefined ? undefined : runs.read()[keyOf(ref, number)];

  return (
    run !== undefined &&
    run.refusal === undefined &&
    !(changeRequest && isShown(run, changeRequest, read)) &&
    (run.done === 'merged' || Date.now() < run.until + FOLLOW_AFTER_MS)
  );
};

export function progressOf(
  { run, sending: isSending }: { readonly run: MergeRun; readonly sending: boolean },
  read: LastRead,
): MergeProgress {
  if (isSending) {
    return { kind: 'sending' };
  }

  if (run.done) {
    return run.done === 'merged'
      ? { kind: 'merged', commit: run.mergedCommit }
      : { kind: 'queued' };
  }

  if (run.refusal) {
    return { kind: 'refused', refusal: run.refusal };
  }

  if (read.at < run.until) {
    return run.other ? { kind: 'other', ...run.other } : { kind: 'checking' };
  }

  return read.failed ? { kind: 'unknown', silent: read.failed } : { kind: 'not-confirmed' };
}

type Outcome = Partial<MergeRun>;

function outcomeOf(answer: MergeChangeRequestResult): Outcome {
  switch (answer.result) {
    case 'merged':
      return {
        done: 'merged',
        until: Date.now(),
        ...(answer.headCommit === undefined ? {} : { mergedCommit: answer.headCommit }),
      };
    case 'queued':
      return { done: 'queued', until: Date.now() + FOLLOW_AFTER_MS };
    case 'not-merged': {
      const { result: _result, ...refusal } = answer;

      return { refusal };
    }

    case 'other-merge':
      return {
        until: Date.now() + WATCH_MS,
        other: answer.method === undefined ? {} : { method: answer.method },
      };
    // The Runtime has watched it already: the next read decides.
    case 'not-confirmed':
    case 'unknown':
      return { until: Date.now() };
  }
}

/** Only an answer that says so, or a request that was not sent, means that nothing was merged. */
function outcomeOfError(error: unknown): Outcome {
  if (isRefusedByClosing(error)) {
    return { refusal: { reason: 'closing' } };
  }

  if (isLeftToSpecification(error)) {
    return { refusal: { reason: 'of-specification' } };
  }

  if (branchRemoteRefusal(error)?.code === 'CHANGE_REQUEST_BUSY') {
    return { until: Date.now() + WATCH_MS, other: {} };
  }

  if (!isApiError(error) || error.outcome === 'unknown') {
    return {};
  }

  return {
    refusal: {
      reason:
        error.kind === 'forbidden'
          ? 'not-permitted'
          : error.kind === 'not-found'
            ? 'not-found'
            : 'not-sent',
    },
  };
}

/** Asks for the merge once. The run and the pull request say what came of it, to whoever shows them. */
export async function startMerge({
  api,
  queryClient,
  ref,
  number,
  request,
}: {
  readonly api: ChangeRequestsApi;
  readonly queryClient: QueryClient;
  readonly ref: BranchRef;
  readonly number: number;
  readonly request: MergeChangeRequestRequest;
}): Promise<void> {
  const key = keyOf(ref, number);
  if (sending.has(key)) {
    return;
  }

  const startedAt = Date.now();
  const run: MergeRun = { request, startedAt, until: startedAt + WATCH_MS };
  sending.add(key);
  keep(key, run);
  const outcome = await api.merge(ref, number, request).then(outcomeOf, outcomeOfError);
  const answered = () => {
    const details = queryClient.getQueryData<ChangeRequestDetails>(
      changeRequestKeys.details(ref, number),
    );
    const read = details?.status === 'available' ? details.changeRequest : undefined;
    sending.delete(key);
    keep(key, {
      ...run,
      ...outcome,
      ...(outcome.refusal && read ? { refusedAs: stateOf(read) } : {}),
      answeredAt: Date.now(),
    });
  };

  // Known at once, whatever the reads bring. Another answer is shown with the pull request as it is then.
  if (outcome.done) {
    answered();
  }

  readAfterOperation(queryClient, ref, () => readCheckoutAndHostAgain(queryClient, ref));
  if (!outcome.done) {
    await endOfReads(queryClient, [changeRequestKeys.details(ref, number)]);
    answered();
  }
}

/** With `host-failure`: what the host said. */
export const failureOf = (refusal: MergeRefusal): HostingFailure | undefined =>
  'failure' in refusal ? refusal.failure : undefined;
