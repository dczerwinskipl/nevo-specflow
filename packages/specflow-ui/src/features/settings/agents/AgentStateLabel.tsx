import { StatusIndicator } from '@nevo/ui';
import { useMessage } from '../../../i18n/message';
import type { AgentState } from './agentPrograms';

export function AgentStateLabel({ state }: { state: AgentState }) {
  const text = useMessage();

  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <StatusIndicator tone={state.tone} />
      {text(state.text)}
    </span>
  );
}
