import { LanguageMenu, LanguageMenuItems } from '@nevo/ui';
import { useTranslation } from 'react-i18next';

import { supportedLocales, type AppLocale } from './i18n';
import { useLocale } from './LocalizationProvider';

const localeLabels = {
  en: 'common.english',
  pl: 'common.polish',
} as const satisfies Record<AppLocale, string>;

function useLocaleChoice() {
  const { t } = useTranslation();
  const { locale, setLocale } = useLocale();

  return {
    labels: { language: t('common.language'), changeLanguage: t('common.changeLanguage') },
    languages: supportedLocales.map((value) => ({ value, label: t(localeLabels[value]) })),
    value: locale,
    onValueChange: (next: AppLocale) => void setLocale(next),
  };
}

export function LocaleMenuItems() {
  return <LanguageMenuItems {...useLocaleChoice()} />;
}

export function StandaloneLocaleMenu() {
  return <LanguageMenu {...useLocaleChoice()} />;
}
