import { useId, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { AgentSettingFact, AgentSettingMenu } from '../../shared/agent-settings/AgentSettingMenu';
import {
  modelSettingOptions,
  modelSettingTitle,
  modeSettingOptions,
  type ModeSettingSource,
} from '../../shared/agent-settings/settingOptions';
import type { StartModel } from '../catalogue/startCatalogue';

/** The work mode of the Session: the owner's choice (New Session), or what the Runtime will use. */
export type AgentModeSetting =
  | {
      readonly kind: 'fixed';
      /** Undefined while no model decides it. */
      readonly title: string | undefined;
    }
  | {
      readonly kind: 'choice';
      readonly modes: readonly ModeSettingSource[];
      /** Empty until a model decides which modes can run: the default applies. */
      readonly modeId: string;
      readonly disabled: boolean;
      readonly onChange: (modeId: string) => void;
    };

export interface AgentSettingsProps {
  models: readonly Pick<StartModel, 'id' | 'title' | 'efforts'>[];
  modelId: string;
  /** Omitted means provider default, never the first listed effort. */
  effort?: string;
  /** Required: every place that configures an agent says its work mode, chosen or decided. */
  mode: AgentModeSetting;
  disabled?: boolean;
  placeholder?: string;
  /** Optional focus targets for the owner's validation guidance. */
  modelTriggerRef?: Ref<HTMLButtonElement>;
  effortTriggerRef?: Ref<HTMLButtonElement>;
  /** Separate edit intents keep entry-specific reset/preservation policy with the owner. */
  onModelChange: (modelId: string) => void;
  onEffortChange: (effort: string | undefined) => void;
}

const providerDefault = 'provider-default';

/** Model, Effort and Work mode of the agent chosen for a start, together on its card. */
export function AgentSettings({
  models,
  modelId,
  effort,
  mode,
  disabled = false,
  placeholder,
  modelTriggerRef,
  effortTriggerRef,
  onModelChange,
  onEffortChange,
}: AgentSettingsProps) {
  const { t } = useTranslation();
  const id = useId();
  const selected = models.find((model) => model.id === modelId);
  const modelLabel = selected
    ? modelSettingTitle(selected, t)
    : (placeholder ?? (modelId || t('managedSession.model.default')));
  const defaultLabel = t('sessionStart.fields.effortDefault');
  const effortLabel = effort ?? defaultLabel;
  const efforts = selected?.efforts ?? [];
  const hasEfforts = models.some((model) => model.efforts.length > 0);
  const modeLabel = t('managedSession.intent.sectionLabel');
  const chosenMode =
    mode.kind === 'choice' ? mode.modes.find((item) => item.id === mode.modeId) : undefined;
  const modeValue = chosenMode?.title ?? defaultLabel;
  const fixedMode =
    mode.kind === 'fixed'
      ? (mode.title ?? (!selected && models.length > 0 ? defaultLabel : undefined))
      : undefined;

  return (
    <>
      <div
        role="group"
        aria-label={t('sessionStart.fields.settings')}
        // The embedded row shares the card content edge. Let padded ghost controls bleed into the
        // host inset (padding and border), as in SessionTelemetrySection, instead of padding their labels a second time.
        className="-mx-[calc(var(--spacing-control-padding-compact)+1px)] flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1"
      >
        {models.length > 0 ? (
          <AgentSettingMenu
            triggerRef={modelTriggerRef}
            label={t('managedSession.model.sectionLabel')}
            name={t('managedSession.model.triggerLabel', { value: modelLabel })}
            value={modelLabel}
            disabled={disabled}
            options={modelSettingOptions(models, t)}
            selectedId={modelId}
            onSelect={onModelChange}
          />
        ) : (
          <AgentSettingFact
            label={t('managedSession.model.sectionLabel')}
            value={t('sessionStart.fields.providerDefaultModel')}
          />
        )}
        {hasEfforts && (
          <AgentSettingMenu
            triggerRef={effortTriggerRef}
            label={t('sessionStart.fields.effort')}
            name={`${t('sessionStart.fields.effort')}: ${effortLabel}`}
            value={effortLabel}
            disabled={disabled || efforts.length === 0}
            describedBy={!selected ? `${id}-choose-model` : undefined}
            options={[
              { id: providerDefault, title: defaultLabel },
              ...efforts.map((value) => ({ id: value, title: value })),
            ]}
            selectedId={effort ?? providerDefault}
            onSelect={(value) => onEffortChange(value === providerDefault ? undefined : value)}
          />
        )}
        {fixedMode ? <AgentSettingFact label={modeLabel} value={fixedMode} /> : null}
        {mode.kind === 'choice' && mode.modes.length > 0 ? (
          <AgentSettingMenu
            label={modeLabel}
            name={t('managedSession.intent.triggerLabel', { value: modeValue })}
            value={modeValue}
            disabled={disabled || mode.disabled}
            describedBy={!selected && models.length > 0 ? `${id}-choose-model` : undefined}
            options={modeSettingOptions(mode.modes, t)}
            selectedId={mode.modeId}
            onSelect={mode.onChange}
          />
        ) : null}
        {!selected && models.length > 0 && (
          <span id={`${id}-choose-model`} className="sr-only">
            {t('managedSession.model.placeholder')}
          </span>
        )}
      </div>
      {/* Not only in the menu: what an unrestricted choice means stays in view until Start. */}
      {chosenMode?.unrestricted && (
        <p className="m-0 pb-1.5 text-body-sm text-content-secondary">
          {t('managedSession.intent.unrestrictedWarning')}
        </p>
      )}
    </>
  );
}
