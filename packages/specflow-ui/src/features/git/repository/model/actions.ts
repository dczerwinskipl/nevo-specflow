import type {
  BranchUpdateBlocker,
  BranchUpdatePreview,
  SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../../i18n/message';
import { blockerText } from '../../branch-update/blockerText';
import type { ClosingTone, NextAction } from '../../next-action/action';
import {
  gitOperationHolding,
  gitOperationKey,
  isAgentWorking,
  isNamed,
  type BranchRef,
} from '../../read-model';
import {
  isMerged,
  openPullOf,
  type ActionReads,
  type BranchModel,
  type BranchPreview,
} from './model';
import { isIntegrated } from './pulls';

/** What the page can change. Everything that only shows something is a link or a row. */
export const ACTIONS = ['commit', 'push', 'pull', 'update', 'create'] as const;
export type ActionId = (typeof ACTIONS)[number];

/**
 * Where the thing is that a reason names; `overview`: how far the Close got; `compare`: the comparison
 * that failed, once again.
 */
export type WayOut =
  | { readonly kind: 'session'; readonly sessionId: string }
  | { readonly kind: 'documents' }
  | { readonly kind: 'overview' }
  | { readonly kind: 'compare' };

export type ActionState =
  | { readonly kind: 'ready' }
  /** `reason` is absent where the page says it once for all its actions (`PageCause`). */
  | {
      readonly kind: 'held';
      readonly reason?: Message | undefined;
      readonly wayOut?: WayOut | undefined;
    }
  /** In place of the button while its operation runs. */
  | { readonly kind: 'running'; readonly label: Message };

export interface PageCause {
  readonly kind: PageCauseKind | 'off-limits' | 'closing' | 'closing-waits' | 'closing-failed';
  readonly text: Message;
  readonly wayOut?: WayOut | undefined;
}

/** What is known of a merge with the branch of the same name on the remote. */
export interface Upstream {
  readonly preview: BranchUpdatePreview | undefined;
  readonly isFailed: boolean;
}

/** The operations of this page, and what it waits for after them. */
export interface PageProgress {
  readonly running?: 'push' | 'pull' | 'update' | undefined;
  /** Actions that wait for what an operation of this page changed to be read again. */
  readonly waiting?: ReadonlySet<ActionId> | undefined;
  /** That read failed: nothing starts from data of before the operation. */
  readonly isOld?: boolean | undefined;
}

/** Why SpecFlow never makes this update, so it is not offered and Git is the way. */
export interface UpdateInGit {
  readonly reason: Message;
  /** What the reason is about, as Git names it: the settings that would change the merge. */
  readonly settings?: readonly string[] | undefined;
}

export interface PageActions {
  readonly cause: PageCause | undefined;
  readonly updateInGit?: UpdateInGit | undefined;
  /** Of the actions the page shows. */
  readonly states: Partial<Record<ActionId, ActionState>>;
  /** Whether an open pull request can be merged from here; what the host says of it comes on top. */
  readonly mayMerge: boolean;
}

/**
 * Causes that hold the whole page; with more of them the first is named. `operation`: started in Git;
 * `specflow`: an operation of SpecFlow, such as an open branch update; `in-use`: something has the
 * folder of a branch by its name; `folder-missing`: Git still has a worktree for the branch, and its
 * folder was deleted; `unmanaged`: SpecFlow did not make the worktree of a branch by its name, and
 * changes no files there.
 */
const PAGE_CAUSES = [
  'access',
  'operation',
  'specflow',
  'agent',
  'agent-unknown',
  'in-use',
  'folder-missing',
  'unmanaged',
] as const;
type PageCauseKind = (typeof PAGE_CAUSES)[number];

/**
 * Of a branch by its name the Runtime does not say who holds its folder, so a turn that nobody knows
 * the end of looks like an agent at work.
 */
const causeOf = (ref: BranchRef, kind: PageCauseKind): PageCauseKind =>
  isNamed(ref) && (kind === 'agent' || kind === 'agent-unknown') ? 'in-use' : kind;

type Hold =
  | { readonly page: PageCauseKind }
  | { readonly reason: Message; readonly wayOut?: WayOut | undefined }
  /** A read that is on its way. */
  | 'waits'
  /** The row next to it says why. */
  | 'said';

const page = (kind: PageCauseKind): Hold => ({ page: kind });
const isOnPage = (hold: Hold | undefined): hold is { readonly page: PageCauseKind } =>
  typeof hold === 'object' && 'page' in hold;
const because = (key: Message['key'], values?: Message['values'], wayOut?: WayOut): Hold => ({
  reason: message(key, values),
  wayOut,
});

const DOCUMENTS: WayOut = { kind: 'documents' };

/** The Session of the agent that holds the checkout, where a read names it. */
function sessionOf({ remote, status }: ActionReads): WayOut | undefined {
  const blockers = [
    ...(status?.kind === 'preview' ? status.preview.blockers : []),
    ...(remote?.remote ? remote.blockers : []),
  ];
  const holder = blockers
    .filter(({ kind }) => kind === 'agent-turn')
    .map((blocker) => blocker.holder)
    .find((one) => one?.kind === 'external');

  return holder?.kind === 'external' ? { kind: 'session', sessionId: holder.ownerId } : undefined;
}

const isAgentUnknown = ({ holder }: Pick<BranchUpdateBlocker, 'holder'>) =>
  holder?.kind === 'external' && holder.phase === 'unknown';

/** What a blocker of a push, a pull or an update holds, when it holds everything on the page. */
function pageHold(blocker: Pick<BranchUpdateBlocker, 'kind' | 'holder'>): Hold | undefined {
  switch (blocker.kind) {
    case 'agent-turn':
      return page(isAgentUnknown(blocker) ? 'agent-unknown' : 'agent');
    case 'git-operation-in-progress':
      return page('operation');
    case 'operation-in-progress':
      return page('specflow');
    case 'worktree-missing':
      return page('folder-missing');
    case 'worktree-unmanaged':
      return page('unmanaged');
    default:
      return undefined;
  }
}

/** The actions this state shows, in the order of the page's sections. */
export function shownActions(model: BranchModel, reads: ActionReads): readonly ActionId[] {
  const { requests, close } = reads;
  if (close) {
    return [];
  }

  return [
    // Of a branch by its name nothing is committed here.
    ...(!isNamed(model.ref) && model.files.length > 0 ? (['commit'] as const) : []),
    ...(isPushShown(model, reads) ? (['push'] as const) : []),
    ...(isPullShown(model, reads) && !isUnmanaged(reads) ? (['pull'] as const) : []),
    ...(isUpdateShown(model) &&
    !isUnmanaged(reads) &&
    !isStoppedByConflict(model) &&
    !updateInGit(model, reads)
      ? (['update'] as const)
      : []),
    ...(isCreateShown(model, requests) ? (['create'] as const) : []),
  ];
}

const isOnTarget = ({ remote }: ActionReads) =>
  remote?.remote ? remote.blockers.some(({ kind }) => kind === 'on-integration-branch') : false;

/** Also a branch the remote has at an older commit, although none of its commits is new there. */
export const isPushShown = (model: BranchModel, reads: ActionReads): boolean =>
  !isOnTarget(reads) &&
  (model.unpushed.total > 0 ||
    (reads.remote?.remote ? reads.remote.branch?.state === 'to-push' : false));

/** The integration branch has a pull of its own, which only ever moves it forward. */
const isPullShown = (model: BranchModel, { remote }: ActionReads): boolean =>
  model.origin.total > 0 &&
  (!model.isIntegration || (remote?.remote ? remote.integration?.local?.ahead === 0 : false));

/** To a branch by its name that is merged nobody brings commits. */
const isUpdateShown = (model: BranchModel): boolean =>
  model.incoming.total > 0 &&
  // The commits of an open merge are on their way already.
  !model.merge &&
  !(isNamed(model.ref) && isMerged(model));

/** SpecFlow changes no files in a worktree it did not make, so what would is not offered. */
const isUnmanaged = ({ git }: ActionReads): boolean => git?.isForeign === true;

/**
 * An update of a branch by its name ends at a conflict and changes nothing, so with a known one it is
 * not offered. Of work that was taken back the update asks first, and then it can merge otherwise.
 */
export const isStoppedByConflict = ({ ref, willConflict, preview }: BranchModel): boolean =>
  isNamed(ref) && willConflict.length > 0 && !preview?.merged?.takenBack;

/**
 * The installed Git, or its settings, keep SpecFlow from updating a branch by its name, and waiting
 * changes neither. Said only where nothing before it does: whose the branch and its worktree are, a
 * conflict, or a missing right.
 */
function updateInGit(model: BranchModel, reads: ActionReads): UpdateInGit | undefined {
  const { preview } = model;
  if (
    !isNamed(model.ref) ||
    !preview ||
    reads.status?.canUpdate === false ||
    !isUpdateShown(model) ||
    isUnmanaged(reads) ||
    isStoppedByConflict(model) ||
    offLimitsOf(model, reads)
  ) {
    return undefined;
  }

  const blocker = preview.blockers.find(
    ({ kind }) => kind === 'merge-settings' || kind === 'git-too-old',
  );
  const reason = blocker && blockerText(blocker, preview)?.[0];

  return reason && { reason, settings: blocker.settings };
}

const isCreateShown = (model: BranchModel, requests: SpecChangeRequests | undefined) =>
  requests !== undefined &&
  openPullOf(model) === undefined &&
  // Nothing to propose is said by the branch's own section: no action waits for it.
  (requests.status === 'available'
    ? (requests.create !== undefined && requests.create !== 'nothing-new') ||
      // Only a right that is missing: during a Close nobody can.
      (!requests.can.push && requests.can.withheld === undefined && model.ahead > 0)
    : model.ahead > 0 && CREATE_UNAVAILABLE[requests.reason] !== undefined);

const CREATE_UNAVAILABLE: Partial<
  Record<Extract<SpecChangeRequests, { status: 'unavailable' }>['reason'], Message['key']>
> = {
  'no-remote': 'git.page.needsRemote.create',
  'unknown-host': 'git.page.noHost',
  unsupported: 'git.page.noHost',
};

const INCOMPLETE = {
  'too-many-files': 'git.page.commitHeld.too-many-files',
  'records-unreadable': 'git.page.commitHeld.records-unreadable',
  'status-unreadable': 'git.page.commitHeld.status-unreadable',
} as const;

function commitHold(reads: ActionReads): Hold | undefined {
  const { git } = reads;
  if (git?.canCommit === false) {
    return because('git.page.noRight.commit');
  }

  const wait = git?.waits?.commit;
  switch (wait) {
    case 'git-operation-in-progress':
      return page(git?.operation?.startedBy === 'specflow' ? 'specflow' : 'operation');
    case 'agent-working':
      return page('agent');
    case 'agent-outcome-unknown':
      return page('agent-unknown');
    default:
      break;
  }

  if (git?.incompleteCause) {
    return because(INCOMPLETE[git.incompleteCause]);
  }

  // The owner's commit is what ends the other two.
  return wait === undefined || wait === 'uncommitted-files' || wait === 'attempt-commit-failed'
    ? undefined
    : because(
        `git.page.commitHeld.${wait}`,
        undefined,
        wait === 'document-commit-failed'
          ? DOCUMENTS
          : wait === 'held-suspension'
            ? sessionOf(reads)
            : undefined,
      );
}

const pullFirst = ({ remote, origin }: BranchModel): Hold =>
  because('git.page.pullFirst', {
    remote: remote ?? '',
    commits: message('git.page.newCommits', { count: origin.total }),
  });

/** Both sides have commits, and nothing on the page of a branch by its name joins them. */
const isApart = ({ ref, remoteBranch }: BranchModel) =>
  isNamed(ref) && remoteBranch?.state === 'diverged';

function pushHold(model: BranchModel, { remote }: ActionReads): Hold | undefined {
  if (!remote) {
    return undefined;
  }

  if (!remote.remote) {
    return because('git.page.needsRemote.push');
  }

  if (!remote.can.push) {
    return because('git.page.noRight.push');
  }

  // Whatever else holds it, it would not start after that either.
  if (isApart(model)) {
    return 'said';
  }

  const holds = remote.blockers.map((blocker) => pageHold(blocker));
  const [blocker] = remote.blockers;

  return (
    holds.find((hold) => hold !== undefined) ??
    (blocker
      ? blocker.kind === 'branch-protected'
        ? because('git.page.protected', { branch: blocker.branch ?? model.branch ?? '' })
        : blocker.kind === 'push-target-differs'
          ? because('git.page.otherPushTarget', { remote: remote.remote.name })
          : blocker.kind === 'integration-target-missing'
            ? because('git.page.noTarget')
            : because('git.page.sentences', { first: blocker.summary, second: blocker.remedy })
      : model.origin.total === 0
        ? undefined
        : pullFirst(model))
  );
}

function pullHold(
  model: BranchModel,
  { remote }: ActionReads,
  upstream: Upstream,
): Hold | undefined {
  if (!remote?.remote) {
    return undefined;
  }

  if (isApart(model)) {
    return because('git.page.divergedInGit', { remote: model.remote ?? '' });
  }

  if (!(model.isIntegration ? remote.can.pullIntegration : remote.can.pull)) {
    return because('git.page.noRight.pull');
  }

  const hold = remote.blockers.map((blocker) => pageHold(blocker)).find((one) => one !== undefined);

  return (
    hold ??
    // Only a merge of both sides has reasons of its own: another commit of the branch.
    (remote.branch?.state !== 'diverged'
      ? undefined
      : upstream.preview
        ? updateBlockerHold(upstream.preview, model)
        : upstream.isFailed
          ? because('git.page.upstreamUnread', { remote: model.remote ?? '' }, { kind: 'compare' })
          : 'waits')
  );
}

/** `preview`: of this merge, whichever its source is. */
function updateBlockerHold(preview: BranchPreview, model: BranchModel): Hold | undefined {
  const { blockers } = preview;
  const hold = blockers.map((blocker) => pageHold(blocker)).find((one) => one !== undefined);
  const [blocker] = blockers;
  if (hold || !blocker) {
    return hold;
  }

  if (blocker.kind === 'uncommitted-changes') {
    const count =
      blocker.repository?.kind === 'uncommitted-changes'
        ? (blocker.repository.attempts ?? []).reduce(
            (sum, attempt) => sum + attempt.count,
            blocker.repository.count,
          )
        : (blocker.paths?.length ?? model.files.length);

    return because('git.page.commitFirst', { files: message('git.page.files', { count }) });
  }

  const text = blockerText(blocker, preview);

  return text
    ? {
        reason:
          text.length === 1
            ? text[0]!
            : message('git.page.sentences', { first: text[0]!, second: text[1]! }),
        wayOut: blocker.kind === 'document-commits-failed' ? DOCUMENTS : undefined,
      }
    : because('git.page.sentences', { first: blocker.summary, second: blocker.remedy });
}

function updateHold(model: BranchModel, { status }: ActionReads): Hold | undefined {
  return status?.canUpdate === false
    ? because('git.page.noRight.update')
    : model.preview && updateBlockerHold(model.preview, model);
}

function createHold(model: BranchModel, reads: ActionReads): Hold | undefined {
  const { requests, remote } = reads;
  if (requests?.status === 'unavailable') {
    const key = CREATE_UNAVAILABLE[requests.reason];

    return key ? because(key, { remote: model.remote ?? '' }) : undefined;
  }

  if (!requests?.can.push) {
    return because('git.page.noRight.create');
  }

  switch (requests.create) {
    case 'agent-working':
      return page('agent');
    case 'pull-first':
      return isApart(model) ? 'said' : pullFirst(model);
    case 'update-first':
      return because(
        isNamed(model.ref) && !shownActions(model, reads).includes('update')
          ? 'git.page.updateFirstInGit'
          : 'git.page.updateFirst',
      );
    default:
      // The Runtime offers a new one also where the push that it needs is not possible.
      return isNamed(model.ref) && isPushNeeded(model) && remote?.remote
        ? remote.blockers.map((blocker) => pageHold(blocker)).find((hold) => hold !== undefined)
        : undefined;
  }
}

/** A new pull request would send the branch first. */
const isPushNeeded = ({ remoteBranch }: BranchModel) =>
  remoteBranch?.state === 'to-push' || remoteBranch?.state === 'unpublished';

/**
 * What keeps SpecFlow from a branch by its name for good: whose it is, its name, or the settings of the
 * project. Nothing it holds would ever start, so none of that is offered; the host merges the branch as
 * any other. The integration branch only has a pull, which nothing of this stops.
 */
function offLimitsOf(
  { ref, isIntegration }: BranchModel,
  { remote }: ActionReads,
): Message | undefined {
  if (!isNamed(ref) || isIntegration || !remote?.remote) {
    return undefined;
  }

  for (const { kind } of remote.blockers) {
    switch (kind) {
      case 'branch-protected':
        return message('git.page.cause.protected');
      case 'specification-branch':
      case 'specifications-unknown':
      case 'branch-name-refused':
        return message(`git.page.cause.${kind}`);
      default:
    }
  }

  return undefined;
}

/** Nobody but the project's owner can change that: no action is allowed but, at most, a merge at the host. */
function isReadOnly({ git, remote, status, requests }: ActionReads): boolean {
  return (
    git?.canCommit !== true &&
    status?.canUpdate === false &&
    (!remote?.remote || (!remote.can.push && !remote.can.pull)) &&
    (requests?.status !== 'available' || !requests.can.push)
  );
}

function causeText(kind: PageCauseKind, held: readonly ActionId[], { git }: ActionReads): Message {
  // "Commit and push", or one of them in its own words.
  const will =
    held.length === 1
      ? message(`git.page.will.${held[0]!}`)
      : message('git.page.will.several', {
          actions: held.map((id, index) =>
            message(index === 0 ? `git.page.first.${id}` : `git.page.name.${id}`),
          ),
        });
  const isNamed = held.length > 0;
  switch (kind) {
    case 'access':
      return message('git.page.cause.access');
    case 'unmanaged':
      return message('git.branchUpdate.blocker.worktree-unmanaged');
    case 'operation':
      return isNamed
        ? message('git.page.cause.operation', {
            operation: message(gitOperationKey(operationOf(git))),
            will,
          })
        : message('git.page.cause.operation-alone', {
            operation: message(gitOperationKey(git?.operation)),
          });
    case 'folder-missing':
      return message('git.page.cause.folder-missing', { will });
    default:
      return isNamed
        ? message(`git.page.cause.${kind}`, { will })
        : message(`git.page.cause.${kind}-alone`);
  }
}

const operationOf = (git: ActionReads['git']) =>
  (git?.waits ? gitOperationHolding({ ...git, waits: git.waits }, 'commit') : undefined) ??
  git?.operation;

/** Something works in the checkout although no action of the page waits for it. */
function quietCause(model: BranchModel, reads: ActionReads): PageCauseKind | undefined {
  const { ref, git, remote, status } = reads;
  if (isNamed(ref)) {
    const blockers = [
      ...(status?.kind === 'preview' ? status.preview.blockers : []),
      ...(remote?.remote ? remote.blockers : []),
    ];
    const works = blockers.map((blocker) => pageHold(blocker)).filter(isOnPage);

    return git?.operation
      ? 'operation'
      : (works
          .map((hold) => causeOf(ref, hold.page))
          // The deleted folder is said with the name of the branch.
          .find((kind) => kind !== 'folder-missing' && kind !== 'unmanaged') ??
          // Said where something waits that would change files there.
          (isUnmanaged(reads) && (isPullShown(model, reads) || isUpdateShown(model))
            ? 'unmanaged'
            : undefined));
  }

  return git?.operation?.startedBy === 'git'
    ? 'operation'
    : git?.operation
      ? 'specflow'
      : git?.waits?.commit === 'agent-outcome-unknown'
        ? 'agent-unknown'
        : isAgentWorking(git)
          ? 'agent'
          : undefined;
}

/** An update alone, for a page with no other action of the branch: every reason stands at its button. */
export function updateState(model: BranchModel, reads: ActionReads): ActionState {
  const hold = updateHold(model, reads);
  const kind = !hold
    ? quietCause(model, reads)
    : !isOnPage(hold)
      ? undefined
      : hold.page === 'operation' && reads.git?.operation?.startedBy === 'specflow'
        ? 'specflow'
        : causeOf(model.ref, hold.page);

  return kind
    ? { kind: 'held', reason: causeText(kind, ['update'], reads) }
    : typeof hold === 'object' && 'reason' in hold
      ? { kind: 'held', reason: hold.reason, wayOut: hold.wayOut }
      : { kind: 'ready' };
}

/**
 * An update that runs, or is open, has a section of its own on the page. It says who works on it and
 * how it ends, so what waits for it is told at each action and not once more above the page.
 */
const SAID_BY_UPDATE: ReadonlySet<PageCauseKind | undefined> = new Set(['specflow', 'agent']);

const CLOSING_CAUSES = {
  'going-on': 'closing',
  waits: 'closing-waits',
  failed: 'closing-failed',
} as const satisfies Record<ClosingTone, PageCause['kind']>;

/** With what a closing waits for, in the words and the colour that Now and CI/CD have for it. */
export const withClosing = (
  { cause, ...actions }: PageActions,
  { line, tone }: Pick<NextAction, 'line' | 'tone'>,
): PageActions => ({
  ...actions,
  cause:
    cause?.kind === 'closing' && line && tone
      ? { ...cause, kind: CLOSING_CAUSES[tone], text: line.text }
      : cause,
});

/**
 * Which actions can start, and why the others wait. The Engine and the Runtime decide (`waits`,
 * blockers, `can`, `create`); the page only says it: a cause that holds more than one place once,
 * with the names of what it holds, and any other at its action.
 */
export function pageActions(
  model: BranchModel,
  reads: ActionReads,
  { running, waiting, isOld }: PageProgress = {},
  /** What holds a merge with the branch of the same name on the remote. */
  upstream: Upstream = { preview: undefined, isFailed: false },
): PageActions {
  // It holds the checkout as an operation does, but nothing goes on from here after it.
  if (reads.close === 'going-on') {
    return {
      cause: {
        kind: 'closing',
        text: message('git.page.cause.closing'),
        wayOut: { kind: 'overview' },
      },
      states: {},
      mayMerge: false,
    };
  }

  const shown = shownActions(model, reads);
  const mayMerge =
    reads.close === undefined && reads.requests?.status === 'available' && reads.requests.can.merge;
  const offLimits = offLimitsOf(model, reads);
  if (offLimits) {
    return {
      cause: shown.length > 0 ? { kind: 'off-limits', text: offLimits } : undefined,
      states: {},
      mayMerge,
    };
  }

  // The integration branch is pulled with a right of its own.
  if (isReadOnly(reads) && !model.isIntegration) {
    const isOwn = !isNamed(model.ref);
    const open = openPullOf(model);

    return {
      cause:
        isOwn || shown.length > 0
          ? {
              kind: 'access',
              text: message(
                !mayMerge || !open
                  ? 'git.page.cause.access'
                  : isIntegrated(model, open)
                    ? 'git.page.cause.access-merge-close'
                    : 'git.page.cause.access-merge',
              ),
            }
          : undefined,
      states: isOwn ? Object.fromEntries(shown.map((id) => [id, { kind: 'held' }])) : {},
      mayMerge,
    };
  }

  const holds: Record<ActionId, () => Hold | undefined> = {
    commit: () => commitHold(reads),
    push: () => pushHold(model, reads),
    pull: () => pullHold(model, reads, upstream),
    update: () => updateHold(model, reads),
    create: () => createHold(model, reads),
  };
  // Each read has its own moment: one of before can still name a merge in Git that was SpecFlow's.
  const isOwn = reads.git?.operation?.startedBy === 'specflow';
  const ofUpdate =
    running === 'update' ? 'updating' : reads.status?.kind === 'operation' ? 'merge' : undefined;
  const isSaid = (cause: PageCauseKind | undefined) =>
    ofUpdate !== undefined && SAID_BY_UPDATE.has(cause);
  const holdOf = (id: ActionId): Hold | undefined => {
    const hold = running === 'update' && id !== 'update' ? page('specflow') : holds[id]();
    if (!isOnPage(hold)) {
      return hold;
    }

    const cause = hold.page === 'operation' && isOwn ? 'specflow' : causeOf(model.ref, hold.page);

    return ofUpdate && isSaid(cause)
      ? because(`git.page.after.${ofUpdate}`, { will: message(`git.page.will.${id}`) })
      : page(cause);
  };

  const held = new Map(shown.map((id) => [id, holdOf(id)]));
  const onPage = shown.filter((id) => isOnPage(held.get(id)));
  const kinds = new Set(
    onPage.map((id) => {
      const hold = held.get(id);

      return isOnPage(hold) ? hold.page : undefined;
    }),
  );
  const quiet = quietCause(model, reads);
  const kind = PAGE_CAUSES.find((one) => kinds.has(one)) ?? (isSaid(quiet) ? undefined : quiet);
  const states: Partial<Record<ActionId, ActionState>> = {};
  for (const id of shown) {
    const hold = held.get(id);
    if (running === id) {
      states[id] = { kind: 'running', label: message(`git.page.running.${id}`) };
    } else if (typeof hold === 'object' && 'reason' in hold) {
      states[id] = { kind: 'held', reason: hold.reason, wayOut: hold.wayOut };
    } else if (hold) {
      states[id] = { kind: 'held' };
    } else if (running === 'push' || running === 'pull') {
      states[id] = {
        kind: 'held',
        reason: message(`git.page.after.${running}`, { will: message(`git.page.will.${id}`) }),
      };
    } else if (isOld) {
      states[id] = {
        kind: 'held',
        reason: message('git.page.after.refresh', { will: message(`git.page.will.${id}`) }),
      };
    } else {
      // A read that takes a moment: the button waits, and nothing appears to say so.
      states[id] = waiting?.has(id) ? { kind: 'held' } : { kind: 'ready' };
    }
  }

  const wayOut = kind === 'agent' || kind === 'agent-unknown' ? sessionOf(reads) : undefined;

  return {
    cause: kind && {
      kind,
      text: causeText(kind, onPage, reads),
      ...(wayOut ? { wayOut } : {}),
    },
    updateInGit: updateInGit(model, reads),
    states,
    mayMerge,
  };
}
