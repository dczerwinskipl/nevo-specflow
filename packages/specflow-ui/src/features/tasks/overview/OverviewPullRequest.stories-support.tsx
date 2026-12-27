import { useMemo } from 'react';
import type { AppLocale } from '../../../i18n';
import {
  fakeChangeRequestsApi,
  type ChangeRequestScenario,
} from '../../git/change-requests/changeRequests.stories-support';
import {
  controlCenterHistory,
  controlCenterProjection,
  controlCenterTaskList,
  controlCenterWorkspace,
} from './controlCenter.stories-support';
import {
  RoutedSpecificationApp,
  type ControlCenterSource,
} from './ControlCenterApp.stories-support';

const LONG_BRANCH =
  'feature/nevo-6-single-sign-on-with-the-company-identity-provider-and-return-urls';

export interface OverviewPullRequestProps {
  /** `working`: Tasks are open; `closing`: all are finished. */
  readonly phase: 'working' | 'closing';
  /** What the Git host has for the branch; `reading`: it did not answer yet. */
  readonly pullRequest: ChangeRequestScenario | 'reading' | 'no-host';
  readonly longBranch?: boolean;
  readonly locale?: AppLocale;
}

export function overviewPullRequestSource({
  phase,
  pullRequest,
  longBranch = false,
}: OverviewPullRequestProps): ControlCenterSource {
  const scenario = phase === 'closing' ? 'completed' : 'waiting';
  const unanswered = new Promise<never>(() => undefined);

  return {
    workspace: async () => ({
      ...(await controlCenterWorkspace(scenario)),
      checkout: { kind: 'linked' },
    }),
    projection: () => controlCenterProjection(scenario),
    taskList: (query) => controlCenterTaskList(scenario, query),
    history: () => controlCenterHistory(scenario),
    git: {
      state: () =>
        Promise.resolve({
          git: 'on',
          branch: longBranch ? LONG_BRANCH : 'feature/single-sign-on',
          base: 'main',
          revision: 'clean',
          files: [],
          incomplete: false,
          attempts: [],
          waits: { runWithAgent: false, close: false, confirm: false },
        }),
      commit: () => Promise.reject(new Error('Nothing to commit in this story')),
    },
    changeRequests:
      pullRequest === 'reading'
        ? {
            list: () => unanswered,
            details: () => unanswered,
            current: () => unanswered,
            form: () => unanswered,
            create: () => unanswered,
            markReady: () => unanswered,
            merge: () => unanswered,
          }
        : fakeChangeRequestsApi(pullRequest === 'no-host' ? undefined : pullRequest),
  };
}

/** The Overview of a Specification whose branch has a pull request, in the routed application. */
export function OverviewPullRequest({ locale, ...props }: OverviewPullRequestProps) {
  const { phase, pullRequest, longBranch } = props;
  const source = useMemo(
    () => overviewPullRequestSource({ phase, pullRequest, longBranch }),
    [phase, pullRequest, longBranch],
  );

  return <RoutedSpecificationApp source={source} locale={locale} />;
}
