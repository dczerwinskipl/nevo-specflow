import { useMemo } from 'react';
import type { GitOperationKind } from '@nevo/specflow-contracts/documents';
import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import type { AppLocale } from '../../../i18n';
import { fakeBranchUpdateApi } from '../../git/branch-update/BranchUpdate.stories-support';
import {
  changeRequestScenarios,
  fakeChangeRequestsApi,
  type ChangeRequestScenario,
} from '../../git/change-requests/changeRequests.stories-support';
import type { ChangeRequestsApi, CheckoutGitApi } from '../../git/read-model';
import { fakeBranchRemoteApi, REMOTE_HEAD } from '../../git/remote/remote.stories-support';
import {
  chain,
  comparisonOf,
  filesOf,
  gitOf,
  minutesAgo,
  previewOf,
  remoteOf,
  statusOf,
} from '../../git/repository/reads.stories-support';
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

const BRANCH = 'feature/single-sign-on';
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
  /** `unpushed`: 20 commits; `closes-here`: a Close merges the branch without a pull request. */
  readonly checkout?: 'uncommitted' | 'agent-working' | 'unpushed' | 'closes-here';
  /** What an accepted Close waits for. */
  readonly standing?: SpecificationClosing['standing'];
  readonly locale?: AppLocale;
}

async function workspaceOf(
  scenario: 'completed' | 'waiting',
  without: OverviewPullRequestProps['tasks'],
  standing: OverviewPullRequestProps['standing'],
): ReturnType<typeof controlCenterWorkspace> {
  const workspace = await controlCenterWorkspace(scenario);
  const { tasks } = workspace.sections;
  const cancelled = without === 'cancelled' ? 2 : 0;

  return {
    ...workspace,
    checkout: { kind: 'linked' },
    ...(standing
      ? {
          closing: {
            operationId: '6f2cf0b5-7a53-4a59-9d0c-3f1f1b8d9a10',
            step: 'waiting',
            startedAt: minutesAgo(4),
            changeRequest: { number: 83, url: 'https://github.com/nevo/nevo-crm/pull/83' },
            standing,
          },
        }
      : {}),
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

const unanswered = () => new Promise<never>(() => undefined);
const READING: ChangeRequestsApi = {
  list: unanswered,
  details: unanswered,
  current: unanswered,
  form: unanswered,
  squashMessage: unanswered,
  create: unanswered,
  creationStage: unanswered,
  markReady: unanswered,
  merge: unanswered,
};
/** Everything of the branch is in `main`. */
const INTEGRATED: ReadonlySet<string> = new Set(['merged', 'merged-now', 'merged-behind']);

/** What the Runtime reads of the branch, so that it agrees with the pull requests of `pullRequest`. */
function branchOf({
  pullRequest,
  longBranch = false,
  operation,
  checkout,
}: OverviewPullRequestProps): Pick<ControlCenterSource, 'git' | 'branchRemote' | 'branchUpdate'> {
  const name = longBranch ? LONG_BRANCH : BRANCH;
  const host =
    pullRequest === 'reading' || pullRequest === 'no-host'
      ? undefined
      : changeRequestScenarios[pullRequest];
  const create = host && 'create' in host ? host.create : undefined;
  const behind = (host && 'behind' in host ? host.behind : undefined) ?? 0;
  const isIntegrated = INTEGRATED.has(pullRequest);
  const own = chain(checkout === 'unpushed' ? 20 : 7, { head: REMOTE_HEAD });
  const wait = operation
    ? 'git-operation-in-progress'
    : checkout === 'agent-working'
      ? 'agent-working'
      : undefined;
  const git: CheckoutGitApi = {
    state: () =>
      Promise.resolve(
        gitOf({
          branch: name,
          head: REMOTE_HEAD,
          files:
            checkout === 'uncommitted'
              ? filesOf('src/Identity/SignIn.ts', 'src/Identity/api.ts')
              : [],
          ...(operation
            ? {
                operation: {
                  kind: operation,
                  startedBy: operation === 'merge' ? 'specflow' : 'git',
                },
              }
            : {}),
          waits: wait
            ? { runWithAgent: wait, commit: wait, confirm: wait, close: wait }
            : checkout === 'uncommitted'
              ? { close: 'uncommitted-files' }
              : {},
        }),
      ),
    commit: () => Promise.reject(new Error('Nothing is committed in this story')),
  };
  const remote = remoteOf({
    ...(checkout === 'unpushed' ? { unpushed: own } : {}),
    ...(create === 'pull-first' ? { origin: chain(1, { head: 'c3'.repeat(20) }) } : {}),
  });

  return {
    git,
    branchRemote: fakeBranchRemoteApi({
      ...remote,
      branch: {
        ...remote.branch!,
        name,
        head: REMOTE_HEAD,
        // The commit of the pull requests.
        remoteHead: create === 'pull-first' ? remote.branch!.remoteHead : REMOTE_HEAD,
      },
      ...(checkout === 'closes-here' ? { closesLocally: true } : {}),
    }),
    branchUpdate: fakeBranchUpdateApi(
      statusOf(previewOf({ branch: name, head: REMOTE_HEAD, ahead: own.length, behind })),
      {
        merges: true,
        commits: own,
        comparison: () =>
          comparisonOf({
            head: REMOTE_HEAD,
            commits: { total: own.length, merged: [], rest: isIntegrated ? 0 : own.length },
            ...(isIntegrated ? { integration: { state: 'integrated' } } : {}),
          }),
      },
    ),
  };
}

export function overviewPullRequestSource(props: OverviewPullRequestProps): ControlCenterSource {
  const { phase, pullRequest, tasks, standing } = props;
  const scenario = phase === 'closing' ? 'completed' : 'waiting';

  return {
    workspace: () => workspaceOf(scenario, tasks, standing),
    projection: () => controlCenterProjection(scenario),
    taskList: (query) => controlCenterTaskList(scenario, query),
    history: () => controlCenterHistory(scenario),
    ...branchOf(props),
    changeRequests:
      pullRequest === 'reading'
        ? READING
        : fakeChangeRequestsApi(pullRequest === 'no-host' ? undefined : pullRequest),
  };
}

/** The Overview of a Specification whose branch has a pull request, in the routed application. */
export function OverviewPullRequest({ locale, ...props }: OverviewPullRequestProps) {
  // The arguments of a story are plain data: the application starts again only when they change.
  const key = JSON.stringify(props);
  const source = useMemo(
    () => overviewPullRequestSource(JSON.parse(key) as OverviewPullRequestProps),
    [key],
  );

  return <RoutedSpecificationApp source={source} locale={locale} />;
}
