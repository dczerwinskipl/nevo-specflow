import { Zap } from 'lucide-react';
import { InlineNote } from '@nevo/ui';
import { NowFacts, NowRow, nowToneText, type NowMark } from '../now/NowRows';
import { RowCommands } from '../now/TaskWorkRow';
import type { AutomationLook, AutomationRowCommands, AutomationRowView } from './presentation';

const MARKS: Readonly<Record<AutomationLook, NowMark>> = {
  on: { icon: Zap, className: nowToneText.info },
  waits: { icon: Zap, className: nowToneText.neutral },
  pending: { icon: Zap, className: nowToneText.neutral },
  stopped: { icon: Zap, className: nowToneText.neutral },
  pausing: { icon: 'circle-pause', className: nowToneText.neutral },
  paused: { icon: 'circle-pause', className: nowToneText.neutral },
  unreadable: { icon: Zap, className: nowToneText.neutral },
  finished: { icon: 'circle-check', className: nowToneText.success },
  'cannot-go-on': { icon: Zap, className: nowToneText.attention },
};

/** Automation as Now shows it. */
export interface AutomationInNow {
  readonly view: AutomationRowView;
  readonly commands: AutomationRowCommands;
  /** Why the last change of it did not happen. */
  readonly failure?: string | undefined;
}

/** Its row belongs to Needs you: no other row tells that the owner is next. */
export const automationNeedsYou = ({ view }: AutomationInNow): boolean =>
  view.look === 'cannot-go-on';

/** The one row of automation: its state and progress. What stopped it keeps its own row. */
export function AutomationRow({
  automation: { view, commands, failure },
  primary,
  stale,
}: {
  readonly automation: AutomationInNow;
  readonly primary: boolean;
  readonly stale: boolean;
}) {
  return (
    <NowRow
      data={`automation:${view.look}`}
      mark={MARKS[view.look]}
      title={view.title}
      facts={view.facts.length > 0 ? <NowFacts parts={view.facts} /> : undefined}
      commands={
        commands.commands.length > 0 ? (
          <RowCommands
            commands={commands.commands}
            primary={primary}
            stale={stale}
            subject={view.title}
          />
        ) : undefined
      }
      notice={
        failure ? (
          <InlineNote tone="danger" icon="circle-alert" role="alert">
            {failure}
          </InlineNote>
        ) : undefined
      }
    />
  );
}
