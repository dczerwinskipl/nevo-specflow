import type { TFunction } from 'i18next';
import type { AgentSettingOption } from './AgentSettingMenu';

/** A work mode as a menu needs it, whichever catalogue it comes from. */
export interface ModeSettingSource {
  readonly id: string;
  readonly title: string;
  readonly disabled?: boolean | undefined;
  /** The catalogue's own words for a disabled mode. */
  readonly reason?: string | undefined;
  /** Disabled only because the selected model does not run in it. */
  readonly modelUnsupported?: boolean | undefined;
  /** Runs without isolation: said on the option, before it is picked. */
  readonly unrestricted?: boolean | undefined;
}

/** The work modes as menu options: why one cannot be picked, and what an unrestricted one means. */
export function modeSettingOptions(
  modes: readonly ModeSettingSource[],
  t: TFunction,
): AgentSettingOption[] {
  return modes.map((mode) => ({
    id: mode.id,
    title: mode.title,
    disabled: mode.disabled === true || mode.modelUnsupported === true,
    description: mode.modelUnsupported
      ? t('managedSession.intent.modelUnsupported')
      : mode.disabled
        ? (mode.reason ?? t('managedSession.intent.unavailable'))
        : mode.unrestricted
          ? t('managedSession.intent.unrestrictedWarning')
          : undefined,
  }));
}

/**
 * A model's title in the owner's language. Titles are the provider's own names and stay as they
 * are, except the alias `default` ("Default (recommended)"): that is a phrase, not a name.
 */
export function modelSettingTitle(
  model: { readonly id: string; readonly title: string },
  t: TFunction,
): string {
  return model.id === 'default' && /^default\b/iu.test(model.title)
    ? /recommended/iu.test(model.title)
      ? t('sessionStart.fields.defaultModelRecommended')
      : t('managedSession.model.default')
    : model.title;
}

/** The models as menu options; two with one title are told apart by their ids. */
export function modelSettingOptions(
  models: readonly {
    readonly id: string;
    readonly title: string;
    readonly unsupported?: boolean;
  }[],
  t: TFunction,
): AgentSettingOption[] {
  return models.map((model) => ({
    id: model.id,
    title: modelSettingTitle(model, t),
    disabled: model.unsupported,
    description: model.unsupported
      ? t('managedSession.model.modeUnsupported')
      : models.filter((other) => other.title === model.title).length > 1
        ? model.id
        : undefined,
  }));
}
