import type { ComponentProps, ReactNode, Ref } from 'react';
import { AgentPicker } from './AgentPicker';
import { AgentSettings, type AgentSettingsProps } from './AgentSettings';
import { useProviderLimitsState, type ProviderLimitsSource } from '../../limits/useProviderLimits';
import type { LimitsReading } from '../../limits/limitWindows';
import { usePickerLayoutAnchor } from '../../limits/usePickerLayoutAnchor';
import { PickerLimitsFeedback } from '../../limits/PickerLimitsFeedback';
import { LimitCheck } from '../../limits/LimitCheck';

type ConfigurationFieldsProps = Omit<
  ComponentProps<typeof AgentPicker>,
  'readings' | 'limitsPending'
> & {
  /** Model, Effort and Work mode of the chosen agent, shown on its card. */
  settings?: AgentSettingsProps;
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
      limitsPending={state.status === 'pending'}
      feedback={
        <>
          <PickerLimitsFeedback state={state} />
          {/* A limit held starts until a time the caller may see: only they may check it. */}
          {fields.catalogue.providers
            .filter(({ held }) => held?.until !== undefined)
            .map(({ id, title }) => (
              // Its result stays with it, apart from what follows the picker.
              <div key={id} className="pb-2">
                <LimitCheck providerId={id} name={title} limits={limits} amongAgents />
              </div>
            ))}
        </>
      }
    />
  );
}

function ConfigurationFields({
  onInteractionActiveChange: _onInteractionActiveChange,
  settings,
  rootRef,
  readings,
  limitsPending,
  feedback,
  ...picker
}: ConfigurationFieldsProps & {
  rootRef?: Ref<HTMLDivElement>;
  readings?: ReadonlyMap<string, LimitsReading>;
  limitsPending?: boolean;
  feedback?: ReactNode;
}) {
  return (
    <div ref={rootRef} className="@container grid min-w-0 gap-3" data-agent-configuration="">
      <AgentPicker
        {...picker}
        readings={readings}
        limitsPending={limitsPending}
        selectedConfiguration={settings ? <AgentSettings {...settings} /> : undefined}
      />
      {feedback}
    </div>
  );
}
