import {
  HOSTING_UNAVAILABLE_REASONS,
  type ChangeRequestReference,
  type CreateChangeRequestResult,
  type HostingProvider,
  type NewChangeRequest,
} from '@nevo/specflow-contracts/specs';
import { isApiError } from '../../../../api';
import { message, type Message } from '../../../../i18n/message';
import type { KnownCreationStage } from '../../read-model';
import {
  blockedText,
  branchRemoteRefusal,
  isRefusedByClosing,
  pushNotice,
} from '../../remote/outcomes';
import { hostRefusalText } from '../hostFailure';

type Refused = Extract<CreateChangeRequestResult, { result: 'not-created' }>;

/** What stands over the form: it was not created, and the user can correct it and try again. */
export interface CreateNote {
  readonly title: Message;
  readonly details: readonly (Message | string)[];
  /** What Git printed. */
  readonly printed?: string | undefined;
  readonly signIn?: ReturnType<typeof hostRefusalText>['signIn'];
  /** The step it stopped at, where the request had more than one. */
  readonly failedAt?: KnownCreationStage | undefined;
  /** It is about the form, which has changed: it says nothing where there is none any more. */
  readonly ofForm?: boolean;
}

/** What came of a request to create one. `created` is not here: the new one stands in the list. */
export type CreateOutcome =
  /** `pushed`: the push is done, only the rest is left. */
  | { readonly kind: 'note'; readonly note: CreateNote; readonly pushed?: boolean }
  | {
      readonly kind: 'exists';
      readonly pushed: boolean;
      readonly changeRequest?: ChangeRequestReference | undefined;
    }
  /** It can exist. `silent`: who did not answer. */
  | {
      readonly kind: 'unknown';
      readonly pushed: boolean;
      readonly silent: 'host' | 'specflow';
      readonly at: number;
    }
  /** Another request creates one of the branch. */
  | { readonly kind: 'busy'; readonly at: number };

const PUSHED = message('git.changeRequests.create.pushed');
const notCreated = ({ term }: HostingProvider) =>
  message(`git.changeRequests.create.notCreated.${term}`);

function refusalOf(
  { reason, failure }: Refused,
  { branch, base }: { readonly branch: string; readonly base: string },
  provider: HostingProvider,
  now: number,
  locale: string,
): Pick<CreateNote, 'signIn'> & { readonly text: Message } {
  const values = { provider: provider.name, base, branch };
  switch (reason) {
    case 'host-failure':
      return failure
        ? hostRefusalText(failure, provider, now, locale)
        : { text: message('git.changeRequests.create.refusal.refused', values) };
    case 'not-open':
      return { text: message('git.changeRequests.create.refusal.refused', values) };
    default:
      return { text: message(`git.changeRequests.create.refusal.${reason}`, values) };
  }
}

export function outcomeOfAnswer(
  answer: Exclude<CreateChangeRequestResult, { result: 'created' }>,
  sent: {
    readonly branch: string;
    readonly base: string;
    /** The push the request allowed. */
    readonly push?: string | undefined;
    /** What the Runtime last said it does. */
    readonly stage: KnownCreationStage | undefined;
  },
  provider: HostingProvider,
  now: number,
  locale: string,
): CreateOutcome {
  const { pushed } = answer;
  switch (answer.result) {
    case 'exists':
      return { kind: 'exists', pushed, changeRequest: answer.changeRequest };
    case 'unknown':
      return { kind: 'unknown', pushed, silent: 'host', at: now };
    case 'not-created': {
      const { text, signIn } = refusalOf(answer, sent, provider, now, locale);

      return {
        kind: 'note',
        pushed,
        note: {
          title: notCreated(provider),
          details: [...(pushed ? [PUSHED] : []), text],
          ...(signIn ? { signIn } : {}),
          // Where it stopped is said only when the answer or the Runtime told it.
          ...(sent.push ? { failedAt: pushed ? 'creating' : sent.stage } : {}),
        },
      };
    }
  }
}

/** Refusals of the push the screen of the branch explains; here they need a word of their own. */
const PUSH_REFUSALS = {
  PUSH_REJECTED: 'rejected',
  PUSH_BLOCKED: 'blocked',
  PUSH_BUSY: 'busy',
  PUSH_NO_REMOTE: 'noRemote',
} as const;

