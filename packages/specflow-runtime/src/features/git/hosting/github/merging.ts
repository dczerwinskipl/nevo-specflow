import { MERGE_METHODS } from '@nevo/specflow-contracts/specs';
import { Value } from 'typebox/value';

import type { HostedMerge, HostingRequest, HostingResult, HostWrite, MergeInput } from '../port';
import { MergeAnswerSchema } from './answers';
import { sendToGitHub, type GitHubReply } from './client';

type Merging = HostingResult<HostWrite<HostedMerge>>;

const done = (value: HostedMerge): Merging => ({ ok: true, value: { outcome: 'done', value } });
const refused: Merging = { ok: true, value: { outcome: 'refused', reason: 'refused' } };
const unknown: Merging = { ok: true, value: { outcome: 'unknown' } };

/**
 * Asks GitHub to merge in the background or to add the pull request to the queue
 * ([API](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request-asynchronously)).
 * `bypass_rules` is not sent, and its default is `false`.
 */
export async function requestMerge(
  request: HostingRequest,
  input: MergeInput,
  now: () => number,
): Promise<Merging> {
  const { number, headCommit, via, method } = input;
  const sent = await sendToGitHub(
    request,
    `pulls/${String(number)}/merge-async`,
    {
      method: 'PUT',
      body: {
        sha: headCommit,
        ...(via === 'queue'
          ? { merge_action: 'merge_queue' }
          : {
              merge_action: 'direct_merge',
              merge_method: method,
              ...textOf(input),
            }),
      },
    },
    now,
  );
  if (!sent.ok) {
    return sent;
  }

  if (sent.value !== 'no-answer' && sent.value.status === 409) {
    return pendingMerge(sent.value, input);
  }

  return mergeOf(sent.value);
}

/** An empty message makes a commit with only its title; without one GitHub writes a text of its own. */
const textOf = ({ commitTitle, commitBody }: MergeInput) => ({
  ...(commitTitle !== undefined ? { commit_title: commitTitle } : {}),
  ...(commitBody !== undefined ? { commit_message: commitBody } : {}),
});

/** A merge of it was asked for before: the same one, for example after a lost answer, or another. */
function pendingMerge({ body }: GitHubReply, { headCommit, via, method }: MergeInput): Merging {
  const details = Value.Check(MergeAnswerSchema, body) ? body.details : undefined;
  if (!details?.uuid) {
    return unknown;
  }

  const isSame =
    details.expected_head_sha === headCommit &&
    (via === 'queue'
      ? details.merge_action !== 'direct_merge'
      : details.merge_action !== 'merge_queue' && details.merge_method === method);
  if (isSame) {
    return done({ state: 'running', id: details.uuid });
  }

  const other = MERGE_METHODS.find((name) => name === details.merge_method);

  return done({ state: 'other', ...(other ? { method: other } : {}) });
}

/** Only a result says that it was refused; any other answer is about the question, not the merge. */
export async function readMergeResult(
  request: HostingRequest,
  number: number,
  id: string,
  now: () => number,
): Promise<Merging> {
  const answer = await sendToGitHub(
    request,
    `pulls/${String(number)}/merge-async/${encodeURIComponent(id)}`,
    { method: 'GET' },
    now,
  );

  if (!answer.ok) {
    return answer;
  }

  return answer.value !== 'no-answer' && answer.value.status === 200
    ? mergeOf(answer.value)
    : unknown;
}

function mergeOf(reply: GitHubReply | 'no-answer'): Merging {
  if (reply === 'no-answer') {
    return unknown;
  }

  const { status, body } = reply;
  if (status >= 300) {
    return refused;
  }

  const answer = Value.Check(MergeAnswerSchema, body) ? body : undefined;
  switch (answer?.status) {
    case 'merged':
      return done({ state: 'merged' });
    case 'enqueued':
      return done({ state: 'queued' });
    case 'failed':
      return refused;
    case 'pending':
      return answer.details?.uuid ? done({ state: 'running', id: answer.details.uuid }) : unknown;
    default:
      return unknown;
  }
}

/**
 * For GitHub Enterprise Server, which has no merge in the background (3.23): the answer comes when it
 * is merged ([API](https://docs.github.com/en/enterprise-server@latest/rest/pulls/pulls#merge-a-pull-request)).
 * It cannot add to a queue.
 */
export async function mergeNow(
  request: HostingRequest,
  input: MergeInput,
  now: () => number,
): Promise<Merging> {
  const { number, headCommit, via, method } = input;
  if (via === 'queue') {
    return refused;
  }

  const sent = await sendToGitHub(
    request,
    `pulls/${String(number)}/merge`,
    {
      method: 'PUT',
      body: {
        sha: headCommit,
        merge_method: method,
        ...textOf(input),
      },
    },
    now,
  );
  if (!sent.ok) {
    return sent;
  }

  if (sent.value === 'no-answer') {
    return unknown;
  }

  return sent.value.status === 200 ? done({ state: 'merged' }) : refused;
}
