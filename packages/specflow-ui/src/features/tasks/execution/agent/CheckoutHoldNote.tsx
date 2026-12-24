import { Link, useRouter } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { InlineNote } from '@nevo/ui';
import type { CheckoutHold } from '@nevo/specflow-contracts/workflow';
import { SessionLink } from '../../../sessions';
import { useSessionFacts } from './useSessionFacts';

const STRONG = 'font-medium text-content-primary';

/** What an agent attempt works on (a Specification, or a Task with `taskId`), with its title. */
type AttemptSubject = Extract<CheckoutHold, { readonly subject: unknown }>['subject'];

/** The subject an agent attempt works on, as a link to its page where a router exists. */
export function SubjectLink({ subject }: { readonly subject: AttemptSubject }) {
  const router = useRouter({ warn: false });
  const { specId, taskId, title } = subject;
  if (!router) {
    return <span className={STRONG}>{title}</span>;
  }

  const className = 'text-content-link underline-offset-2 hover:underline';

  return taskId === undefined ? (
    <Link
      to="/specs/$specId"
      params={{ specId }}
      search={{ collection: 'current' }}
      className={className}
    >
      {title}
    </Link>
  ) : (
    <Link
      to="/specs/$specId/tasks/$taskId"
      params={{ specId, taskId }}
      search={{ collection: 'current' }}
      className={className}
    >
      {title}
    </Link>
  );
}

/**
 * "Session: <title>" of an agent attempt, its title (which names the step and attempt) as a link to
 * the Session, read as every link to the agent's Session reads it.
 */
export function AttemptSessionLine({
  specId,
  sessionId,
}: {
  readonly specId: string;
  readonly sessionId: string;
}) {
  const { t } = useTranslation();
  const { title } = useSessionFacts(specId, sessionId);

  return (
    <p>
      {t('workflowExecution.checkoutHold.session')}{' '}
      <SessionLink sessionId={sessionId} title={title} />
    </p>
  );
}

/** The same line inside a sentence's paragraph. */
export function HoldSessionLine({
  specId,
  sessionId,
  title,
  linkClassName,
}: {
  readonly specId: string;
  readonly sessionId: string;
  /** The Session's name where the screen already shows it under one; absent: its title. */
  readonly title?: string | undefined;
  readonly linkClassName?: string;
}) {
  const { t } = useTranslation();
  const facts = useSessionFacts(specId, sessionId);

  return (
    <>
      {' '}
      {t('workflowExecution.checkoutHold.session')}{' '}
      <SessionLink
        sessionId={sessionId}
        title={title ?? facts.title}
        {...(linkClassName ? { className: linkClassName } : {})}
      />
    </>
  );
}

/**
 * Another subject's agent holds this subject's checkout (`checkoutHold`, workflow-execution.md "Every
 * other subject"). While its outcome is unknown nothing can be saved in the checkout: an attention alert that
 * names the subject (a link, where Check outcome is) and its Session. While it merely works, a
 * lighter note, shown only where this block has an action that would wait for it.
 */
export function CheckoutHoldNote({
  hold,
  hasAction,
}: {
  readonly hold: CheckoutHold;
  /** The block offers an action the hold would refuse. */
  readonly hasAction: boolean;
}) {
  const { t } = useTranslation();
  const identified = 'subject' in hold ? hold : undefined;
  const session = identified ? (
    <HoldSessionLine specId={identified.subject.specId} sessionId={identified.sessionId} />
  ) : null;
  // A Session's own Turn: its claim names the Session only, never which Specification it works on.
  const turn = identified?.sessionTurn === true;
  if (hold.kind === 'agent-outcome-unknown') {
    return (
      <InlineNote tone="attention" role="alert" data-checkout-hold={hold.kind}>
        <span className={STRONG}>{t('workflowExecution.checkoutHold.unknown.title')}</span>{' '}
        {!identified ? (
          t('workflowExecution.checkoutHold.unknown.redacted')
        ) : turn ? (
          t('workflowExecution.checkoutHold.unknown.sessionTurn')
        ) : (
          <>
            {t('workflowExecution.checkoutHold.unknown.body')}{' '}
            <SubjectLink subject={identified.subject} />.
          </>
        )}
        {session}
      </InlineNote>
    );
  }

  return hasAction ? (
    <InlineNote tone="info" role="status" data-checkout-hold={hold.kind}>
      {!identified ? (
        t('workflowExecution.checkoutHold.working.redacted')
      ) : turn ? (
        t('workflowExecution.checkoutHold.working.sessionTurn')
      ) : (
        <>
          {t('workflowExecution.checkoutHold.working.body')}{' '}
          <SubjectLink subject={identified.subject} />.
        </>
      )}
      {session}
    </InlineNote>
  ) : null;
}
