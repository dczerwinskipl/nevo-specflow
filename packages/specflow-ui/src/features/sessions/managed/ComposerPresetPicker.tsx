import { useTranslation } from 'react-i18next';
import { LockKeyhole } from 'lucide-react';
import { AgentSettingMenu } from '../shared/agent-settings/AgentSettingMenu';
import { modeSettingOptions } from '../shared/agent-settings/settingOptions';
import type { WorkModeOption } from './workModes';

/**
 * The Composer toolbar's "Tryb pracy" entry (full-session.md "Composer"): the provider's own
 * work modes, exactly as its catalogue lists them — in catalogue order, under the catalogue's own
 * titles, usable ones only (a disabled option, with the catalogue's reason, is the Session's
 * current mode once it became unusable; see `runtimeWorkModes`) (the Runtime is the
 * source of truth; this component knows no mode vocabulary). The caller maps its catalogue
 * onto `WorkModeOption`s (`runtimeWorkModes` for a managed Session) and the picked id back onto its
 * own command. Renders nothing when the catalogue offers
 * no modes. Distinct from the Model · effort picker.
 *
 * A text trigger on every layout, with no leading icon (an icon-only compact trigger would hide
 * which mode is selected). `compact` only narrows the truncation cap,
 * and `title` carries the full label when it is truncated.
 *
 * The same setting menu as Model and Effort beside it and on an agent's card (`AgentSettingMenu`).
 */
export function ComposerModePicker({
  options,
  value,
  onChange,
  disabled = false,
  compact = false,
  effectiveLabel,
  temporarilyLocked = false,
}: {
  options: readonly WorkModeOption[];
  /** The selected mode id; `undefined` shows the placeholder. */
  value: string | undefined;
  onChange: (modeId: string) => void;
  disabled?: boolean;
  /** Narrows the trigger's truncation cap on the narrow/mobile layout; it stays a text trigger. */
  compact?: boolean;
  /** The mode the next message will actually use during a checkout lock. */
  effectiveLabel?: string;
  temporarilyLocked?: boolean;
}) {
  const { t } = useTranslation();
  if (options.length === 0) {
    return null;
  }

  const triggerLabel =
    effectiveLabel ??
    options.find((option) => option.id === value)?.title ??
    t('managedSession.intent.placeholder');

  return (
    <AgentSettingMenu
      appearance="toolbar"
      id="managed-intent"
      maxWidth={compact ? '9rem' : '14rem'}
      dense={compact}
      label={t('managedSession.intent.sectionLabel')}
      name={t('managedSession.intent.triggerLabel', { value: triggerLabel })}
      value={triggerLabel}
      leadingIcon={temporarilyLocked ? LockKeyhole : undefined}
      disabled={disabled}
      options={modeSettingOptions(options, t)}
      selectedId={value ?? ''}
      onSelect={onChange}
    />
  );
}