export function outcomeOfError(
  error: unknown,
  provider: HostingProvider,
  remote: string,
  now: number,
  /** Of a request with a push before it: what the Runtime last said it does. */
  sent: { readonly stage: KnownCreationStage | undefined } | undefined,
): CreateOutcome {
  const body = branchRemoteRefusal(error);
  const code = body?.code;
  // Whatever stopped it then, the push did not fail, and only the rest is left.
  const pushed = body?.pushed === true;
  const done = pushed ? [PUSHED] : [];
  const afterPush = pushed ? { failedAt: 'creating' as const } : {};
  // Also when the stage says so alone: the bar does not go back.
  const isPushing = sent !== undefined && !pushed && sent.stage !== 'creating';
  const note = (title: Message, details: CreateNote['details']): CreateOutcome => ({
    kind: 'note',
    pushed,
    note: { title, details: [...done, ...details], ...afterPush },
  });
  const notPushed = (
    details: CreateNote['details'],
    printed?: string,
    isCertain = true,
  ): CreateOutcome => ({
    kind: 'note',
    pushed,
    note: {
      title:
        isPushing && isCertain
          ? message('git.changeRequests.create.notPushed')
          : notCreated(provider),
      details: [...done, ...details],
      ...(printed === undefined ? {} : { printed }),
      ...(sent && !pushed
        ? { failedAt: isPushing && isCertain ? 'pushing' : sent.stage }
        : afterPush),
    },
  });
  // The form was read again: what it shows now is what is asked for.
  const checkForm = (title: Message): CreateOutcome => ({
    kind: 'note',
    pushed,
    note: {
      title,
      details: [...done, message('git.changeRequests.create.checkForm')],
      ofForm: true,
      ...afterPush,
    },
  });

  switch (code) {
    case 'CHANGE_REQUEST_BUSY':
      return isRefusedByClosing(error)
        ? note(notCreated(provider), [message('git.page.cause.closing')])
        : { kind: 'busy', at: now };
    case 'CHANGE_REQUEST_STALE':
      return checkForm(message('git.changeRequests.create.stale'));
    case 'PUSH_CONFIRMATION_REQUIRED':
      return checkForm(message('git.changeRequests.create.needsPush'));
    case 'CHANGE_REQUEST_UNAVAILABLE':
      return note(notCreated(provider), [unavailableText(reasonIn(body), provider, remote)]);
  }

  if (body?.code === 'PUSH_FAILED') {
    const printed = body.failure?.detail ?? body.detail;
    // A push whose connection broke may have arrived, and before the push only a fetch can fail.
    const isCertain = sent?.stage === 'pushing' && body.failure?.kind === 'auth';

    return notPushed(
      [
        message(`git.changeRequests.create.push.failed.${body.failure?.kind ?? 'other'}`, {
          remote,
        }),
      ],
      printed,
      isCertain,
    );
  }

  if (code?.startsWith('PUSH_')) {
    const said = pushNotice(error, remote);
    const own = PUSH_REFUSALS[code as keyof typeof PUSH_REFUSALS];

    return notPushed(
      [said?.text ?? message(`git.changeRequests.create.push.${own}`, { remote })],
      said?.detail,
    );
  }

  const blocked = blockedText(error);
  if (blocked) {
    return note(notCreated(provider), [blocked]);
  }

  // After a push nothing was asked of the host, whatever the error is called.
  if (!pushed && (!isApiError(error) || error.outcome === 'unknown')) {
    return { kind: 'unknown', pushed: false, silent: 'specflow', at: now };
  }

  return note(notCreated(provider), [
    isApiError(error) && error.kind === 'forbidden'
      ? message('git.remote.pushForbidden')
      : message('git.changeRequests.create.notSent'),
  ]);
}

const reasonIn = (body: unknown): string | undefined =>
  typeof body === 'object' && body !== null && 'reason' in body && typeof body.reason === 'string'
    ? body.reason
    : undefined;

/** Why none makes sense now. Without a reason no push can send the branch. */
function unavailableText(
  reason: string | undefined,
  { term }: HostingProvider,
  remote: string,
): Message {
  switch (reason) {
    case 'agent-working':
    case 'update-first':
      return message(`git.changeRequests.create.${reason}.${term}`);
    // Pull, a merge, or neither: the Repository page behind the dialog tells which.
    case 'pull-first':
      return message('git.changeRequests.create.pullFirst', { remote });
    case 'nothing-new':
      return message('git.changeRequests.create.nothingNew');
    case 'fork':
      return message('git.changeRequests.create.fork', { remote });
    default:
      return message(
        HOSTING_UNAVAILABLE_REASONS.some((one) => one === reason)
          ? 'git.changeRequests.create.noHost'
          : 'git.changeRequests.create.cannotSend',
      );
  }
}

/** Why there is no form: nothing to propose now, or the host does not say. */
export function unavailableReason(
  answer: NewChangeRequest,
  remote: string,
  now: number,
  locale: string,
): Pick<CreateNote, 'signIn'> & { readonly text: Message } {
  if (answer.status === 'unavailable') {
    return { text: message('git.changeRequests.create.noHost') };
  }

  const { create, failure, provider } = answer;
  if (create !== undefined) {
    return { text: unavailableText(create, provider, remote) };
  }

  return failure
    ? hostRefusalText(failure, provider, now, locale)
    : { text: message('git.changeRequests.create.cannotSend') };
}
