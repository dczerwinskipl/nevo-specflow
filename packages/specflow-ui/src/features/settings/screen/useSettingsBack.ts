import { useRouter, useRouterState } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useWorkspaceCapabilities } from '@nevo/ui';
import { backByHistory } from '../../../app/navigation/backParent';
import { isSettingsListPage, type SettingsPlace } from '../pages/settingsPages';
import { settingsTarget } from '../pages/settingsPlace';

/**
 * The header's Back: to the page a link was followed from, and on Narrow from an entry to its
 * list. A place opened from the menu or from the list beside it has none.
 */
export function useSettingsBack(
  { page, item }: SettingsPlace,
  titleOf: (place: SettingsPlace) => string,
) {
  const { t } = useTranslation();
  const router = useRouter();
  const { supportsSplit } = useWorkspaceCapabilities();
  const state = useRouterState({ select: ({ location }) => location.state });
  const visit = state.specflowSettingsReturnTo;
  const list =
    !supportsSplit && isSettingsListPage(page) && item !== undefined ? { page } : undefined;
  const target = visit ?? list;

  return (
    target && {
      label: t('navigation.backTo', { parent: titleOf(target) }),
      onBack: () => {
        if (backByHistory({ parentIndex: visit?.index, currentIndex: state.__TSR_index })) {
          router.history.back();
        } else {
          void router.navigate(settingsTarget(target));
        }
      },
    }
  );
}
