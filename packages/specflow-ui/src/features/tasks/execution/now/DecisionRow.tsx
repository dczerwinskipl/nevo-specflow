import type { ReactNode } from 'react';
import type { DecisionCarrier } from '@nevo/specflow-contracts/documents';
import { agentDisplayName } from '../../../../shared/agents/agentDisplayName';
import { productIcons } from '../../../../shared/product-icons';
import { NowFacts, NowRow, nowToneText, runningMark } from './NowRows';
import { useTimeText, type RowCommand } from './TaskWorkRow';

/** A decided request as Now shows it: who carries the decision out decides where it stands. */
export interface DecisionInNow {
  readonly key: string;
  readonly group: 'needs-you' | 'in-progress' | 'next';
  readonly title: string;
  readonly carrier: DecisionCarrier;
  /** That it is decided, and who carries it out. */
  readonly text: string;
  readonly commands: readonly RowCommand[];
  readonly open?: { readonly href: string; readonly onOpen: () => void } | undefined;
  /** Why the agent was not started. */
  readonly notice?: ReactNode;
}

export function DecisionRow({
  decision: { group, title, carrier, text, open, notice },
  commands,
}: {
  readonly decision: DecisionInNow;
  readonly commands: ReactNode;
}) {
  const timeOf = useTimeText();

  return (
    <NowRow
      data={`decision:${carrier.kind === 'session' ? carrier.state : carrier.kind}`}
      mark={
        group === 'in-progress'
          ? runningMark
          : {
              icon: productIcons.decisionRequest,
              className: group === 'needs-you' ? nowToneText.attention : nowToneText.neutral,
            }
      }
      title={title}
      facts={
        <NowFacts
          parts={
            carrier.kind === 'session'
              ? [
                  carrier.state === 'working' ? { text, tone: 'info' } : text,
                  agentDisplayName({ provider: carrier.provider }),
                  timeOf({ activityAt: carrier.startedAt }).duration,
                ]
              : [text]
          }
        />
      }
      commands={commands}
      notice={notice}
      {...(open ? { open } : {})}
    />
  );
}
