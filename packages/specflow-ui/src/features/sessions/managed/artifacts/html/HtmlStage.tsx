import { useState, type ComponentProps } from 'react';
import { AgentHtmlStage } from '../../../../../shared/agent-html/AgentHtmlStage';
import { AnswerControl } from '../answer/AnswerControl';
import type { ShownArtifact } from '../artifactsPanel';
import { useAgentHtml } from './useAgentHtml';

/** An HTML version that fills its place, with what the person chooses in it where it can be sent. */
export function HtmlStage({
  shown,
  onAnswered,
  ...stage
}: Omit<ComponentProps<typeof AgentHtmlStage>, 'shown' | 'onAnswer'> & {
  shown: ShownArtifact;
  /** The person sent what they chose here; without it the stage takes no answers. */
  onAnswered?: (() => void) | undefined;
}) {
  const [answer, setAnswer] = useState<string>();

  return (
    <>
      <AgentHtmlStage {...stage} shown={useAgentHtml(shown)} onAnswer={setAnswer} />
      {onAnswered && <AnswerControl shown={shown} text={answer} docked onSent={onAnswered} />}
    </>
  );
}
