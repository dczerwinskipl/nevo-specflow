import type { ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Alert, Button, InlineNote, Typography } from '@nevo/ui';
import { Details } from '../../../../shared/actions';
import { GitOperationText } from '../../../git';
import { useWorkspaces } from '../../../workspaces/read-model';
import { CheckAgainButton } from './CheckAgainButton';
import { CopyAction } from '../specification/CopyAction';
import { NO_AGENT_REASONS, gitOperationOf, type UnavailableAgent } from './agentOption';
import { providerCheckResult, providerLimitWhy } from './agentBlockerKey';
import type { CheckoutWaitReason } from '@nevo/specflow-contracts/documents';
import type { CheckoutHold } from '@nevo/specflow-contracts/workflow';
import { AttemptSessionLine, SubjectLink } from './CheckoutHoldNote';

const MONO = 'font-mono text-content-primary [overflow-wrap:anywhere]';
/** At most this many changed files are named, as the Close dialog lists them; the rest are counted. */
const PATHS_SHOWN = 5;

/** The checkout's folder with Copy path, when the registered workspaces name it (`workspace.view`). */
function CheckoutPath({ specId }: { readonly specId: string }) {
  const { t } = useTranslation();
  const workspace = useWorkspaces().data?.workspaces.find((candidate) =>
    candidate.specifications.some((specification) => specification.specId === specId),
  );
  if (!workspace) {
    return null;
  }

  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 text-body-sm">
      <span className={MONO}>{workspace.path}</span>
      <CopyAction text={workspace.path} label={t('workflowExecution.close.repository.copyPath')} />
    </div>
  );
}

export function Paths({ option }: { readonly option: UnavailableAgent }) {
  const { t } = useTranslation();
  const paths = option.paths ?? [];
  const shown = paths.slice(0, PATHS_SHOWN);
  const more = (option.count ?? paths.length) - shown.length;

  return (
    <ul className="grid list-disc gap-0.5 pl-5 text-body-sm marker:text-content-muted">
      {shown.map((path) => (
        <li key={path} className={MONO}>
          {path}
        </li>
      ))}
      {more > 0 ? (
        <li className="list-none text-content-muted">
          {t('workflowExecution.agent.blocker.dirty.more', { count: more })}
        </li>
      ) : null}
    </ul>
  );
}

/**
 * What blocks the start, as one attention message: what, why and what to do, with the action that
 * resolves it (Check again) inside it, never in the dialog footer. A reason the UI has its
 * own words for is said in them (the agent limit, a `cause` the Runtime names), never the
 * Runtime's English `detail`; only the provider's own check result (why it is not ready) and the
 * Engine's sentence about a missing agent profile (which file, what to fix) are shown as they are. A configuration key an admin needs is not part of the sentence: it is a secondary
 * line under the hint.
 * `urgent` is a refusal of a start just sent (`role="alert"`); before that the explanation is a status.
 */
