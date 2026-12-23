import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { AgentSettingMenu } from '../shared/agent-settings/AgentSettingMenu';
import { modelSettingOptions, modelSettingTitle } from '../shared/agent-settings/settingOptions';

/**
 * The models the Composer offers. Honors the catalogue's own modelOverride/effortOverride
 * capability flags rather than assuming every listed model is overridable. A model with one effort
 * or none has no effort to choose.
 */
function modelItemsOf(provider: ModelEffortProvider | undefined) {
  if (!provider?.capabilities.modelOverride || !provider.models.length) {
    return [];
  }

  const withEffort = provider.capabilities.effortOverride;

  return provider.models.map((model) => ({
    id: model.modelId,
    title: model.title,
    efforts: withEffort ? model.efforts : [],
    hasEfforts: withEffort && model.efforts.length > 1,
  }));
}

/**
 * What the picker reads from a provider: only its model list and the two override capabilities.
 * A full `ProviderDescriptor` satisfies it; the pending Session of a start
 * (`start/handoff/StartedSessionPlaceholder`) builds one from its start values alone, without
 * inventing the descriptor's other fields.
 */
export interface ModelEffortProvider {
  capabilities: Pick<ProviderDescriptor['capabilities'], 'modelOverride' | 'effortOverride'>;
  models: ProviderDescriptor['models'];
}

/** The currently selected model (and, when the provider supports it, effort) for the next Turn. */
export interface ModelEffortValue {
  modelId: string;
  effort?: string;
}

/**
 * The Composer's Model and Effort for the next Turn: the same two setting menus an agent card has
 * (`AgentSettingMenu`), in their toolbar form, the value alone. The provider descriptor decides what
 * they offer; with no model to choose nothing is rendered, so a caller never repeats that rule.
 *
 * Every model pick fires a complete `onChange` at once: the selected effort when the new model
 * offers it, else that model's first one, which its own trigger then shows. The Effort menu lists
 * the model's efforts only, without "Default": a Turn that names no effort inherits the Session's
 * (`StartTurn`), so that entry could not do what it says.
 */
export function ModelEffortPicker({
  provider,
  value,
  onChange,
  disabled = false,
  compact = false,
  modelIds,
  placeholder,
}: {
  provider: ModelEffortProvider | undefined;
  value: ModelEffortValue | undefined;
  onChange: (modelId: string, effort?: string) => void;
  disabled?: boolean;
  /**
   * The models the selected work mode runs (its catalogue `modelIds`); absent: all. Any other
   * model is listed disabled, saying the mode does not run it, so no refused pair can be picked.
   */
  modelIds?: readonly string[];
  /** Narrows the model trigger where the toolbar has less room; it stays a text trigger. */
  compact?: boolean;
  /**
   * Shown when no listed model is selected, instead of the value's id or the provider default: a
   * start that must name one of the provider's models ("Choose a model").
   */
  placeholder?: string;
}) {
  const { t } = useTranslation();
  const models = useMemo(() => modelItemsOf(provider), [provider]);
  if (models.length === 0) {
    return null;
  }

  const selected = models.find((item) => item.id === value?.modelId);
  const modelLabel = selected
    ? modelSettingTitle(selected, t)
    : (placeholder ??
      // A session model the catalogue no longer lists is still shown (its raw id), and a session
      // with none chosen runs the provider's default: neither is a "select a model" prompt.
      value?.modelId ??
      t('managedSession.model.default'));
  const effortLabel = value?.effort ?? t('sessionStart.fields.effortDefault');
  const pickModel = (modelId: string) => {
    const next = models.find((item) => item.id === modelId);
    onChange(
      modelId,
      next?.hasEfforts
        ? value?.effort && next.efforts.includes(value.effort)
          ? value.effort
          : next.efforts[0]
        : undefined,
    );
  };

  return (
    <div className="flex min-w-0 items-center">
      <AgentSettingMenu
        appearance="toolbar"
        align="end"
        id="managed-model"
        maxWidth={compact ? '7.5rem' : '14rem'}
        dense={compact}
        label={t('managedSession.model.sectionLabel')}
        name={t('managedSession.model.triggerLabel', { value: modelLabel })}
        value={modelLabel}
        disabled={disabled}
        options={modelSettingOptions(
          models.map((item) => ({
            ...item,
            unsupported: modelIds !== undefined && !modelIds.includes(item.id),
          })),
          t,
        )}
        selectedId={selected?.id ?? ''}
        onSelect={pickModel}
      />
      {selected && (selected.hasEfforts || value?.effort) ? (
        <AgentSettingMenu
          appearance="toolbar"
          align="end"
          id="managed-effort"
          maxWidth={compact ? '5rem' : '8rem'}
          dense={compact}
          keepWidth
          label={t('sessionStart.fields.effort')}
          name={`${t('sessionStart.fields.effort')}: ${effortLabel}`}
          value={effortLabel}
          disabled={disabled || !selected.hasEfforts}
          options={selected.efforts.map((effort) => ({ id: effort, title: effort }))}
          selectedId={value?.effort ?? ''}
          onSelect={(effort) => onChange(selected.id, effort)}
        />
      ) : null}
    </div>
  );
}
