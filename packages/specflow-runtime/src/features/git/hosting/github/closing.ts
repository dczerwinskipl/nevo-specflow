import { Value } from 'typebox/value';

import type { HostedClosing, HostingRequest, HostingResult, HostWrite } from '../port';
import { ClosedSchema, StateAnswerSchema } from './answers';
import { askGitHub, sendToGitHub, withoutPullRequest } from './client';
import { STATE_QUERY } from './queries';

type Closing = HostingResult<HostWrite<HostedClosing> | undefined>;

const done = (value: HostedClosing): Closing => ({ ok: true, value: { outcome: 'done', value } });

/**
 * Closes a pull request over
 * [REST](https://docs.github.com/en/rest/pulls/pulls#update-a-pull-request). GitHub takes no commit
 * with it, so the commit is compared before. It answers `closed` also while it merges in the
 * background, and the merge then still happens.
 */
export async function closePullRequest(
  request: HostingRequest,
  repository: Readonly<Record<'owner' | 'name', string>>,
  number: number,
  headCommit: string,
  now: () => number,
): Promise<Closing> {
  const read = async () => {
    const answer = await askGitHub(
      request,
      STATE_QUERY,
      { ...repository, number },
      StateAnswerSchema,
      now,
    );
    if (!answer.ok) {
      return answer;
    }

    const { data, errors } = answer.value;
    const pull = data.repository?.pullRequest;

    return pull ? { ok: true as const, value: pull } : withoutPullRequest(errors);
  };

  const before = await read();
  if (!before.ok || before.value === undefined) {
    return before;
  }

  const ended = endOf(before.value.state);
  if (ended !== undefined) {
    return done(ended);
  }

  if (before.value.headRefOid !== headCommit) {
    return done('other-commit');
  }

  const sent = await sendToGitHub(
    request,
    `pulls/${String(number)}`,
    { method: 'PATCH', body: { state: 'closed' } },
    now,
  );
  if (!sent.ok) {
    return sent;
  }

  if (sent.value !== 'no-answer') {
    const { status, body } = sent.value;
    if (status !== 200) {
      return { ok: true, value: { outcome: 'refused', reason: 'refused' } };
    }

    if (Value.Check(ClosedSchema, body)) {
      return done(body.merged ? 'merged' : 'closed');
    }
  }

  const after = await read();
  const found = after.ok && after.value ? endOf(after.value.state) : undefined;

  return found === undefined ? { ok: true, value: { outcome: 'unknown' } } : done(found);
}

function endOf(state: string): HostedClosing | undefined {
  switch (state) {
    case 'MERGED':
      return 'merged';
    case 'CLOSED':
      return 'closed';
    default:
      return undefined;
  }
}
