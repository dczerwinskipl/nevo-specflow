import { message } from '../../../../i18n/message';
import { productIcons } from '../../../../shared/product-icons';
import type { AttentionItem } from '../../../specs/read-model';
import { attentionActionLabel, attentionReason } from '../../overview/attentionWording';
import type { AttentionEntry } from './AttentionWorkRow';

type NamedNotes = NonNullable<AttentionItem['notes']>;

/** The item for requests the workspace does not name yet. */
export const DECISION_REQUIRED: AttentionItem = {
  id: 'decision-required',
  kind: 'specification',
  code: 'decision-required',
  title: '',
  reason: '',
  actionLabel: '',
  priority: 'high',
  actor: 'owner',
  action: 'open-decision',
};

/** The one row of the requests that wait for the owner: the first by name, the others as a count. */
export function decisionRequiredEntry(
  item: AttentionItem,
  [first, ...others]: readonly [NamedNotes[number], ...NamedNotes],
  {
    noteHref,
    openNotes,
  }: {
    readonly noteHref?: ((noteId: string) => string) | undefined;
    readonly openNotes?: ((noteId: string) => void) | undefined;
  },
): Omit<AttentionEntry, 'renderKey'> {
  const named: AttentionItem = { ...item, title: first.title, notes: [first, ...others] };
  const reason = attentionReason(named, undefined);
  const onOpen = openNotes && (() => openNotes(first.noteId));

  return {
    item: named,
    icon: productIcons.decisionRequest,
    ...(noteHref && onOpen ? { open: { href: noteHref(first.noteId), onOpen } } : {}),
    facts: [message('agentNotes.decision.marker')],
    ...(reason ? { reason } : {}),
    tone: 'attention',
    reasonIcon: productIcons.decisionRequest,
    ...(onOpen
      ? { action: { label: attentionActionLabel('open-decision', named), onClick: onOpen } }
      : {}),
  };
}
