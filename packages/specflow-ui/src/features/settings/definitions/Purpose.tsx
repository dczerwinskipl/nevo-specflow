import { useTranslation } from 'react-i18next';
import { SettingRow } from '../parts/SettingRow';

/** When a definition applies and what its author is told. */
export function Purpose({ useWhen, instructions }: { useWhen: string; instructions?: string }) {
  const { t } = useTranslation();

  return (
    <>
      <SettingRow prose label={t('settings.types.useWhen')} value={useWhen} />
      {instructions ? (
        <SettingRow prose label={t('settings.types.guidance')} value={instructions} />
      ) : null}
    </>
  );
}
