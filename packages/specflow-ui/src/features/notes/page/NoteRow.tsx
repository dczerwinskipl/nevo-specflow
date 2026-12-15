import { useTranslation } from 'react-i18next';
import { Icon, Tooltip, TooltipContent, TooltipTrigger } from '@nevo/ui';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { OperationalRow } from '../../../shared/operational-list';
import { productIcons } from '../../../shared/product-icons';
import { decisionPhaseOf } from '../decisions/decisionRequests';
import type { InterruptedResolution } from '../read-model';
import { interruptedStatus } from './interruptedMark';
import type { NoteText } from './useNoteText';

/**
 * One note in a list (the Notes page, the Overview preview), simplified by the owner: its kind's mark
 * (named by its tooltip and to assistive technology, no "Issue"/"Idea" text), its title (opens the
 * note), `status · when it last changed` (no date for a derived reopen), and what it is about (a
 * Task or the Specification). Where it came from is in the details only. No disclosure: the details
 * are the note's own pane. A decision request (#328 S2) keeps the shape: its status says its phase,
 * and the line under it (always the Specification) carries its marker, in the attention tone while
 * it waits for the owner. Inside a `TooltipProvider`.
 */
export function NoteRow({
  entry,
  text,
  selected = false,
  clampTitle = false,
  showsTarget = true,
  specEnded = false,
  interrupted,
  onOpen,
}: {
  readonly entry: AgentNoteEntry;
  readonly text: NoteText;
  readonly selected?: boolean;
  /** At most two lines of title where the row is narrow (the Overview preview). */
  readonly clampTitle?: boolean;
  /** The Task the note is about, under it; off where the screen is that Task's own. */
  readonly showsTarget?: boolean;
  /** The Specification has ended: an open decision request was left open. */
  readonly specEnded?: boolean;
  /** Decided by an attempt the owner interrupted (c1-design §6a): its status says so. */
  readonly interrupted?: InterruptedResolution;
  readonly onOpen: (noteId: string) => void;
}) {
  const { note, state } = entry;
  const kind = text.kind(note);
  const changed = text.changed(entry);
  const { t } = useTranslation();
  const phase = decisionPhaseOf(entry, specEnded);
  const status =
    phase && phase !== 'settled'
      ? t(`agentNotes.decision.phase.${phase}`)
      : interrupted
        ? interruptedStatus(t, text.status(entry), interrupted)
        : text.status(entry);
  // A note about the whole Specification now names it even where rows leave the target out.
  const supporting = phase
    ? {
        text: t('agentNotes.decision.rowSupporting', { target: text.target(undefined) }),
        icon: productIcons.decisionRequest,
        tone: phase === 'awaiting-owner' ? ('attention' as const) : ('neutral' as const),
      }
    : showsTarget || state.fallback
      ? text.about(state)
      : undefined;

  return (
    <OperationalRow
      leading={
        <Tooltip>
          <TooltipTrigger asChild>
            {/* Above the title's whole-row hit area, so hovering the mark names the kind. */}
            <span
              role="img"
              aria-label={kind}
              className="pointer-events-auto relative z-10 inline-flex size-4 shrink-0 items-center justify-center"
              data-note-kind={note.kind}
            >
              <Icon
                name={note.kind === 'issue' ? productIcons.noteIssue : productIcons.noteIdea}
                size="sm"
                className="text-content-secondary"
              />
            </span>
          </TooltipTrigger>
          <TooltipContent>{kind}</TooltipContent>
        </Tooltip>
      }
      primary={
        clampTitle ? (
          // Wide rows keep the shared single truncated line; narrow ones wrap up to two lines.
          <span className="@max-[40rem]/info-row:line-clamp-2">{note.title}</span>
        ) : (
          note.title
        )
      }
      onPrimaryClick={() => onOpen(note.id)}
      selected={selected}
      factsLayout="inline"
      compactFacts={changed === undefined ? [status] : [status, changed]}
      supporting={supporting}
      dataAttributes={{
        'data-agent-note': note.id,
        'aria-current': selected ? 'true' : undefined,
        ...(phase ? { 'data-decision': phase } : {}),
        ...(interrupted ? { 'data-note-interrupted': interrupted.work } : {}),
      }}
    />
  );
}