export function AgentBlocker({
  option,
  specId,
  step,
  role,
  checking,
  onCheckAgain,
  urgent = false,
  inDialog = false,
  filesWait,
}: {
  readonly option: UnavailableAgent;
  /** The Specification whose checkout is meant; absent before one exists (Create with an agent). */
  readonly specId?: string;
  readonly step: string;
  /** The agent role's name ("Implementer agent"); absent when the Runtime names none. */
  readonly role: string | undefined;
  readonly checking: boolean;
  /** Absent where another action checks again (Create's progress page: Run with agent). */
  readonly onCheckAgain?: (() => void) | undefined;
  readonly urgent?: boolean;
  /** The status of a dialog has no box of its own. */
  readonly inDialog?: boolean;
  /** Why the uncommitted files hold a start (`git.waits.runWithAgent`): who ends it, and where. */
  readonly filesWait?: CheckoutWaitReason | undefined;
}) {
  const { t, i18n } = useTranslation();
  const operation = gitOperationOf(option);
  if (operation) {
    return (
      <InlineNote
        announce={urgent ? 'alert' : 'status'}
        tone="attention"
        actions={
          onCheckAgain ? (
            <CheckAgainButton checking={checking} onCheckAgain={onCheckAgain} />
          ) : undefined
        }
      >
        <GitOperationText specId={specId} operation={operation} />
      </InlineNote>
    );
  }

  const values = { step, role, startLabel: t('workflowExecution.now.start', { step }) };
  const unnamed = role === undefined;
  let key: string;
  let extra: ReactNode = null;
  // The changed files hold the start: a dialog lists and explains them on request.
  const uncommitted =
    option.reason === 'dirty-baseline' ||
    option.reason === 'owner-work-uncommitted' ||
    option.reason === 'owner-state-uncommitted';
  // The provider's own check result, shown as it is; never the Runtime's own English sentence.
  let detail: string | undefined;
  // A body of the blocker's own for a fact the Runtime names (`cause`).
  let body: string | undefined;
  let needsCheck = true;
  // The agent attempt the blocker is about, named by what it works on (a link) and its Session.
  let attempt:
    | {
        readonly body: string;
        readonly subject: Extract<CheckoutHold, { readonly subject: unknown }>['subject'];
        readonly sessionId: string;
      }
    | undefined;
  let hint: string | undefined;
  // The project setting that governs the blocker, for whoever maintains the project.
  let setting: string | undefined;
  if (uncommitted) {
    key =
      option.reason === 'dirty-baseline'
        ? 'dirty'
        : option.reason === 'owner-work-uncommitted'
          ? 'ownerWork'
          : 'ownerState';
    if (option.reason === 'dirty-baseline' && option.leftBy) {
      // The files are what a stopped or taken-over agent attempt left, not changes from outside.
      attempt = {
        body: option.leftBy.ended === 'taken-over' ? 'bodyTakenOver' : 'bodyStopped',
        subject: option.leftBy.subject,
        sessionId: option.leftBy.sessionId,
      };
    }

    extra = (
      <>
        <Paths option={option} />
        {specId !== undefined ? <CheckoutPath specId={specId} /> : null}
      </>
    );
  } else if ((NO_AGENT_REASONS as readonly string[]).includes(option.reason)) {
    key = 'noAgent';
  } else if (option.reason === 'provider-not-ready' && option.checking) {
    // Only the Runtime's first check of the provider is pending (it just started): nothing to fix,
    // and the page checks again by itself (dogfood round 5, D6).
    key = 'providerChecking';
  } else if (option.reason === 'provider-not-ready') {
    key = 'providerNotReady';
    detail = providerCheckResult(option);
    body =
      option.cause === 'sessions-disabled'
        ? 'bodySessionsDisabled'
        : option.cause === 'provider-not-enabled'
          ? 'bodyNotEnabled'
          : option.cause === 'agent-unavailable'
            ? 'bodyUnavailable'
            : undefined;
    if (option.cause === 'sessions-disabled') {
      hint = 'hintSessionsDisabled';
      setting = 'settingSessionsDisabled';
    } else if (option.cause === 'provider-limit') {
      detail = providerLimitWhy(option, t, i18n.language);
      hint = 'hintProviderLimit';
    } else if (option.cause === 'agent-unavailable') {
      hint = 'hintUnavailable';
    }
  } else if (option.reason === 'session-unavailable') {
    key = 'sessionUnavailable';
  } else if (option.reason === 'checkout-busy') {
    key = 'checkoutBusy';
    if (option.cause === 'attempt-working') {
      body = 'bodyOwnAttempt';
    } else if (option.cause === 'attempt-outcome-unknown') {
      body = 'bodyUnknown';
      hint = 'hintUnknown';
    } else if (option.cause === 'holder-outcome-unknown') {
      // No subject and no Session to open: nothing to check but the checkout itself.
      body = 'bodyHolderUnknown';
      hint = 'hintHolderUnknown';
    }

    if (option.holder) {
      const unknown = option.holder.kind === 'agent-outcome-unknown';
      if (!('subject' in option.holder)) {
        body = unknown ? 'bodyHolderUnknown' : 'body';
        hint = unknown ? 'hintHolderUnknown' : undefined;
      } else {
        attempt = {
          body: unknown ? 'bodyHeldUnknown' : 'bodyHeld',
          subject: option.holder.subject,
          sessionId: option.holder.sessionId,
        };
        hint = unknown ? 'hintUnknown' : undefined;
      }
    }
  } else if (option.reason === 'agent-limit') {
    key = 'agentLimit';
    if (option.cause === 'holder-outcome-unknown') {
      // A place is not taken by work that ends by itself: the owner settles that agent's outcome.
      body = 'bodyHolderUnknown';
      hint = 'hintHolderUnknown';
    } else {
      setting = 'setting';
    }
  } else if (option.reason === 'profile-missing') {
    // The Engine's sentence names the archetype, the file and what to fix.
    key = 'profileMissing';
    detail = option.detail;
  } else if (option.reason === 'demo') {
    key = 'demo';
    needsCheck = false;
  } else {
    key = 'other';
  }

  const base = `workflowExecution.agent.blocker.${key}` as const;

  const title = t(`${base}.title` as 'workflowExecution.agent.blocker.dirty.title', values);
  const more =
    key === 'ownerWork' ? t('workflowExecution.agent.blocker.ownerWork.hintMore') : undefined;
  const explanation = (
    <p>
      {attempt ? (
        <Trans
          i18nKey={`${base}.${attempt.body}` as 'workflowExecution.agent.blocker.dirty.body'}
          values={{ title: attempt.subject.title }}
          components={{ subject: <SubjectLink subject={attempt.subject} /> }}
        />
      ) : body ? (
        t(`${base}.${body}` as 'workflowExecution.agent.blocker.dirty.body', values)
      ) : urgent && key === 'providerNotReady' && !detail ? (
        t('workflowExecution.agent.blocker.providerNotReady.bodyRefused', values)
      ) : (
        (detail ??
        t(
          `${base}.body${key === 'noAgent' && unnamed ? 'Unnamed' : ''}` as 'workflowExecution.agent.blocker.dirty.body',
          values,
        ))
      )}
    </p>
  );
  const session =
    attempt && attempt.sessionId !== '' ? (
      <AttemptSessionLine specId={attempt.subject.specId} sessionId={attempt.sessionId} />
    ) : null;
  const remedy = t(
    `${base}.${hint ?? `hint${key === 'noAgent' && unnamed ? 'Unnamed' : ''}`}` as 'workflowExecution.agent.blocker.dirty.hint',
    values,
  );
  const liveRole = urgent ? 'alert' : 'status';

  if (inDialog && uncommitted) {
    // The work of an unfinished agent is never for the owner to undo, and another Specification's
    // files cannot be committed here.
    const elsewhere = key === 'dirty' && filesWait === 'other-specification';
    const line =
      key === 'ownerState'
        ? remedy
        : elsewhere
          ? t('workflowExecution.agent.blocker.uncommittedHintOtherSpecification')
          : key === 'dirty' && filesWait === 'attempt-open'
            ? t('workflowExecution.agent.blocker.uncommittedHintAttemptOpen')
            : t('workflowExecution.agent.blocker.uncommittedHint');

    return (
      <InlineNote
        announce={liveRole}
        tone="attention"
        title={t('workflowExecution.close.uncommitted.title')}
        actions={
          onCheckAgain ? (
            <CheckAgainButton checking={checking} onCheckAgain={onCheckAgain} />
          ) : undefined
        }
        details={
          <Details
            label={t('workflowExecution.work.viewFiles', {
              count: option.count ?? option.paths?.length ?? 0,
            })}
          >
            <div className="grid gap-2">
              {/* It would say that they changed outside SpecFlow. */}
              {elsewhere ? null : explanation}
              {extra}
              {session}
              {more ? <p>{more}</p> : null}
            </div>
          </Details>
        }
      >
        {line}
      </InlineNote>
    );
  }

  const Message = inDialog ? InlineNote : Alert;

  return (
    <Message role={liveRole} tone="attention" title={title}>
      <div className="grid gap-2">
        {explanation}
        {extra}
        {session}
        <p>{more ? `${remedy} ${more}` : remedy}</p>
        {setting ? (
          <Typography as="p" variant="body-sm" className="text-content-secondary">
            <Trans
              i18nKey={`${base}.${setting}` as 'workflowExecution.agent.blocker.agentLimit.setting'}
              components={{ code: <span className="font-mono [overflow-wrap:anywhere]" /> }}
            />
          </Typography>
        ) : null}
        {needsCheck && onCheckAgain ? (
          <div className="flex flex-wrap gap-2 pt-1">
            <Button
              size="sm"
              variant="secondary"
              leadingIcon="refresh"
              onClick={onCheckAgain}
              disabled={checking}
              aria-busy={checking}
            >
              {checking
                ? t('workflowExecution.agent.checkingAgain')
                : t('workflowExecution.agent.checkAgain')}
            </Button>
          </div>
        ) : null}
      </div>
    </Message>
  );
}
