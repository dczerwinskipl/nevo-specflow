import type { QueryClient } from '@tanstack/react-query';
import type {
  HostingFailure,
  MergeChangeRequestRequest,
  MergeChangeRequestResult,
  MergeMethod,
} from '@nevo/specflow-contracts/specs';
import { isApiError } from '../../../../api';
import { createLocalPreference } from '../../../../shared/state/localPreference';
import { branchUpdateKeys } from '../../branch-update/queries';
import { readChangeRequestsAgain, type ChangeRequestsApi } from '../../read-model';
import { branchRemoteRefusal } from '../../remote/outcomes';

type NotMerged = Extract<MergeChangeRequestResult, { result: 'not-merged' }>;

/** Why nothing was merged: the answer of the Runtime, or that the request did not get that far. */
export type MergeRefusal =
  Omit<NotMerged, 'result'> | { readonly reason: 'not-permitted' | 'not-found' | 'not-sent' };

/**
 * A merge the user confirmed, until its result shows. One request lasts up to about two minutes and
 * a proxy may cut it, so the run is kept in this browser: closing the dialog, leaving the page or
 * loading it again does not lose it, and the pull request, read again, says how it ended.
 */
export interface MergeRun {
  readonly request: MergeChangeRequestRequest;
  readonly startedAt: number;
  /** Until then the merge can come without anyone; a read after it decides. */
  readonly until: number;
  /** Another merge of the same pull request runs instead. */
  readonly other?: { readonly method?: MergeMethod };
  /** It surely did not happen. */
  readonly refusal?: MergeRefusal;
  /** It is merged, with this commit in place of the confirmed one. */
  readonly mergedCommit?: string;
}

/** What is known about a run. Success is none of these: the pull request is merged or queued then. */
export type MergeProgress =
  | { readonly kind: 'sending' | 'checking' | 'not-confirmed' }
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

const isRun = (value: unknown): value is MergeRun =>
  typeof value === 'object' &&
  value !== null &&
  'request' in value &&
  typeof (value as MergeRun).startedAt === 'number' &&
  typeof (value as MergeRun).until === 'number';

const recent = (runs: object): Runs =>
  Object.fromEntries(
    Object.entries(runs).filter(
      ([, run]) => isRun(run) && Date.now() - run.startedAt < KEEP_MS,
    ) as [string, MergeRun][],
  );

const runs = createLocalPreference<Runs>({
  key: 'nevo-specflow.merge-runs',
  parse: (value) => (typeof value === 'object' && value !== null ? recent(value) : {}),
  fallback: {},
});
/** The ones whose request this window waits for. */
const sending = new Set<string>();

const keyOf = (specId: string, number: number) => `${specId}/${number}`;

function keep(key: string, run: MergeRun | undefined): void {
  const { [key]: _old, ...others } = recent(runs.read());
  runs.write(run ? { ...others, [key]: run } : others);
}

export function useMergeRun(
  specId: string,
  number: number | undefined,
): { readonly run: MergeRun; readonly sending: boolean } | undefined {
  const key = number === undefined ? undefined : keyOf(specId, number);
  const run = runs.useValue()[key ?? ''];

  return run && { run, sending: sending.has(key ?? '') };
}

export const forgetMerge = (specId: string, number: number): void =>
  keep(keyOf(specId, number), undefined);

/** Whether the page reads the pull request again by itself because of a run. */
export const mayStillCome = (specId: string, number: number | undefined): boolean => {
  const run = number === undefined ? undefined : runs.read()[keyOf(specId, number)];

  return (
    run !== undefined &&
    run.refusal === undefined &&
    run.mergedCommit === undefined &&
    Date.now() < run.until + FOLLOW_AFTER_MS
  );
};

export function progressOf(
  { run, sending: isSending }: { readonly run: MergeRun; readonly sending: boolean },
  read: LastRead,
): MergeProgress {
  if (isSending) {
    return { kind: 'sending' };
  }

  if (run.refusal) {
    return { kind: 'refused', refusal: run.refusal };
  }

  if (read.at < run.until) {
    return run.other ? { kind: 'other', ...run.other } : { kind: 'checking' };
  }

  return read.failed ? { kind: 'unknown', silent: read.failed } : { kind: 'not-confirmed' };
}

type Outcome = 'done' | Partial<MergeRun>;

function outcomeOf(answer: MergeChangeRequestResult): Outcome {
  switch (answer.result) {
    case 'merged':
      return answer.headCommit === undefined ? 'done' : { mergedCommit: answer.headCommit };
    case 'queued':
      return 'done';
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
  specId,
  number,
  request,
}: {
  readonly api: ChangeRequestsApi;
  readonly queryClient: QueryClient;
  readonly specId: string;
  readonly number: number;
  readonly request: MergeChangeRequestRequest;
}): Promise<void> {
  const key = keyOf(specId, number);
  if (sending.has(key)) {
    return;
  }

  const startedAt = Date.now();
  const run: MergeRun = { request, startedAt, until: startedAt + WATCH_MS };
  sending.add(key);
  keep(key, run);
  const outcome = await api.merge(specId, number, request).then(outcomeOf, outcomeOfError);
  // The answer is shown together with the pull request as it is then.
  await Promise.all([
    readChangeRequestsAgain(queryClient, specId),
    queryClient.invalidateQueries({ queryKey: branchUpdateKeys.all(specId) }),
  ]);
  sending.delete(key);
  keep(key, outcome === 'done' ? undefined : { ...run, ...outcome });
}

/** With `host-failure`: what the host said. */
export const failureOf = (refusal: MergeRefusal): HostingFailure | undefined =>
  'failure' in refusal ? refusal.failure : undefined;
