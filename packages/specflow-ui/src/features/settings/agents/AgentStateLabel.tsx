import { useTranslation } from 'react-i18next';
import { StatusIndicator } from '@nevo/ui';
import { useMessage } from '../../../i18n/message';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { limitResetText } from '../../sessions';
import { ProblemMark } from '../parts/ProblemMark';
import type { AgentState } from './agentPrograms';

/** Whether an agent can work now, on one line. */
export function AgentStateText({ state: { text: said, tone } }: { state: AgentState }) {
  const text = useMessage();

  return (
    <span className="inline-flex items-start gap-1.5">
      <span className="flex h-[1lh] w-icon-sm shrink-0 items-center justify-center">
        {tone === 'error' || tone === 'warning' ? (
          <ProblemMark level={tone} />
        ) : (
          <StatusIndicator tone={tone} />
        )}
      </span>
      <span className="min-w-0">{text(said)}</span>
    </span>
  );
}

/** When the limit behind the state resets, while that is known and ahead. */
export function AgentStateReset({ state, className }: { state: AgentState; className?: string }) {
  const { t, i18n } = useTranslation();
  const reset = limitResetText(t, state.until, i18n.language, useNow());

  return reset ? <span className={className}>{reset}</span> : null;
}

/** The state with the reset of its limit under it. */
export function AgentStateLabel({ state }: { state: AgentState }) {
  return (
    <span className="inline-grid">
      <AgentStateText state={state} />
      <AgentStateReset state={state} className="pl-5 text-body-sm text-content-secondary" />
    </span>
  );
}
