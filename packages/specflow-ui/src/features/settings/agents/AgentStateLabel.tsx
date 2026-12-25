import { useTranslation } from 'react-i18next';
import { Icon, StatusIndicator } from '@nevo/ui';
import { useMessage } from '../../../i18n/message';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { limitResetText } from '../../sessions';
import { ProblemMark } from '../parts/ProblemMark';
import type { AgentState } from './agentPrograms';

function Glyph({ tone }: Pick<AgentState, 'tone'>) {
  switch (tone) {
    case 'error':
    case 'warning':
      return <ProblemMark level={tone} />;
    case 'held':
      // As the choice of an agent marks one that cannot start.
      return <Icon name="circle-alert" size="sm" className="text-content-muted" />;
    default:
      return <StatusIndicator tone={tone} />;
  }
}

export function AgentStateLabel({ state }: { state: AgentState }) {
  const { t, i18n } = useTranslation();
  const text = useMessage();
  const reset = limitResetText(t, state.until, i18n.language, useNow());

  return (
    <span className="inline-flex items-start gap-1.5">
      <span className="flex h-[1lh] w-icon-sm shrink-0 items-center justify-center">
        <Glyph tone={state.tone} />
      </span>
      <span className="min-w-0">
        {text(state.text)}
        {reset ? <span className="block text-body-sm text-content-secondary">{reset}</span> : null}
      </span>
    </span>
  );
}
