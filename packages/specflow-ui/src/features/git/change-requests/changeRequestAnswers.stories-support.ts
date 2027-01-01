import type {
  BranchRemoteErrorBody,
  ChangeRequestCreationStage,
  CreateChangeRequestResult,
  MergeChangeRequestResult,
  ReadyChangeRequestResult,
} from '@nevo/specflow-contracts/specs';
import { ApiError, type ApiErrorKind } from '../../../api';
import { HOOK_REFUSAL, remoteRefusal } from '../remote/remote.stories-support';
import {
  LONG_COMMIT_BODY,
  LONG_DESCRIPTION,
  PUSHED,
  changeRequestScenarios,
  github,
  newPullRequest,
  squashMessage,
  type ChangeRequestScenario,
  type ChangeRequestWrites,
} from './changeRequests.stories-support';

/*
 * What the Runtime answers to a request that changes something on the host (ADR 0048), and which
 * scenario its reads tell after it.
 */

/** 250 characters. */
export const LONG_TITLE =
  `${'feat(booking): reservation form with an availability check, a waiting list, reminders in the time zone of the guest, a summary for the reception desk and one calendar for all the rooms of the building, '.padEnd(200)}also with the rooms that are closed for a renovation now`.slice(
    0,
    250,
  );
const LONG_BRANCH = 'feature/nevo-128-reservation-form-with-an-availability-check-and-reminders';

const pending = () => new Promise<never>(() => undefined);
const rejects = (error: unknown) => () => Promise.reject(error as Error);

/** A request whose answer never came: a proxy or a tunnel cut it. */
export const lostAnswer = (): ApiError =>
  new ApiError({
    kind: 'timeout',
    operation: 'git.change-requests.merge',
    outcome: 'unknown',
    retryable: false,
  });

const refusedAs = (kind: ApiErrorKind) =>
  new ApiError({
    kind,
    operation: 'git.change-requests.merge',
    outcome: 'not-applied',
    retryable: false,
  });

const refusal = (code: BranchRemoteErrorBody['code'], body: Partial<BranchRemoteErrorBody> = {}) =>
  remoteRefusal({ error: code, code, ...body }, code === 'PUSH_FAILED' ? 503 : 409);

type NotMerged = Extract<MergeChangeRequestResult, { result: 'not-merged' }>;

const merges = (
  answer: MergeChangeRequestResult,
  then?: ChangeRequestScenario,
): ChangeRequestWrites => ({
  merge: () => Promise.resolve(answer),
  ...(then ? { then } : {}),
});
const refuses = (
  reason: NotMerged['reason'],
  more: Partial<NotMerged> = {},
  then?: ChangeRequestScenario,
) => merges({ result: 'not-merged', reason, ...more }, then);

/** Refused at `stage`, which the page has read by then. */
const pushFails = (
  stage: ChangeRequestCreationStage,
  failure: NonNullable<BranchRemoteErrorBody['failure']>,
): ChangeRequestWrites => ({
  create: async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));

    throw refusal('PUSH_FAILED', { failure });
  },
  form: () => Promise.resolve(newPullRequest({ kind: 'commits', commits: 5 })),
  stage: () => stage,
});

const [reviewed] = changeRequestScenarios.review.changeRequests;

const REFERENCE = {
  number: 82,
  reference: '#82',
  title: 'feat: calendar and reservations',
  url: 'https://github.com/nevo/app/pull/82',
};

const creates = (
  answer: CreateChangeRequestResult,
  then?: ChangeRequestScenario,
): ChangeRequestWrites & Required<Pick<ChangeRequestWrites, 'create'>> => ({
  create: () => Promise.resolve(answer),
  ...(then ? { then } : {}),
});
const withPush = () => Promise.resolve(newPullRequest({ kind: 'commits', commits: 5 }));
const withoutPush = () => Promise.resolve(newPullRequest());
/** Creates one with a push first, and never answers. */
const createsAt = (
  stage: ChangeRequestCreationStage,
  description?: string,
): ChangeRequestWrites => ({
  form: () => withDescription(description, { kind: 'commits', commits: 5 }),
  create: pending,
  stage: () => stage,
});
const withDescription = (
  description: string | undefined,
  push?: Parameters<typeof newPullRequest>[0],
) => {
  const answer = newPullRequest(push);

  return Promise.resolve({
    ...answer,
    form: { ...answer.form!, ...(description === undefined ? {} : { description }) },
  });
};

