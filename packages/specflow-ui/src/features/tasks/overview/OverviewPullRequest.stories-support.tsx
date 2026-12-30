import { useMemo } from 'react';
import type { GitOperationKind } from '@nevo/specflow-contracts/documents';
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
  /** In place of finished Tasks: the workflow made none, or every one was cancelled. */
  readonly tasks?: 'none' | 'cancelled';
  /** The unfinished Git operation of the checkout; a merge is the one of SpecFlow's Update branch. */
  readonly operation?: GitOperationKind;
  readonly locale?: AppLocale;
}

async function workspaceOf(
  scenario: 'completed' | 'waiting',
  without: OverviewPullRequestProps['tasks'],
): ReturnType<typeof controlCenterWorkspace> {
  const workspace = await controlCenterWorkspace(scenario);
  const { tasks } = workspace.sections;
  const cancelled = without === 'cancelled' ? 2 : 0;

  return {
    ...workspace,
    checkout: { kind: 'linked' },
    ...(without && tasks.state === 'available'
      ? {
          sections: {
            ...workspace.sections,
            tasks: {
              ...tasks,
              data: { ...tasks.data, completed: 0, total: 0, cancelled, ended: 0, onHold: 0 },
            },
          },
        }
      : {}),
  };
}

export function overviewPullRequestSource({
  phase,
  pullRequest,
  longBranch = false,
  tasks,
  operation,
}: OverviewPullRequestProps): ControlCenterSource {
  const scenario = phase === 'closing' ? 'completed' : 'waiting';
  const unanswered = new Promise<never>(() => undefined);

  return {
    workspace: () => workspaceOf(scenario, tasks),
    projection: () => controlCenterProjection(scenario),
    taskList: (query) => controlCenterTaskList(scenario, query),
    history: () => controlCenterHistory(scenario),
    git: {
      state: () =>
        Promise.resolve({
          git: 'on',
          canCommit: true,
          canViewWorktree: true,
          branch: longBranch ? LONG_BRANCH : 'feature/single-sign-on',
          base: 'main',
          revision: 'clean',
          files: [],
          attempts: [],
          ...(operation
            ? {
                operation: {
                  kind: operation,
                  startedBy: operation === 'merge' ? 'specflow' : 'git',
                },
                waits: {
                  runWithAgent: 'git-operation-in-progress',
                  commit: 'git-operation-in-progress',
                  confirm: 'git-operation-in-progress',
                  close: 'git-operation-in-progress',
                },
              }
            : { waits: {} }),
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
            squashMessage: () => unanswered,
            create: () => unanswered,
            creationStage: () => unanswered,
            markReady: () => unanswered,
            merge: () => unanswered,
          }
        : fakeChangeRequestsApi(pullRequest === 'no-host' ? undefined : pullRequest),
  };
}

/** The Overview of a Specification whose branch has a pull request, in the routed application. */
export function OverviewPullRequest({ locale, ...props }: OverviewPullRequestProps) {
  const { phase, pullRequest, longBranch, tasks, operation } = props;
  const source = useMemo(
    () => overviewPullRequestSource({ phase, pullRequest, longBranch, tasks, operation }),
    [phase, pullRequest, longBranch, tasks, operation],
  );

  return <RoutedSpecificationApp source={source} locale={locale} />;
}
