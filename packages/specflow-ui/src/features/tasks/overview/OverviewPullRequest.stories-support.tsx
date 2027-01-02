import { useMemo } from 'react';
import type { GitOperationKind } from '@nevo/specflow-contracts/documents';
import type { ChangeRequest, CloseResult } from '@nevo/specflow-contracts/specs';
import type { AppLocale } from '../../../i18n';
import { fakeBranchUpdateApi } from '../../git/branch-update/BranchUpdate.stories-support';
import {
  changeRequestScenarios,
  fakeChangeRequestsApi,
  type ChangeRequestScenario,
} from '../../git/change-requests/changeRequests.stories-support';
import {
  ARCHIVE_REQUEST,
  beforeClosing,
  closings,
  refusedAs,
  type ClosingScenario,
} from '../../git/next-action/closing.stories-support';
import type { ChangeRequestsApi, CheckoutGitApi } from '../../git/read-model';
import { fakeBranchRemoteApi, REMOTE_HEAD } from '../../git/remote/remote.stories-support';
import { changesApi } from '../../git/repository/RepositoryPage.stories-support';
import {
  BASE,
  chain,
  comparisonOf,
  filesOf,
  gitOf,
  previewOf,
  remoteOf,
  statusOf,
} from '../../git/repository/reads.stories-support';
import { quietWorktree } from '../execution/specification/close/close.stories-support';
import type { WorkflowExecutionApi } from '../execution/api';
import { SPEC } from '../execution/projections.stories-support';
import {
  controlCenterHistory,
  controlCenterProjection,
  controlCenterTaskList,
  controlCenterWorkspace,
} from './controlCenter.stories-support';
import { earlyProjection, earlyTaskList, earlyWorkspace } from './overviewEarly.stories-support';
import {
  RoutedSpecificationApp,
  type ControlCenterSource,
} from './ControlCenterApp.stories-support';

const BRANCH = 'feature/single-sign-on';
const LONG_BRANCH =
  'feature/nevo-6-single-sign-on-with-the-company-identity-provider-and-return-urls';

export interface OverviewPullRequestProps {
  /** `not-started`: at the first step; `working`: Tasks are open; `closing`: all are finished. */
  readonly phase: 'not-started' | 'working' | 'closing';
  /** What the Git host has for the branch; `reading`: it did not answer yet. */
  readonly pullRequest: ChangeRequestScenario | 'reading' | 'no-host';
  readonly longBranch?: boolean;
  /** In place of finished Tasks: the workflow made none, or every one was cancelled. */
  readonly tasks?: 'none' | 'cancelled';
  /** The unfinished Git operation of the checkout; a merge is the one of SpecFlow's Update branch. */
  readonly operation?: GitOperationKind;
  /** `unpushed`: 20 commits; `closes-here`: a Close merges the branch without a pull request. */
  readonly checkout?: 'uncommitted' | 'agent-working' | 'unpushed' | 'closes-here';
  /** A Close that was accepted, or in the archive what is left of it. */
  readonly closing?: ClosingScenario;
  /** Everything of the branch is in `main`, whatever its pull request says. */
  readonly inMain?: boolean;
  /** What the closing made of the open pull request of the work. */
  readonly outcome?: 'closed' | 'new-commits' | 'not-closed';
  readonly page?: 'repository' | 'ci';
  /** It is closed: its Overview in the archive. */
  readonly archived?: boolean;
  /**
   * What the Close dialog is answered with; `done`: the archive was merged at once;
   * `unanswered`: not yet.
   */
  readonly close?: 'accepted' | 'done' | 'request-open' | 'missing' | 'unanswered';
  readonly locale?: AppLocale;
}

/** The one of the work, in the scenarios with an open one. */
const WORK_REQUEST = { number: 82, url: 'https://github.com/nevo/nevo-crm/pull/82' };

const SCENARIOS = { working: 'waiting', closing: 'completed' } as const;

