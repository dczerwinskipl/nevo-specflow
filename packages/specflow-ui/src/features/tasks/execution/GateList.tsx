import { useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, Link } from '@nevo/ui';
import type { GateStatus } from '@nevo/specflow-contracts/workflow';
import { useMessage } from '../../../i18n/message';
import { gateLine, isNotesGate } from '../../documents';
import { DisclosureToggle, TextAction } from '../../../shared/actions';

/** The action that resolves an unmet gate, when the page offers one (Create findings document). */
export interface GateAction {
  readonly label: string;
  readonly onSelect: () => void;
  /** What to do to finish, when this is the main action ("Add the Acceptance section to …"). */
  readonly hint?: string;
}

/** Opens one item a gate lists by its id: a draft Task (its Task screen) or a note. */
export interface GateItemLink {
  readonly href: (id: string) => string;
  readonly onOpen: (id: string) => void;
}

/**
 * Opens a Task from a gate's list of draft Tasks (its Task screen) and, with `note`, a note from a
 * `notes` gate's list (its page on Notes).
 */
export interface GateTaskLink extends GateItemLink {
  readonly note?: GateItemLink;
}

/** One item an unmet gate lists under its line: a draft Task or an open agent note. */
interface GateItem {
  readonly id: string;
  readonly title: string;
}

/** Draft Tasks a `drafts` gate (or open notes a `notes` gate) names before "Show N more". */
export const GATE_DRAFTS_SHOWN = 3;

/** The items an unmet gate lists: a `drafts` gate's failing drafts, a `notes` gate's open notes. */
function gateItemsOf(gate: GateStatus): readonly GateItem[] {
  if (gate.status === 'satisfied') {
    return [];
  }

  if (isNotesGate(gate)) {
    return (gate.notes ?? []).map((note) => ({ id: note.noteId, title: note.title }));
  }

  return gate.scope.kind === 'drafts'
    ? (gate.drafts ?? []).map((draft) => ({ id: draft.taskId, title: draft.title }))
    : [];
}

/**
 * What an unmet gate waits for, under its line: the draft Tasks of a `drafts` gate, each a link to
 * its Task screen on its own line (there the Task scope row says why and offers Edit and Use as
 * scope), or the open notes of a `notes` gate, each a link to its note (where it is resolved,
 * rejected or moved; the gate's action opens the Notes page on the open ones). The first {@link GATE_DRAFTS_SHOWN} and
 * "Show N more" for the rest. Without `link` the titles are text.
 */
function GateItems({
  items: drafts,
  link,
}: {
  readonly items: readonly GateItem[];
  readonly link: GateItemLink | undefined;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  // "Show 1 more" would take the place of the one it hides: a fourth Task is shown instead.
  const collapsible = drafts.length > GATE_DRAFTS_SHOWN + 1;
  const shown = collapsible && !expanded ? drafts.slice(0, GATE_DRAFTS_SHOWN) : drafts;

  return (
    <div className="mt-0.5 grid gap-0.5" data-gate-drafts="">
      {/* One Task per line, far enough apart to be separate touch targets (24px). */}
      <ul className="grid gap-1.5">
        {shown.map((draft) => {
          const title = draft.title || draft.id;

          return (
            <li key={draft.id}>
              {link ? (
                <Link
                  href={link.href(draft.id)}
                  className="font-medium"
                  onClick={(event: MouseEvent) => {
                    event.preventDefault();
                    link.onOpen(draft.id);
                  }}
                >
                  {title}
                </Link>
              ) : (
                <span className="font-medium text-content-primary">{title}</span>
              )}
            </li>
          );
        })}
      </ul>
      {collapsible ? (
        // After the list, so the toggle is not read as one more Task in it.
        <div>
          <DisclosureToggle expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded
              ? t('workflowExecution.gate.draftsShowLess')
              : t('workflowExecution.gate.draftsShowMore', {
                  count: drafts.length - GATE_DRAFTS_SHOWN,
                })}
          </DisclosureToggle>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Gates as a checklist: met ones as satisfied checks, unmet ones with what is missing and, where
 * one exists, the action that resolves them. Each icon sits on the first line of its text. The
 * words are the same in every list ({@link gateLine}): "behaviour.md has an Acceptance section ·
 * not yet"; only the tone differs.
 *
 * `blocking` (default) is for a list beside the action the gates refuse now (the chosen result of
 * Finish step, a start): an unmet gate takes the attention tone. `checklist` is Now's "Done when":
 * the step is still being worked on, so an open item (no document yet, sections still to write) is
 * neutral. A gate that cannot be met as things are (its file is missing or unreadable) says why.
 * An unmet `drafts` gate lists the draft Tasks that fail it under its line ({@link GateItems});
 * they are its fix, so no other action is repeated there. An unmet `notes` gate lists the open notes
 * it names with its action (Open notes), where the page offers one.
 */
export function GateList({
  gates,
  label,
  actionFor,
  documentFor,
  taskLink,
  variant = 'blocking',
}: {
  readonly gates: readonly GateStatus[];
  readonly label: string;
  readonly actionFor?: (gate: GateStatus) => GateAction | undefined;
  /** The file name of the gate's document (`behaviour.md`), when the page knows it. */
  readonly documentFor?: (gate: GateStatus) => string | undefined;
  /** Opens a draft Task an unmet `drafts` gate names. */
  readonly taskLink?: GateTaskLink;
  readonly variant?: 'blocking' | 'checklist';
}) {
  const { t } = useTranslation();
  const text = useMessage();
  const checklist = variant === 'checklist';

  return (
    <ul aria-label={label} className="grid gap-1.5">
      {gates.map((gate) => {
        const met = gate.status === 'satisfied';
        const name = documentFor?.(gate);
        const line = gateLine(gate, name);
        const open = checklist && line.open;
        // A met gate names the document that meets it, unless its label does already.
        const detail = met
          ? line.namesDocument
            ? undefined
            : name
          : line.detail
            ? text(line.detail)
            : undefined;
        const notes = isNotesGate(gate);
        const items = gateItemsOf(gate);
        // A draft Task is its own fix (a link); notes are fixed on the Notes page (the action).
        const action = met || (!notes && items.length > 0) ? undefined : actionFor?.(gate);

        return (
          <li
            key={gate.id}
            className="flex min-w-0 items-start gap-2 text-body-sm text-content-secondary"
          >
            <span className="flex h-[1lh] shrink-0 items-center">
              <Icon
                name={met ? 'circle-check' : checklist ? 'circle' : 'circle-alert'}
                size="sm"
                aria-hidden="true"
                className={
                  met
                    ? 'text-status-success'
                    : checklist
                      ? 'text-content-muted'
                      : 'text-status-attention'
                }
              />
            </span>
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <span className="font-medium text-content-primary">{text(line.label)}</span>
              {detail ? (
                <span className={open ? 'text-content-muted' : undefined}>{` · ${detail}`}</span>
              ) : null}
              <span className="sr-only">
                {met
                  ? t('workflowExecution.gate.metHidden')
                  : t('workflowExecution.gate.unmetHidden')}
              </span>
              {action ? (
                <>
                  {' '}
                  <TextAction className="ml-1" onClick={action.onSelect}>
                    {action.label}
                  </TextAction>
                </>
              ) : null}
              {items.length > 0 ? (
                <GateItems items={items} link={notes ? taskLink?.note : taskLink} />
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
