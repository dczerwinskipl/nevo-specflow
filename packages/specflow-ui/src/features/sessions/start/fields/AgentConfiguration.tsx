import type { ComponentProps, ReactNode } from 'react';
import { AgentPicker } from './AgentPicker';
import { ModelEffortControls, type ModelEffortControlsProps } from './ModelEffortControls';

/** One visual composition for the three starts. Callers retain catalogue, choice and launch policy. */
export function AgentConfiguration({
  settings,
  workMode,
  ...picker
}: ComponentProps<typeof AgentPicker> & {
  settings?: ModelEffortControlsProps;
  /** A real editable mode in New Session, otherwise the Runtime's informational mode. */
  workMode?: ReactNode;
}) {
  return (
    <div className="@container grid min-w-0 gap-3" data-agent-configuration="">
      <AgentPicker
        {...picker}
        selectedConfiguration={settings ? <ModelEffortControls {...settings} /> : undefined}
      />
      {settings && workMode}
    </div>
  );
}
