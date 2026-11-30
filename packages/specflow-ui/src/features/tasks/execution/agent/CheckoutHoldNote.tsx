import { Link, useRouter } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { InlineNote } from '@nevo/ui';
import type { CheckoutHold } from '@nevo/specflow-contracts/workflow';
import { SessionLink } from './AgentSession';
import { useSessionFacts } from './useSessionFacts';

const STRONG = 'font-medium text-content-primary';

/** The subject that holds the project, as a link to its page where a router exists. */
function SubjectLink({ hold }: { readonly hold: CheckoutHold }) {
  const router = useRouter({ warn: false });
  const { specId, taskId, title } = hold.subject;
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
  const { title } = useSessionFacts(hold.subject.specId, hold.sessionId);
  const session = (
    <>
      {' '}
      {t('workflowExecution.checkoutHold.session')}{' '}
      <SessionLink sessionId={hold.sessionId} title={title} />
    </>
  );
  if (hold.kind === 'agent-outcome-unknown') {
    return (
      <InlineNote tone="attention" role="alert" data-checkout-hold={hold.kind}>
        <span className={STRONG}>{t('workflowExecution.checkoutHold.unknown.title')}</span>{' '}
        {t('workflowExecution.checkoutHold.unknown.body')} <SubjectLink hold={hold} />.{session}
      </InlineNote>
    );
  }

  return hasAction ? (
    <InlineNote tone="info" role="status" data-checkout-hold={hold.kind}>
      {t('workflowExecution.checkoutHold.working.body')} <SubjectLink hold={hold} />.{session}
    </InlineNote>
  ) : null;
}
