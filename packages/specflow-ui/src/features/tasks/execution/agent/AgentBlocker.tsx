import type { ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Alert, Button, Typography } from '@nevo/ui';
import { useWorkspaces } from '../../../workspaces/read-model';
import { CopyAction } from '../specification/CopyAction';
import { NO_AGENT_REASONS, type UnavailableAgent } from './agentOption';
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

/** The blocker an unavailable agent option is explained by (`workflowExecution.agent.blocker.*`). */
export function blockerKeyOf(option: UnavailableAgent): string {
  if (option.reason === 'dirty-baseline') {
    return 'dirty';
  }

  if (option.reason === 'owner-work-uncommitted') {
    return 'ownerWork';
  }

  if ((NO_AGENT_REASONS as readonly string[]).includes(option.reason)) {
    return 'noAgent';
  }

  if (option.reason === 'provider-not-ready' && option.checking) {
    return 'providerChecking';
  }

  const keys: Partial<Record<UnavailableAgent['reason'], string>> = {
    'provider-not-ready': 'providerNotReady',
    'session-unavailable': 'sessionUnavailable',
    'checkout-busy': 'checkoutBusy',
    'agent-limit': 'agentLimit',
    demo: 'demo',
  };

  return keys[option.reason] ?? 'other';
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
 * What blocks the start, as one attention Alert: what, why and what to do, with the action that
 * resolves it (Check again) inside the alert, never in the dialog footer. A reason the UI has its
 * own words for is said in them (the agent limit), never the Runtime's English `detail`; the
 * Runtime's `detail` stays only where it says what the reason code alone cannot (which provider is
 * not ready and why, who holds the checkout). A configuration key an admin needs is not part of the
 * sentence: it is a secondary line under the hint.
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
}) {
  const { t } = useTranslation();
  const values = { step, role, startLabel: t('workflowExecution.now.start', { step }) };
  const unnamed = role === undefined;
  let key: string;
  let extra: ReactNode = null;
  let detail = false;
  let needsCheck = true;
  // The agent attempt the blocker is about, named by what it works on (a link) and its Session.
  let attempt:
    | {
        readonly body: string;
        readonly subject: CheckoutHold['subject'];
        readonly sessionId: string;
      }
    | undefined;
  let hint: string | undefined;
  // The project setting that governs the blocker, for whoever maintains the project.
  let setting: string | undefined;
  if (option.reason === 'dirty-baseline' || option.reason === 'owner-work-uncommitted') {
    key = option.reason === 'dirty-baseline' ? 'dirty' : 'ownerWork';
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
    detail = true;
  } else if (option.reason === 'session-unavailable') {
    key = 'sessionUnavailable';
  } else if (option.reason === 'checkout-busy') {
    key = 'checkoutBusy';
    detail = true;
    if (option.holder) {
      const unknown = option.holder.kind === 'agent-outcome-unknown';
      attempt = {
        body: unknown ? 'bodyHeldUnknown' : 'bodyHeld',
        subject: option.holder.subject,
        sessionId: option.holder.sessionId,
      };
      hint = unknown ? 'hintUnknown' : undefined;
    }
  } else if (option.reason === 'agent-limit') {
    key = 'agentLimit';
    setting = 'setting';
  } else if (option.reason === 'demo') {
    key = 'demo';
    needsCheck = false;
  } else {
    key = 'other';
  }

  const base = `workflowExecution.agent.blocker.${key}` as const;

  return (
    <Alert
      role={urgent ? 'alert' : 'status'}
      tone="attention"
      title={t(`${base}.title` as 'workflowExecution.agent.blocker.dirty.title', values)}
    >
      <div className="grid gap-2">
        <p>
          {attempt ? (
            <Trans
              i18nKey={`${base}.${attempt.body}` as 'workflowExecution.agent.blocker.dirty.body'}
              values={{ title: attempt.subject.title }}
              components={{ subject: <SubjectLink subject={attempt.subject} /> }}
            />
          ) : detail && option.detail ? (
            option.detail
          ) : urgent && key === 'providerNotReady' ? (
            t('workflowExecution.agent.blocker.providerNotReady.bodyRefused', values)
          ) : (
            t(
              `${base}.body${key === 'noAgent' && unnamed ? 'Unnamed' : ''}` as 'workflowExecution.agent.blocker.dirty.body',
              values,
            )
          )}
        </p>
        {extra}
        {attempt && attempt.sessionId !== '' ? (
          <AttemptSessionLine specId={attempt.subject.specId} sessionId={attempt.sessionId} />
        ) : null}
        <p>
          {t(
            `${base}.${hint ?? `hint${key === 'noAgent' && unnamed ? 'Unnamed' : ''}`}` as 'workflowExecution.agent.blocker.dirty.hint',
            values,
          )}
        </p>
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
    </Alert>
  );
}
