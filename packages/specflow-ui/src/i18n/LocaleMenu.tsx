import {
  Button,
  Menu,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from '@nevo/ui';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';

import { supportedLocales, type AppLocale } from './i18n';
import { useLocale } from './LocalizationProvider';

const localeLabels = {
  en: 'common.english',
  pl: 'common.polish',
} as const satisfies Record<AppLocale, string>;

export function LocaleMenuItems() {
  const { t } = useTranslation();
  const { locale, setLocale } = useLocale();
  const labelId = useId();

  return (
    <>
      <MenuLabel id={labelId}>{t('common.language')}</MenuLabel>
      <MenuRadioGroup
        aria-labelledby={labelId}
        value={locale}
        onValueChange={(value) => {
          if (isAppLocale(value)) {
            void setLocale(value);
          }
        }}
      >
        {supportedLocales.map((option) => (
          <MenuRadioItem key={option} value={option}>
            {t(localeLabels[option])}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    </>
  );
}

export function StandaloneLocaleMenu() {
  const { t } = useTranslation();
  const { locale } = useLocale();

  return (
    <Menu>
      <MenuTrigger asChild>
        <Button
          aria-description={t('common.changeLanguage')}
          size="sm"
          trailingIcon="chevron-down"
          variant="ghost"
        >
          {t(localeLabels[locale])}
        </Button>
      </MenuTrigger>
      <MenuContent align="end" aria-label={t('common.language')}>
        <LocaleMenuItems />
      </MenuContent>
    </Menu>
  );
}

function isAppLocale(value: string): value is AppLocale {
  return supportedLocales.some((locale) => locale === value);
}
