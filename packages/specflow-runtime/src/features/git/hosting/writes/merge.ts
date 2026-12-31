import { setTimeout as delay } from 'node:timers/promises';

import type {
  MergeChangeRequestRequest,
  MergeChangeRequestResult,
  MergeRefusal,
} from '@nevo/specflow-contracts/specs';

import type { HostedChangeRequest, HostedDetails } from '../port';
import type { HostingRead } from '../reads';
import { shownChange } from '../shown-change';
import type { ChangeRequestHost } from '../source';
import { oneAtATime } from './one-at-a-time';

export interface MergeTiming {
  /** Between two looks at the host. */
  readonly stepMs: number;
  /** After it the answer is that the host did not confirm the merge. */
  readonly limitMs: number;
  /**
   * How long the host has to call it closed. A change request that is closed while its merge runs is
   * merged all the same, and until then the host says closed.
   */
  readonly closedMs: number;
}

const TIMING: MergeTiming = { stepMs: 2_000, limitMs: 120_000, closedMs: 10_000 };
/** At a change request of which the host still works out whether it can be merged. */
const LOOKS = 4;

type Look = () => Promise<HostingRead<HostedDetails | undefined>>;

/** Another request merges it already. */
export class MergingError extends Error {}

/** Also for a close, which must not run beside a merge. */
export const whileMerging = oneAtATime(() => new MergingError());

/**
 * Merges the change request `number` of `branch` when it still is what the user confirmed. The merge
 * is asked for once and then only watched, and `merged` is said only when the host says it.
 * `undefined`: the branch has none with this number.
 */
export async function mergeChangeRequest(
  host: ChangeRequestHost,
  branch: string,
  number: number,
  input: MergeChangeRequestRequest,
  timing = TIMING,
): Promise<MergeChangeRequestResult | undefined> {
  return whileMerging(host.repository, number, () =>
    merge(host, () => host.details(number, branch, { fresh: true }), number, input, timing),
  );
}

async function merge(
  host: ChangeRequestHost,
  look: Look,
  number: number,
  input: MergeChangeRequestRequest,
  timing: MergeTiming,
): Promise<MergeChangeRequestResult | undefined> {
  const read = await settled(look, timing.stepMs);
  if (read.failure !== undefined) {
    return { result: 'not-merged', reason: 'host-failure', failure: read.failure };
  }

  const change = read.value?.change;
  if (change === undefined) {
    return undefined;
  }

  const end = endOf(change, input);
  if (end !== undefined) {
    return end;
  }

  const reason = refusalOf(change, input);
  if (reason !== undefined) {
    return { result: 'not-merged', reason, changeRequest: shownChange(change, read) };
  }

  const { base: _base, withoutCi: _withoutCi, ...confirmed } = input;
  const sent = await host.merge({ number, ...confirmed });
  if (!sent.ok) {
    return { result: 'not-merged', reason: 'host-failure', failure: sent.failure };
  }

  const write = sent.value;
  switch (write.outcome) {
    case 'refused':
      return whyRefused(look, input);
    case 'unknown':
      return watch(host, look, number, input, timing);
    case 'done':
      break;
  }

  switch (write.value.state) {
    case 'running':
      return watch(host, look, number, input, timing, write.value.id);
    case 'other': {
      const { method } = write.value;

      return { result: 'other-merge', ...(method !== undefined ? { method } : {}) };
    }

    case 'queued':
      return { result: 'queued' };
    case 'merged': {
      // The host says it also of one that somebody merged since the look above.
      const { value } = await look();
      const end = value && endOf(value.change, input);

      return end?.result === 'merged' ? end : { result: 'merged' };
    }
  }
}

/** The first answer about a change request can lack the state, because asking for it starts it. */
async function settled(look: Look, stepMs: number): ReturnType<Look> {
  let read = await look();
  for (let looks = 1; looks < LOOKS && isChecking(read); looks += 1) {
    await delay(stepMs);
    read = await look();
  }

  return read;
}

