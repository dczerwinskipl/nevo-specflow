import { AppContent, AppWorkspaceBody, defineSecondaryStack, type SecondaryData } from '@nevo/ui';
import { translateNow } from '../../../i18n/message';
import { useChangeRequestDetails } from '../read-model';
import { CheckDetails, type CheckDetailsProps } from './CheckDetails';
import { CHECK_DETAILS } from './pageTexts';

export interface CheckParams {
  readonly specId: string;
  /** Of the pull request. */
  readonly number: number;
  readonly checkKey: string;
}

/** The details of a check over the page of a phone; beside it they are in its own pane. */
export const checkStack = defineSecondaryStack<
  CheckParams,
  CheckDetailsProps,
  { check: Record<never, never> }
>({
  id: 'git-check',
  initial: 'check',
  instanceId: ({ number, checkKey }) => `${String(number)}/${checkKey}`,
  tabLabel: ({ checkKey }) => checkKey,
  useData: function useCheckScreenData({
    specId,
    number,
    checkKey,
  }): SecondaryData<CheckDetailsProps> {
    // The page under it follows them: this only shows what it reads.
    const { data, isError } = useChangeRequestDetails(specId, number, { enabled: false });
    const details = data?.status === 'available' ? data : undefined;

    return {
      status: 'ready',
      data: {
        checkKey,
        checks: details ? (details.checks ?? []) : isError || data ? undefined : 'loading',
        read: {
          readAt: details?.readAt,
          isOld: isError || details?.failure !== undefined,
        },
      },
    };
  },
  screens: {
    check: {
      get title() {
        return translateNow(CHECK_DETAILS.title.key);
      },
      component: ({ data }) => (
        <AppContent className="w-full">
          <AppWorkspaceBody padding="none" scroll="area">
            <CheckDetails {...data} />
          </AppWorkspaceBody>
        </AppContent>
      ),
    },
  },
});
