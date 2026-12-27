import type { ChangeRequestReference, HostRefusal } from '@nevo/specflow-contracts/specs';
import { Value } from 'typebox/value';

import type { HostingRequest, HostingResult, HostWrite, NewChangeRequestInput } from '../port';
import { plainText } from '../untrusted';
import {
  CreatedSchema,
  DraftAnswerSchema,
  ReadyAnswerSchema,
  RefusalSchema,
  TemplateAnswerSchema,
} from './answers';
import { askGitHub, sendToGitHub } from './client';
import { referenceOf } from './mapping';
import { DRAFT_QUERY, READY_MUTATION, TEMPLATE_QUERY } from './queries';

type Repository = Readonly<Record<'owner' | 'name', string>>;

const TEMPLATE_MAX = 50_000;
/** The one GitHub itself starts with. Others, in a folder, are chosen by a link. */
const TEMPLATE_FILE = /(?:^|\/)pull_request_template(?:\.\w+)?$/iu;

export async function readTemplate(
  request: HostingRequest,
  repository: Repository,
  now: () => number,
): Promise<HostingResult<string | undefined>> {
  const answer = await askGitHub(request, TEMPLATE_QUERY, repository, TemplateAnswerSchema, now);
  if (!answer.ok) {
    return answer;
  }

  const templates = answer.value.data.repository?.pullRequestTemplates ?? [];
  const body = templates.find(({ filename }) => TEMPLATE_FILE.test(filename ?? ''))?.body;

  return { ok: true, value: body == null ? undefined : plainText(body, TEMPLATE_MAX) };
}

/**
 * Creates one over [REST](https://docs.github.com/en/rest/pulls/pulls#create-a-pull-request): GraphQL
 * wants the id of the repository first. GitHub refuses a second open one of a branch into a base.
 */
export async function createPullRequest(
  request: HostingRequest,
  { branch, base, title, description, draft }: NewChangeRequestInput,
  now: () => number,
): Promise<HostingResult<HostWrite<ChangeRequestReference | 'exists'>>> {
  const sent = await sendToGitHub(
    request,
    'pulls',
    { method: 'POST', body: { title, body: description, head: branch, base, draft } },
    now,
  );
  if (!sent.ok) {
    return sent;
  }

  if (sent.value === 'no-answer') {
    return { ok: true, value: { outcome: 'unknown' } };
  }

  const { status, body } = sent.value;
  if (status === 201) {
    return {
      ok: true,
      value: Value.Check(CreatedSchema, body)
        ? { outcome: 'done', value: referenceOf(body.number, body.title, request.repository) }
        : { outcome: 'unknown' },
    };
  }

  const reason = status === 422 ? refusalOf(body) : 'refused';

  return {
    ok: true,
    value:
      reason === 'exists' ? { outcome: 'done', value: reason } : { outcome: 'refused', reason },
  };
}

/** GitHub says most reasons only as a text. It is recognised here and never shown. */
function refusalOf(body: unknown): Exclude<HostRefusal, 'host-failure'> | 'exists' {
  const errors = Value.Check(RefusalSchema, body) ? body.errors : [];
  const says = (text: RegExp) => errors.some(({ message }) => text.test(message ?? ''));
  const isInvalid = (name: string) =>
    errors.some(({ field, code }) => field === name && code === 'invalid');

  if (says(/pull request already exists/iu)) {
    return 'exists';
  }

  if (says(/draft pull requests are not supported/iu)) {
    return 'drafts-not-supported';
  }

  if (says(/no commits between/iu)) {
    return 'nothing-new';
  }

  return isInvalid('base') ? 'base-not-found' : isInvalid('head') ? 'branch-not-found' : 'refused';
}

export async function markPullRequestReady(
  request: HostingRequest,
  repository: Repository,
  number: number,
  branch: string,
  now: () => number,
): Promise<HostingResult<HostWrite<'ready'> | undefined>> {
  const read = async () => {
    const answer = await askGitHub(
      request,
      DRAFT_QUERY,
      { ...repository, number },
      DraftAnswerSchema,
      now,
    );

    return answer.ok
      ? { ok: true as const, value: answer.value.data.repository?.pullRequest }
      : answer;
  };

  const before = await read();
  if (!before.ok) {
    return before;
  }

  const pull = before.value;
  if (!pull || pull.isCrossRepository || pull.headRefName !== branch) {
    return { ok: true, value: undefined };
  }

  const done = { ok: true, value: { outcome: 'done', value: 'ready' } } as const;
  if (pull.state !== 'OPEN') {
    return { ok: true, value: { outcome: 'refused', reason: 'not-open' } };
  }

  if (!pull.isDraft) {
    return done;
  }

  const sent = await askGitHub(request, READY_MUTATION, { id: pull.id }, ReadyAnswerSchema, now);
  if (sent.ok) {
    return done;
  }

  const { kind } = sent.failure;
  if (kind !== 'timeout' && kind !== 'unreachable' && kind !== 'other') {
    return sent;
  }

  const after = await read();
  if (after.ok && after.value?.isDraft === false) {
    return done;
  }

  return {
    ok: true,
    value: kind === 'other' ? { outcome: 'refused', reason: 'refused' } : { outcome: 'unknown' },
  };
}
