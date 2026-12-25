import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { attentionPlacementOf } from '@nevo/specflow-contracts/specs/workspace';
import type { ActiveWork } from '@nevo/specflow-contracts/specs/workspace';
import type { IconGlyph } from '@nevo/ui';
import { translateMessage, type Message } from '../../../../i18n/message';
import { usePendingActions } from '../../../../shared/state/pendingActions';
import type { AttentionItem } from '../../../specs/read-model';
import { NowFacts, NowRow, nowToneText } from './NowRows';
import type { RowCommand } from './TaskWorkRow';

/*
 * The attention entry as a row reads it: the shape of the Specification's attention contributions
 * (`SpecificationAttentionEntry` in specs/extensions), stated here so this screen depends on the
 * specs read model only, never on the specs screen (that screen hosts this one: no import cycle).
 */
interface AttentionRowAction {
  readonly label: Message | string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly disabledTitleKey?: 'common.notImplemented';
  readonly pendingKey?: string;
}

export interface AttentionEntry {
  readonly item: AttentionItem;
  readonly icon: IconGlyph;
  readonly leading?: ReactNode;
  readonly facts?: readonly (Message | string)[];
  readonly title?: Message;
  readonly reason?: Message;
  /** One calm line in place of the facts and the reason. */
  readonly line?: string;
  readonly tone?: 'attention' | 'danger' | 'neutral';
  readonly reasonIcon?: IconGlyph;
  readonly action?: AttentionRowAction;
  readonly secondaryAction?: AttentionRowAction;
  /** The row opens what it names (a decision request's note), as the other Now rows do. */
  readonly open?: { readonly href: string; readonly onOpen: () => void };
  readonly renderKey: string;
}

/** The attention actions that change state (disabled on a stale page); the others navigate. */
const STATE_CHANGING: ReadonlySet<string> = new Set([
  'confirm-definition',
  'cancel-task',
  'resume-task',
  'start-step',
  'reevaluate-wait',
  'return-to-step',
]);

/** The Specification's own items its NOW step row already shows (one row per subject). */
const OWN_STEP_CODES: ReadonlySet<string> = new Set([
  'awaiting-confirmation',
  'attempt-interrupted',
  'attempt-outcome-unknown',
  'wait-ready-to-settle',
  'wait-transition-missing',
]);

/** A Task's items its `activeWorks` row already shows (no second row for the same attempt). */
const ACTIVE_WORK_CODES: ReadonlySet<string> = new Set([
  'awaiting-confirmation',
  'attempt-interrupted',
  'attempt-outcome-unknown',
]);

/**
 * The attention items that are their own Needs you rows (spec §5.4a): those `attentionPlacementOf`
 * places in Needs you, except the ones another NOW row already shows: the Specification's own step
 * states (its step row) and an open attempt's states and Session question (its `activeWorks` row).
 * The others fold into the Next row or the agent start dialog; the items themselves are unchanged.
 */
export function needsYouAttention(
  entries: readonly AttentionEntry[],
  activeWorks: readonly ActiveWork[],
): readonly AttentionEntry[] {
  const working = new Set(activeWorks.map((work) => work.taskId));
  const sessions = new Set(activeWorks.flatMap((work) => (work.sessionId ? [work.sessionId] : [])));

  return entries.filter(({ item }) => {
    if (attentionPlacementOf(item) !== 'needs-you') {
      return false;
    }

    const code = item.code ?? '';
    if (item.kind === 'specification' && OWN_STEP_CODES.has(code)) {
      return false;
    }

    if (item.kind === 'task' && item.targetId && working.has(item.targetId)) {
      return !ACTIVE_WORK_CODES.has(code);
    }

    return !(code === 'session-input' && item.targetId && sessions.has(item.targetId));
  });
}

/** An attention entry's actions as row commands, with their existing mapping and busy state. */
export function useAttentionCommands() {
  const { t } = useTranslation();
  const running = usePendingActions();

  return (entry: AttentionEntry): readonly RowCommand[] => {
    const command = (
      id: string,
      action: AttentionRowAction | undefined,
      codes: readonly (string | undefined)[],
    ): RowCommand[] =>
      action
        ? [
            {
              id,
              label: translateMessage(t, action.label),
              onPress: action.onClick,
              act: codes.some((code) => code !== undefined && STATE_CHANGING.has(code)),
              disabled: action.disabled ?? false,
              busy: action.pendingKey !== undefined && running.has(action.pendingKey),
            },
          ]
        : [];
    // The entry's main action is the item's alternative when the main one has no flow (Cancel task).
    const mainCodes = entry.secondaryAction
      ? [entry.item.action]
      : [entry.item.action, entry.item.secondaryAction];

    return [
      ...command('action', entry.action, mainCodes),
      ...command('secondary', entry.secondaryAction, [entry.item.secondaryAction]),
    ];
  };
}

/** One attention item as a Needs you row: what it is about, its reason in its tone, its actions. */
export function AttentionWorkRow({
  entry,
  commands,
}: {
  readonly entry: AttentionEntry;
  readonly commands: ReactNode;
}) {
  const { t } = useTranslation();
  const text = (value: Parameters<typeof translateMessage>[1]) => translateMessage(t, value);
  const tone = entry.tone ?? 'attention';

  return (
    <NowRow
      data={`attention:${entry.item.code ?? entry.item.kind}`}
      mark={{
        icon: entry.reasonIcon ?? entry.icon,
        className: tone === 'neutral' ? nowToneText.neutral : nowToneText[tone],
      }}
      title={entry.title ? text(entry.title) : entry.item.title}
      facts={
        <NowFacts
          parts={
            entry.line !== undefined
              ? [entry.line]
              : [
                  ...(entry.facts ?? []).map(text),
                  ...(entry.item.actor === 'agent' ? [t('specification.attentionNeedsAgent')] : []),
                  { text: entry.reason ? text(entry.reason) : entry.item.reason, tone },
                ]
          }
        />
      }
      commands={commands}
      {...(entry.open ? { open: entry.open } : {})}
    />
  );
}