const notCreated = (
  reason: Extract<CreateChangeRequestResult, { result: 'not-created' }>['reason'],
  pushed = true,
) => creates({ result: 'not-created', pushed, reason });

const readies = (
  answer: ReadyChangeRequestResult,
  then?: ChangeRequestScenario,
): ChangeRequestWrites => ({
  ready: () => Promise.resolve(answer),
  ...(then ? { then } : {}),
});

const says = (text: Parameters<typeof squashMessage>[1]) => ({
  ...merges({ result: 'merged' }, 'merged-now'),
  squashMessage: () => Promise.resolve(squashMessage(undefined, text)),
});

export const changeRequestAnswers = {
  // The text of a squash commit, before the merge.
  'text-loading': { squashMessage: pending },
  'text-long': says({ commitBody: LONG_COMMIT_BODY }),
  /** The pull request has no description, and its commits one author. */
  'text-none': says({ commitBody: '' }),
  'text-authors-incomplete': says({ authorsIncomplete: true }),
  'text-none-authors-incomplete': says({ commitBody: '', authorsIncomplete: true }),
  'text-unread': { squashMessage: rejects(refusedAs('server')) },
  'text-forbidden': { squashMessage: rejects(refusedAs('forbidden')) },
  'text-not-found': { squashMessage: rejects(refusedAs('not-found')) },
  /** Somebody pushed: the pull request, read again, can still be merged, or not, or does not come. */
  'text-pushed': { ...says({ headCommit: PUSHED }), readPushed: () => Promise.resolve() },
  'text-pushed-blocked': { ...says({ headCommit: PUSHED }), pushed: 'review' },
  'text-pushed-host-silent': { ...says({ headCommit: PUSHED }), pushed: 'unreachable-ready' },
  'text-pushed-unread': { ...says({ headCommit: PUSHED }), pushed: 'runtime-failed' },
  /** Of other commits, also after the pull request was read again. */
  'text-of-others': says({ headCommit: 'c3'.repeat(20) }),
  'text-host-silent': {
    squashMessage: () =>
      Promise.resolve({ status: 'available', provider: github, failure: { kind: 'timeout' } }),
  },
  merging: { merge: pending },
  merged: merges({ result: 'merged' }, 'merged-now'),
  'merged-other-commit': merges(
    { result: 'merged', headCommit: '1a2b3c4d'.repeat(5) },
    'merged-now',
  ),
  /** Merged for sure, and the reads after it do not show it: old ones, or none. */
  'merged-read-older': merges({ result: 'merged' }),
  'merged-unread': merges({ result: 'merged' }, 'unreachable-ready'),
  'merged-other-commit-unread': merges(
    { result: 'merged', headCommit: '1a2b3c4d'.repeat(5) },
    'unreachable-ready',
  ),
  'merge-queued': merges({ result: 'queued' }, 'queued'),
  'merge-queued-read-older': merges({ result: 'queued' }),
  'merge-ci-changed-unread': refuses('ci-changed', {}, 'unreachable-ready'),
  'merge-not-confirmed': merges({ result: 'not-confirmed' }),
  'merge-unknown': merges({ result: 'unknown' }, 'unreachable-ready'),
  'merge-other': merges({ result: 'other-merge', method: 'rebase' }),
  'merge-closing': { merge: rejects(refusal('CHANGE_REQUEST_BUSY', { reason: 'closing' })) },
  'merge-busy': { merge: rejects(refusal('CHANGE_REQUEST_BUSY')) },
  'merge-lost': { merge: rejects(lostAnswer()) },
  'merge-lost-merged': { merge: rejects(lostAnswer()), then: 'merged-now' },
  'merge-new-commits': refuses('new-commits', {}, 'running'),
  'merge-changed': refuses('changed'),
  'merge-ci-changed': refuses('ci-changed', {}, 'none-required'),
  'merge-blocked': refuses('blocked', { changeRequest: reviewed }, 'review'),
  'merge-checking': refuses('checking', {}, 'checking'),
  'merge-not-open': refuses('not-open', {}, 'closed'),
  'merge-refused': refuses('refused'),
  'merge-auth': refuses('host-failure', {
    failure: { kind: 'auth', signIn: { command: 'gh auth login --hostname github.com' } },
  }),
  'merge-moved': refuses('host-failure', { failure: { kind: 'moved' } }),
  /** After the dialog can be closed: the page has the answer. */
  'merge-moved-late': {
    merge: async () => {
      await new Promise((resolve) => setTimeout(resolve, 1500));

      return { result: 'not-merged', reason: 'host-failure', failure: { kind: 'moved' } };
    },
  },
  'merge-forbidden': { merge: rejects(refusedAs('forbidden')) },
  'merge-not-found': { merge: rejects(refusedAs('not-found')) },
  'merge-not-sent': { merge: rejects(refusedAs('server')) },

  /** Without a push it has one step. */
  creating: { create: pending },
  'creating-check': createsAt('checking'),
  'creating-push': createsAt('pushing'),
  'creating-create': createsAt('creating'),
  /** The Runtime tells no step. */
  'creating-unknown': createsAt('unknown'),
  'creating-long': createsAt('pushing', LONG_DESCRIPTION),
  'creating-empty': createsAt('pushing', ''),
  created: creates({ result: 'created', pushed: true, changeRequest: REFERENCE }, 'created-now'),
  'created-with-push': {
    ...creates({ result: 'created', pushed: true, changeRequest: REFERENCE }, 'created-now'),
    form: withPush,
  },
  'create-exists': creates({ result: 'exists', pushed: true, changeRequest: REFERENCE }, 'running'),
  'create-no-drafts': {
    ...notCreated('drafts-not-supported'),
    form: withPush,
    formAfter: withoutPush,
  },
  'create-nothing-new': notCreated('nothing-new', false),
  'create-no-base': notCreated('base-not-found', false),
  'create-no-branch': {
    ...notCreated('branch-not-found', false),
    form: () => Promise.resolve(newPullRequest({ kind: 'new-branch', commits: 5 })),
  },
  'create-refused': { ...notCreated('refused'), form: withPush, formAfter: withoutPush },
  /** Somebody committed after the push: the form, read again, has that commit. */
  'create-refused-moved-on': {
    ...notCreated('refused'),
    form: withPush,
    formAfter: () => {
      const answer = newPullRequest();

      return Promise.resolve({ ...answer, form: { ...answer.form!, head: 'b2'.repeat(20) } });
    },
  },
  /** Refused before the push the form had. */
  'create-refused-early': {
    create: async () => {
      // The page has read the stage by then.
      await new Promise((resolve) => setTimeout(resolve, 100));

      return { result: 'not-created', pushed: false, reason: 'base-not-found' };
    },
    form: withPush,
    stage: () => 'checking',
  },
  'create-moved': creates({
    result: 'not-created',
    pushed: false,
    reason: 'host-failure',
    failure: { kind: 'moved' },
  }),
  'create-unknown': { ...creates({ result: 'unknown', pushed: true }), form: withPush },
  'create-lost': { create: rejects(lostAnswer()) },
  /** It was created, or only the push was done. */
  'create-lost-created': { create: rejects(lostAnswer()), form: withPush, then: 'created-now' },
  'create-lost-pushed': {
    create: rejects(lostAnswer()),
    form: withPush,
    formAfter: withoutPush,
  },
  'form-long-title': {
    form: () => {
      const answer = newPullRequest({ kind: 'commits', commits: 5 });

      return Promise.resolve({
        ...answer,
        form: { ...answer.form!, title: LONG_TITLE, branch: LONG_BRANCH },
      });
    },
    create: pending,
    stage: () => 'pushing',
  },
  'create-closing': { create: rejects(refusal('CHANGE_REQUEST_BUSY', { reason: 'closing' })) },
  'create-busy': { create: rejects(refusal('CHANGE_REQUEST_BUSY')) },
  'create-stale': {
    create: rejects(refusal('CHANGE_REQUEST_STALE')),
    form: () => Promise.resolve(newPullRequest({ kind: 'commits', commits: 6 })),
  },
  /** Somebody pushed: the branch has to be pulled first, so there is no form any more. */
  'create-stale-without-form': {
    create: rejects(refusal('CHANGE_REQUEST_STALE')),
    then: 'none',
  },
  'create-pull-first': {
    create: rejects(refusal('CHANGE_REQUEST_UNAVAILABLE', { reason: 'pull-first' })),
    then: 'first-after-pull',
  },
  'create-unavailable': {
    create: rejects(refusal('CHANGE_REQUEST_UNAVAILABLE')),
    form: () => Promise.resolve(newPullRequest()),
  },
  'create-push-first': {
    create: rejects(refusal('PUSH_CONFIRMATION_REQUIRED')),
    form: withPush,
  },
  'create-push-failed': pushFails('pushing', {
    kind: 'auth',
    detail: "fatal: Authentication failed for 'https://github.com/nevo/app.git/'",
  }),
  /** The push may have arrived. */
  'create-push-timeout': pushFails('pushing', { kind: 'timeout' }),
  /** The fetch before the push. */
  'create-fetch-before-push-failed': pushFails('checking', { kind: 'auth' }),
  /** The remote could not be read for a branch without a push. */
  'create-fetch-failed': {
    create: rejects(refusal('PUSH_FAILED', { failure: { kind: 'auth' } })),
  },
  /** Pushed; then somebody else pushed too, and the remote could not be fetched. */
  'create-fetch-after-push-failed': {
    create: rejects(
      refusal('PUSH_FAILED', {
        pushed: true,
        failure: { kind: 'unreachable', detail: 'fatal: Could not resolve host: github.com' },
      }),
    ),
    form: withPush,
    formAfter: withoutPush,
  },
  /** Pushed; then somebody else pushed too: there is no form any more. */
  'create-pull-first-after-push': {
    create: rejects(refusal('CHANGE_REQUEST_UNAVAILABLE', { reason: 'pull-first', pushed: true })),
    form: withPush,
    formAfter: () =>
      Promise.resolve({ status: 'available', provider: github, create: 'pull-first' }),
  },
  /** Somebody opened #82 into `main` meanwhile, and `release` was asked for: nothing new is offered. */
  'create-other-open': {
    create: rejects(refusal('CHANGE_REQUEST_STALE')),
    form: () => {
      const answer = newPullRequest();

      return Promise.resolve({ ...answer, form: { ...answer.form!, base: 'release' } });
    },
    formAfter: () => Promise.resolve({ status: 'available', provider: github }),
    then: 'created-now',
  },
  'create-push-rejected': { create: rejects(refusal('PUSH_REJECTED')), form: withPush },
  // Nothing was sent, so the form still has the push.
  'create-hook': { create: rejects(remoteRefusal(HOOK_REFUSAL)), form: withPush },
  'form-push': { form: withPush },
  'form-new-branch': {
    form: () => Promise.resolve(newPullRequest({ kind: 'new-branch', commits: 5 })),
  },
  /** The remote has every commit of it on other branches. */
  'form-new-branch-empty': {
    form: () => Promise.resolve(newPullRequest({ kind: 'new-branch', commits: 0 })),
  },
  'form-push-empty': {
    form: () => Promise.resolve(newPullRequest({ kind: 'commits', commits: 0 })),
  },
  'form-long': { form: () => withDescription(LONG_DESCRIPTION) },
  'form-empty': { form: () => withDescription('') },
  'form-unread': { form: rejects(refusedAs('server')) },
  'form-loading': { form: pending },

  'ready-pending': { ready: pending },
  ready: readies({ result: 'ready' }, 'passed'),
  'ready-refused': readies({ result: 'not-changed', reason: 'refused' }),
  'ready-unknown': readies({ result: 'unknown' }),
} satisfies Record<string, ChangeRequestWrites>;

export type ChangeRequestAnswer = keyof typeof changeRequestAnswers;
