import { useTranslation } from 'react-i18next';
import { Link } from '@tanstack/react-router';
import { InlineNote } from '@nevo/ui';
import type { OpenDecision, PostponedNote } from '@nevo/specflow-contracts/workflow';
import { useApplicationCollection } from '../../../../app/navigation/ApplicationLocation';

/** How many notes the block names; the Notes page has the rest. */
const NAMED = 5;

/**
 * A result that would complete the Specification is refused while decision requests are open
 * (`decisions-open`, #328 S2) or notes are postponed for later (`notes-postponed`): Now names them as
 * links to their notes, in the `tasks-open` note's place; a decision request with its phase (the
 * Notes page's words). The repair is on each note.
 */
export function CompletionHeldNote({
  specId,
  result,
  decisions,
  postponed = [],
}: {
  readonly specId: string;
  readonly result: string;
  readonly decisions?: readonly OpenDecision[];
  readonly postponed?: readonly PostponedNote[];
}) {
  const { t } = useTranslation();
  const collection = useApplicationCollection();
  const notes: readonly (PostponedNote & Partial<OpenDecision>)[] = decisions ?? postponed;
  const more = notes.length - NAMED;

  return (
    <InlineNote tone="attention" data-now-completion-held="">
      <span className="grid gap-1">
        <span>
          {t(
            decisions
              ? 'agentNotes.decision.now.openDecisions'
              : 'agentNotes.completion.postponedHold',
            { result },
          )}
        </span>
        {/* The note's text is a paragraph: a list inside it is told by role. */}
        <span role="list" className="grid gap-1.5">
          {notes.slice(0, NAMED).map((note) => (
            <span role="listitem" key={note.noteId} className="block [overflow-wrap:anywhere]">
              <Link
                to="/specs/$specId/notes/$noteId"
                params={{ specId, noteId: note.noteId }}
                search={{ collection }}
                className="font-medium text-content-link underline-offset-2 hover:underline"
              >
                {note.title}
              </Link>
              {note.phase ? (
                <span className="text-content-secondary">
                  {' · '}
                  {t(`agentNotes.decision.phase.${note.phase}`)}
                </span>
              ) : null}
            </span>
          ))}
          {more > 0 ? (
            <span role="listitem">
              <Link
                to="/specs/$specId/notes"
                params={{ specId }}
                search={{ collection, show: 'all' }}
                className="text-content-link underline-offset-2 hover:underline"
              >
                {t('agentNotes.decision.now.more', { count: more })}
              </Link>
            </span>
          ) : null}
        </span>
      </span>
    </InlineNote>
  );
}
