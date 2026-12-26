import { useState } from 'react';
import { useTheme } from '@nevo/ui';
import {
  AgentHtmlFrame,
  FrameProblemNote,
  type AgentHtml,
  type FrameProblem,
} from './AgentHtmlFrame';

/** HTML as a part of a text that is read: as tall as its content, and the text scrolls through it. */
export function AgentHtmlInText({ shown }: { shown: AgentHtml }) {
  const { resolvedTheme } = useTheme();
  const [height, setHeight] = useState<number>();
  const [problem, setProblem] = useState<FrameProblem>();

  return (
    <>
      {/* The frame keeps 4 px for focus rings; without them the content starts on the text's edge. */}
      <div className="-mx-1 -my-1 min-h-px">
        <AgentHtmlFrame
          shown={shown}
          view="inline"
          theme={resolvedTheme}
          onSize={(size) => setHeight(size.height)}
          onProblem={setProblem}
          onStopped={() => setProblem(undefined)}
          boxStyle={{ height }}
          style={{ height }}
        />
      </div>
      {problem && <FrameProblemNote problem={problem} />}
    </>
  );
}