async function workspaceOf(
  phase: OverviewPullRequestProps['phase'],
  without: OverviewPullRequestProps['tasks'],
  {
    closing,
    archived = false,
    outcome,
  }: Pick<OverviewPullRequestProps, 'closing' | 'archived' | 'outcome'>,
): ReturnType<typeof controlCenterWorkspace> {
  const workspace =
    phase === 'not-started'
      ? await earlyWorkspace('not-started')
      : await controlCenterWorkspace(SCENARIOS[phase]);
  const { tasks } = workspace.sections;
  const cancelled = without === 'cancelled' ? 2 : 0;
  const branchChangeRequest = outcome && { ...WORK_REQUEST, outcome };

  return {
    ...workspace,
    // The Close removed the worktree, unless something of it is left to do: then it has no checkout,
    // though the Git state that the Runtime reads for it is of the main folder (`MAIN_FOLDER`).
    ...(archived && !closing
      ? {}
      : {
          checkout: {
            kind: 'linked' as const,
            integrationBranch: { branch: 'main', source: 'configured' as const },
          },
        }),
    ...(closing
      ? {
          closing: {
            ...closings[closing](),
            ...(branchChangeRequest ? { branchChangeRequest } : {}),
          },
        }
      : {}),
    ...(archived && branchChangeRequest ? { branchChangeRequest } : {}),
    ...(archived ? { closedAt: beforeClosing(12), archiveChangeRequest: ARCHIVE_REQUEST } : {}),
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
  close: unanswered,
};
/** Everything of the branch is in `main`. */
const INTEGRATED: ReadonlySet<string> = new Set(['merged', 'merged-now', 'merged-behind']);

/** What the Runtime reads for one in the archive, where only the main folder is left. */
const MAIN_FOLDER: Pick<ControlCenterSource, 'git'> = {
  git: {
    state: () => Promise.resolve(gitOf({ branch: 'main', head: REMOTE_HEAD, files: [] })),
    commit: () => Promise.reject(new Error('Nothing is committed in this story')),
  },
};

/** What the Runtime reads of the branch, so that it agrees with the pull requests of `pullRequest`. */
function branchOf({
  pullRequest,
  longBranch = false,
  operation,
  checkout,
  inMain = false,
}: OverviewPullRequestProps): Pick<ControlCenterSource, 'git' | 'branchRemote' | 'branchUpdate'> {
  const name = longBranch ? LONG_BRANCH : BRANCH;
  const host =
    pullRequest === 'reading' || pullRequest === 'no-host'
      ? undefined
      : changeRequestScenarios[pullRequest];
  const create = host && 'create' in host ? host.create : undefined;
  const behind = (host && 'behind' in host ? host.behind : undefined) ?? 0;
  const isIntegrated = inMain || INTEGRATED.has(pullRequest);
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

const closed = (more: Partial<CloseResult>): CloseResult => ({
  operationId: closings.worktree().operationId,
  specId: SPEC,
  kind: 'specification-close',
  status: 'in-progress',
  ...more,
});

/** How a Close stands once the dialog confirmed it. */
const ACCEPTED = { accepted: 'ci-running', done: 'worktree' } as const;
const acceptedOf = ({ close }: OverviewPullRequestProps) =>
  close === 'accepted' || close === 'done' ? ACCEPTED[close] : undefined;

function closesOf(
  props: OverviewPullRequestProps,
  onAccepted: () => void,
): Partial<WorkflowExecutionApi> {
  const { close, closing, inMain } = props;
  const accepted = acceptedOf(props);
  const { operationId } = closings.worktree();

  return {
    ...(close === 'unanswered' ? { close: unanswered } : {}),
    pendingClose: () =>
      Promise.resolve(
        closing
          ? { operation: closed({ status: 'main-pending', closing: closings[closing]() }) }
          : {},
      ),
    closePreview: () =>
      close === 'request-open'
        ? Promise.reject(
            refusedAs({
              reason: 'request-open',
              branch: 'main',
              changeRequest: { number: 82, url: '' },
            }),
          )
        : close === 'missing'
          ? Promise.reject(refusedAs({ reason: 'update-first', branch: 'main' }))
          : Promise.resolve({
              operationId,
              via: 'pull-request',
              ...(inMain
                ? { openChangeRequest: WORK_REQUEST }
                : { mergedRequest: { reference: '#82' } }),
              merge: {
                status: 'integrates',
                sourceBranch: BRANCH,
                targetBranch: 'main',
                commitsAhead: 0,
              },
              worktree: quietWorktree,
            }),
    ...(accepted
      ? {
          close: () => {
            onAccepted();

            return Promise.resolve(closed({ closing: closings[accepted]() }));
          },
        }
      : {}),
  };
}

/** The newest pull request with something of its own. */
const withNewest = (api: ChangeRequestsApi, more: Partial<ChangeRequest>): ChangeRequestsApi => ({
  ...api,
  list: async (...input) => {
    const list = await api.list(...input);

    return list.status === 'available'
      ? {
          ...list,
          changeRequests: list.changeRequests.map((one, index) =>
            index === 0 ? { ...one, ...more } : one,
          ),
        }
      : list;
  },
  details: async (specId, number, ...rest) => {
    const details = await api.details(specId, number, ...rest);

    return details.status === 'available' && number === WORK_REQUEST.number
      ? { ...details, changeRequest: Object.assign({}, details.changeRequest, more) }
      : details;
  },
});

function requestsOf({ pullRequest, inMain, outcome, page }: OverviewPullRequestProps) {
  if (pullRequest === 'reading') {
    return READING;
  }

  const api = fakeChangeRequestsApi(pullRequest === 'no-host' ? undefined : pullRequest);

  return pullRequest === 'merged-now' || pullRequest === 'merged-behind'
    ? // By the clock of these stories, and as Git here has its commits.
      withNewest(api, {
        endedAt: beforeClosing(48),
        ...(page ? { range: { base: BASE, head: REMOTE_HEAD } } : {}),
      })
    : outcome === 'closed'
      ? withNewest(api, { state: 'closed', endedAt: beforeClosing(11) })
      : page && inMain
        ? // As Git here has its commits.
          withNewest(api, { range: { base: BASE, head: REMOTE_HEAD } })
        : api;
}

export function overviewPullRequestSource(props: OverviewPullRequestProps): ControlCenterSource {
  const { phase, tasks } = props;
  let shown = props;

  return {
    workspace: () => workspaceOf(phase, tasks, shown),
    ...(phase === 'not-started'
      ? {
          projection: () => earlyProjection('not-started'),
          taskList: () => earlyTaskList('not-started'),
        }
      : {
          projection: () => controlCenterProjection(SCENARIOS[phase]),
          taskList: (query) => controlCenterTaskList(SCENARIOS[phase], query),
          history: () => controlCenterHistory(SCENARIOS[phase]),
        }),
    // The Runtime has the closing from the moment it accepts it.
    closes: closesOf(props, () => {
      shown = { ...props, ...(acceptedOf(props) ? { closing: acceptedOf(props)! } : {}) };
    }),
    ...(props.archived && !props.closing ? MAIN_FOLDER : branchOf(props)),
    changeRequests: requestsOf(props),
    // It is where the person goes on.
    offersRepository: props.closing === 'main-behind',
    ...(props.page ? { changes: changesApi({}) } : {}),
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

  return (
    <RoutedSpecificationApp
      source={source}
      locale={locale}
      {...(props.archived
        ? { path: `/specs/${SPEC}?collection=archive` }
        : props.page
          ? { path: `/specs/${SPEC}/${props.page}` }
          : {})}
    />
  );
}