const isChecking = ({ failure, value }: Awaited<ReturnType<Look>>) =>
  failure === undefined && value?.change.merge?.state === 'checking';

/** What is over already, also through somebody else. */
function endOf(
  { state, headCommit, merge: now }: HostedChangeRequest,
  confirmed: MergeChangeRequestRequest,
) {
  if (state === 'merged') {
    return {
      result: 'merged',
      ...(headCommit !== confirmed.headCommit ? { headCommit } : {}),
    } as const;
  }

  return now?.state === 'queued' ? ({ result: 'queued' } as const) : undefined;
}

/** Why the change request is not to be merged as the user confirmed it. */
export function refusalOf(
  { state, headCommit, base, merge: now }: HostedChangeRequest,
  input: MergeChangeRequestRequest,
): Exclude<MergeRefusal, 'host-failure' | 'refused'> | undefined {
  if (state !== 'open') {
    return 'not-open';
  }

  if (headCommit !== input.headCommit) {
    return 'new-commits';
  }

  if (base !== input.base) {
    return 'changed';
  }

  if (now?.state === 'checking') {
    return 'checking';
  }

  // Without it required CI is what is missing.
  if (now?.state !== 'ready' && now?.state !== 'allowed-without-ci') {
    return 'blocked';
  }

  const isOffered =
    now.via === input.via &&
    (input.via === 'queue' || now.methods.some(({ method }) => method === input.method));
  if (!isOffered) {
    return 'changed';
  }

  return now.state === 'allowed-without-ci' && (now.ci ?? 'unknown') !== input.withoutCi
    ? 'ci-changed'
    : undefined;
}

/** The host refused it. What it says is a text, so the reason is read from the change request. */
async function whyRefused(
  look: Look,
  input: MergeChangeRequestRequest,
): Promise<MergeChangeRequestResult> {
  const read = await look();
  const change = read.failure === undefined ? read.value?.change : undefined;
  if (change === undefined) {
    return { result: 'not-merged', reason: 'refused' };
  }

  return (
    endOf(change, input) ?? {
      result: 'not-merged',
      reason: refusalOf(change, input) ?? 'refused',
      changeRequest: shownChange(change, read),
    }
  );
}

/**
 * Waits for the end of a merge that was asked for. `id` names it at the host; without it the answer
 * was lost, and only the change request can tell.
 */
async function watch(
  host: ChangeRequestHost,
  look: Look,
  number: number,
  input: MergeChangeRequestRequest,
  { stepMs, limitMs, closedMs }: MergeTiming,
  id?: string,
): Promise<MergeChangeRequestResult> {
  const until = Date.now() + limitMs;
  let closedSince: number | undefined;
  for (;;) {
    await delay(stepMs);
    const isLast = Date.now() >= until;
    const result = id === undefined ? undefined : await host.mergeResult(number, id);
    const known = result?.ok ? result.value : undefined;
    if (known?.outcome === 'refused') {
      return whyRefused(look, input);
    }

    const state = known?.outcome === 'done' ? known.value.state : undefined;
    if (state === 'merged' || state === 'queued') {
      return { result: state };
    }

    if (state === 'running' && !isLast) {
      continue;
    }

    const read = await look();
    const change = read.failure === undefined ? read.value?.change : undefined;
    const end = change && endOf(change, input);
    if (end) {
      return end;
    }

    if (change !== undefined) {
      closedSince = change.state === 'closed' ? (closedSince ?? Date.now()) : undefined;
    }

    if (
      change?.state === 'closed' &&
      (isLast || (closedSince !== undefined && Date.now() - closedSince >= closedMs))
    ) {
      return { result: 'not-merged', reason: 'not-open', changeRequest: shownChange(change, read) };
    }

    if (isLast) {
      return { result: change ? 'not-confirmed' : 'unknown' };
    }
  }
}
