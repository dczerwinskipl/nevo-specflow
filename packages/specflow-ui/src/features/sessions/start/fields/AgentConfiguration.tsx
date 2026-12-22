import type { ComponentProps, ReactNode, Ref } from 'react';
import { AgentPicker } from './AgentPicker';
import { ModelEffortControls, type ModelEffortControlsProps } from './ModelEffortControls';
import { useProviderLimitsState, type ProviderLimitsSource } from '../../limits/useProviderLimits';
import type { LimitsReading } from '../../limits/limitWindows';
import { usePickerLayoutAnchor } from '../../limits/usePickerLayoutAnchor';
import { PickerLimitsFeedback } from '../../limits/PickerLimitsFeedback';

type ConfigurationFieldsProps = Omit<ComponentProps<typeof AgentPicker>, 'readings'> & {
  settings?: ModelEffortControlsProps;
  /** A real editable mode in New Session, otherwise the Runtime's informational mode. */
  workMode?: ReactNode;
  onInteractionActiveChange?: (active: boolean) => void;
};

/** One shared composition and quota lifecycle; callers retain launch/choice policy. */
export function AgentConfiguration({
  limits,
  ...fields
}: ConfigurationFieldsProps & { limits?: ProviderLimitsSource }) {
  return limits ? (
    <ConfigurationWithLimits {...fields} limits={limits} />
  ) : (
    <ConfigurationFields {...fields} />
  );
}

function ConfigurationWithLimits({
  limits,
  onInteractionActiveChange,
  ...fields
}: ConfigurationFieldsProps & { limits: ProviderLimitsSource }) {
  const state = useProviderLimitsState(limits);
  const root = usePickerLayoutAnchor(fields.providerId, onInteractionActiveChange);

  return (
    <ConfigurationFields
      {...fields}
      rootRef={root}
      readings={state.readings}
      feedback={<PickerLimitsFeedback state={state} />}
    />
  );
}

function ConfigurationFields({
  onInteractionActiveChange: _onInteractionActiveChange,
  settings,
  workMode,
  rootRef,
  readings,
  feedback,
  ...picker
}: ConfigurationFieldsProps & {
  rootRef?: Ref<HTMLDivElement>;
  readings?: ReadonlyMap<string, LimitsReading>;
  feedback?: ReactNode;
}) {
  return (
    <div ref={rootRef} className="@container grid min-w-0 gap-3" data-agent-configuration="">
      <AgentPicker
        {...picker}
        readings={readings}
        selectedConfiguration={settings ? <ModelEffortControls {...settings} /> : undefined}
      />
      {settings && workMode}
      {feedback}
    </div>
  );
}
