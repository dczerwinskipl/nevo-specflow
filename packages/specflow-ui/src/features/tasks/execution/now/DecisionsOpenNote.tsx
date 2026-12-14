import { useTranslation } from 'react-i18next';
import { Link } from '@tanstack/react-router';
import { InlineNote } from '@nevo/ui';
import type { OpenDecision } from '@nevo/specflow-contracts/workflow';
import { useApplicationCollection } from '../../../../app/navigation/ApplicationLocation';

/**
 * A result that would complete the Specification is refused by the completion guard
 * (`decisions-open`, #328 S2): Now names the open decision requests as links to their notes, each
 * with its phase (the Notes page's words), in the `tasks-open` note's place. The repair is on each
 * note (decide it, resolve or reject it).
 */
export function DecisionsOpenNote({
  specId,
  result,
  decisions,
}: {
  readonly specId: string;
  readonly result: string;
  readonly decisions: readonly OpenDecision[];
}) {
  const { t } = useTranslation();
  const collection = useApplicationCollection();

  return (
    <InlineNote tone="attention" data-now-decisions-open="">
      <span className="grid gap-1">
        <span>{t('agentNotes.decision.now.openDecisions', { result })}</span>
        <ul className="grid gap-0.5">
          {decisions.map((decision) => (
            <li key={decision.noteId} className="[overflow-wrap:anywhere]">
              <Link
                to="/specs/$specId/notes/$noteId"
                params={{ specId, noteId: decision.noteId }}
                search={{ collection }}
                className="font-medium text-content-link underline-offset-2 hover:underline"
              >
                {decision.title}
              </Link>
              <span className="text-content-secondary">
                {' · '}
                {t(`agentNotes.decision.phase.${decision.phase}`)}
              </span>
            </li>
          ))}
        </ul>
      </span>
    </InlineNote>
  );
}
