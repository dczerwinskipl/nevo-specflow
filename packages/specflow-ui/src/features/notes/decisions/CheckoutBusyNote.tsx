import { useTranslation } from 'react-i18next';
import { Link } from '@tanstack/react-router';
import { InlineNote } from '@nevo/ui';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import type { CheckoutBusy } from './decisionRequests';

/**
 * Why no note can change now, said before anything is used (#328 S2): an agent Turn (an attempt's
 * or a Session's) holds the Specification's checkout. Links the Session that holds it.
 */
export function CheckoutBusyNote({ busy }: { readonly busy: CheckoutBusy }) {
  const { t } = useTranslation();
  const collection = useApplicationCollection();

  return (
    <InlineNote tone="attention" icon="circle-alert" data-notes-busy="">
      <span className="grid gap-1">
        <span>
          {busy.work
            ? t('agentNotes.decision.busy', { work: busy.work })
            : t('agentNotes.decision.busyUnknown')}
        </span>
        {busy.sessionId ? (
          <Link
            to="/sessions/$sessionId"
            params={{ sessionId: busy.sessionId }}
            search={{ collection }}
            className="font-medium text-content-link underline-offset-2 hover:underline [overflow-wrap:anywhere]"
          >
            {t('agentNotes.decision.openSession')}
          </Link>
        ) : null}
      </span>
    </InlineNote>
  );
}
