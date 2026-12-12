import { useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, Link } from '@nevo/ui';
import type { GateStatus } from '@nevo/specflow-contracts/workflow';
import { useMessage } from '../../../i18n/message';
import { gateLine } from '../../documents';
import { DisclosureToggle, TextAction } from '../../../shared/actions';

/** The action that resolves an unmet gate, when the page offers one (Create findings document). */
export interface GateAction {
  readonly label: string;
  readonly onSelect: () => void;
  /** What to do to finish, when this is the main action ("Add the Acceptance section to …"). */
  readonly hint?: string;
}

/** Opens a Task from a gate's list of draft Tasks (its Task screen). */
export interface GateTaskLink {
  readonly href: (taskId: string) => string;
  readonly onOpen: (taskId: string) => void;
}

type GateDraft = NonNullable<GateStatus['drafts']>[number];

/** Draft Tasks a `drafts` gate names before "Show N more". */
export const GATE_DRAFTS_SHOWN = 3;

/**
 * The draft Tasks an unmet `drafts` gate waits for, under its line: each a link to its Task screen
 * on its own line (there the Task scope row says why and offers Edit and Use as scope), the first
 * {@link GATE_DRAFTS_SHOWN} and "Show N more" for the rest. Without `link` the titles are text.
 */
function GateDrafts({
  drafts,
  link,
}: {
  readonly drafts: readonly GateDraft[];
  readonly link: GateTaskLink | undefined;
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
          const title = draft.title || draft.taskId;

          return (
            <li key={draft.taskId}>
              {link ? (
                <Link
                  href={link.href(draft.taskId)}
                  className="font-medium"
                  onClick={(event: MouseEvent) => {
                    event.preventDefault();
                    link.onOpen(draft.taskId);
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
 * An unmet `drafts` gate lists the draft Tasks that fail it under its line ({@link GateDrafts});
 * they are its fix, so no other action is repeated there.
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
        const drafts = met || gate.scope.kind !== 'drafts' ? [] : (gate.drafts ?? []);
        const action = met || drafts.length > 0 ? undefined : actionFor?.(gate);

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
              {drafts.length > 0 ? <GateDrafts drafts={drafts} link={taskLink} /> : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
