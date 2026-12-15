import { useId, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import {
  Button,
  Menu,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from '@nevo/ui';
import type { StartModel } from '../catalogue/startCatalogue';

export interface ModelEffortControlsProps {
  models: readonly Pick<StartModel, 'id' | 'title' | 'efforts'>[];
  modelId: string;
  /** Omitted means provider default, never the first listed effort. */
  effort?: string;
  disabled?: boolean;
  placeholder?: string;
  /** Optional focus targets for the owner's validation guidance. */
  modelTriggerRef?: Ref<HTMLButtonElement>;
  effortTriggerRef?: Ref<HTMLButtonElement>;
  /** Separate edit intents keep entry-specific reset/preservation policy with the owner. */
  onModelChange: (modelId: string) => void;
  onEffortChange: (effort: string | undefined) => void;
}

/** Paired start controls: the composer's quiet Button/Menu language without its Turn lifecycle. */
export function ModelEffortControls({
  models,
  modelId,
  effort,
  disabled = false,
  placeholder,
  modelTriggerRef,
  effortTriggerRef,
  onModelChange,
  onEffortChange,
}: ModelEffortControlsProps) {
  const { t } = useTranslation();
  const id = useId();
  const selected = models.find((model) => model.id === modelId);
  const modelLabel =
    selected?.title ?? placeholder ?? (modelId || t('managedSession.model.default'));
  const defaultLabel = t('sessionStart.fields.effortDefault');
  const effortLabel = effort ?? defaultLabel;
  const efforts = selected?.efforts ?? [];
  const hasEfforts = models.some((model) => model.efforts.length > 0);
  const effortDisabled = disabled || !selected || efforts.length === 0;

  if (!models.length) {
    return (
      <p className="text-body-sm text-content-secondary">
        {t('managedSession.model.sectionLabel')}:{' '}
        <span className="text-content-primary">
          {t('sessionStart.fields.providerDefaultModel')}
        </span>
      </p>
    );
  }

  return (
    <div
      role="group"
      aria-label={t('sessionStart.fields.settings')}
      // The embedded row shares the card content edge. Let padded ghost controls bleed into the
      // host inset, as in SessionTelemetrySection, instead of padding their labels a second time.
      className="-mx-control-padding-compact flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1"
    >
      <Menu>
        <MenuTrigger asChild>
          <Button
            ref={modelTriggerRef}
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            trailingIcon={ChevronDown}
            labelOverflow="wrap"
            className="max-w-full pointer-coarse:min-h-11"
            aria-label={t('managedSession.model.triggerLabel', { value: modelLabel })}
            title={modelLabel}
          >
            <span className="font-normal text-content-secondary">
              {t('managedSession.model.sectionLabel')}:
            </span>{' '}
            <span className={disabled ? 'text-content-secondary' : 'text-content-primary'}>
              {modelLabel}
            </span>
          </Button>
        </MenuTrigger>
        <MenuContent
          align="start"
          aria-label={t('managedSession.model.sectionLabel')}
          className="w-64"
        >
          <MenuLabel>{t('managedSession.model.sectionLabel')}</MenuLabel>
          <div className="max-h-[min(12rem,35dvh)] overflow-y-auto overscroll-contain">
            <MenuRadioGroup value={modelId}>
              {models.map((model) => (
                <MenuRadioItem
                  key={model.id}
                  value={model.id}
                  textValue={`${model.title} ${model.id}`}
                  className="pointer-coarse:min-h-11"
                  description={
                    models.filter((other) => other.title === model.title).length > 1
                      ? model.id
                      : undefined
                  }
                  onSelect={() => onModelChange(model.id)}
                >
                  <span className="whitespace-normal wrap-anywhere">{model.title}</span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </div>
        </MenuContent>
      </Menu>
      {hasEfforts && (
        <Menu>
          <MenuTrigger asChild>
            <Button
              ref={effortTriggerRef}
              type="button"
              variant="ghost"
              size="sm"
              disabled={effortDisabled}
              trailingIcon={ChevronDown}
              labelOverflow="wrap"
              className="max-w-full pointer-coarse:min-h-11"
              aria-label={`${t('sessionStart.fields.effort')}: ${effortLabel}`}
              aria-describedby={!selected ? `${id}-choose-model` : undefined}
            >
              <span className="font-normal text-content-secondary">
                {t('sessionStart.fields.effort')}:
              </span>{' '}
              <span className={effortDisabled ? 'text-content-secondary' : 'text-content-primary'}>
                {effortLabel}
              </span>
            </Button>
          </MenuTrigger>
          <MenuContent align="start" aria-label={t('sessionStart.fields.effort')} className="w-48">
            <MenuLabel>{t('sessionStart.fields.effort')}</MenuLabel>
            <div className="max-h-[min(12rem,35dvh)] overflow-y-auto overscroll-contain">
              <MenuRadioGroup value={effort ?? 'provider-default'}>
                <MenuRadioItem
                  className="pointer-coarse:min-h-11"
                  value="provider-default"
                  onSelect={() => onEffortChange(undefined)}
                >
                  {defaultLabel}
                </MenuRadioItem>
                {efforts.map((value) => (
                  <MenuRadioItem
                    key={value}
                    className="pointer-coarse:min-h-11"
                    value={value}
                    onSelect={() => onEffortChange(value)}
                  >
                    {value}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </div>
          </MenuContent>
        </Menu>
      )}
      {!selected && hasEfforts && (
        <span id={`${id}-choose-model`} className="sr-only">
          {t('managedSession.model.placeholder')}
        </span>
      )}
    </div>
  );
}
