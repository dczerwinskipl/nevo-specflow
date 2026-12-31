import type { QueryClient } from '@tanstack/react-query';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type {
  BranchRemoteState,
  BranchUpdateStatusView,
  RepositoryBranchUpdate,
  RepositoryBranchWorktree,
  SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';
import { refKey, type BranchRef, type NamedBranch } from './branchRef';
import { branchUpdateKeys, changeRequestKeys, checkoutGitKey } from './keys';
import { awaitedRead } from './ownOperation';
import { readBranchAgain, readUncommittedAgain } from './readAgain';

export const operationOf = (state: CheckoutGitState | undefined): string | undefined =>
  state?.git === 'on' && state.operation
    ? `${state.operation.kind}:${state.operation.startedBy}`
    : undefined;

/** What the branch, Push and a new pull request follow from. Its files are not: they change often. */
const basisOf = (state: CheckoutGitState): string =>
  state.git === 'on' ? JSON.stringify([state.head, state.holder, operationOf(state)]) : 'off';

/** What the page shows, without what is old after an operation of this page: that is being read. */
const shownBy =
  (client: QueryClient, ref: BranchRef) =>
  <T>(key: readonly unknown[]): T | undefined =>
    awaitedRead(client, ref, key) ? undefined : client.getQueryData<T>(key);

/** The commits that the page shows the branch at, where its folder is at another one. */
function otherHeads(client: QueryClient, ref: BranchRef, head: string | undefined) {
  const shown = shownBy(client, ref);
  const status = shown<BranchUpdateStatusView | RepositoryBranchUpdate>(
    branchUpdateKeys.status(ref),
  );
  const remote = shown<BranchRemoteState>(branchUpdateKeys.remote(ref));

  return [
    status?.kind === 'preview' ? status.preview.head : undefined,
    remote?.remote ? remote.branch?.head : undefined,
  ].filter((one) => one !== undefined && head !== undefined && one !== head);
}

/** What the page shows that contradicts the checkout; `undefined` when nothing does. */
function contradictionOf(
  client: QueryClient,
  specId: string,
  state: CheckoutGitState,
): string | undefined {
  if (state.git === 'off') {
    return undefined;
  }

  const current = shownBy(client, specId);
  const status = current<BranchUpdateStatusView>(branchUpdateKeys.status(specId));
  const remote = current<BranchRemoteState>(branchUpdateKeys.remote(specId));
  const list = current<SpecChangeRequests>(changeRequestKeys.list(specId));
  const preview = status?.kind === 'preview' ? status.preview : undefined;
  const against = remote?.remote ? remote : undefined;
  const { head, holder, operation } = state;

  // During a rebase HEAD is not the branch's commit.
  const heads = operation?.kind === 'rebase' ? [] : otherHeads(client, specId, head);
  const ended = [...(preview?.blockers ?? []), ...(against?.blockers ?? [])]
    .map(({ kind }) => kind)
    .filter(
      (kind) =>
        (kind === 'agent-turn' && holder !== 'agent') ||
        (kind === 'operation-in-progress' && holder !== 'operation') ||
        (kind === 'git-operation-in-progress' && operation === undefined),
    );
  if (status?.kind === 'operation' && holder === undefined && operation === undefined) {
    ended.push('operation-in-progress');
  }

  if (list?.status === 'available' && list.create === 'agent-working' && holder !== 'agent') {
    ended.push('agent-turn');
  }

  return heads.length + ended.length > 0
    ? JSON.stringify([basisOf(state), heads, ended])
    : undefined;
}

/** The branches that this page updates now. */
const updating = new WeakMap<QueryClient, Set<string>>();

/** This page's own update of the branch waits for its answer ({@link whileUpdatingBranch}). */
export const isUpdatingBranch = (client: QueryClient, ref: BranchRef): boolean =>
  updating.get(client)?.has(refKey(ref)) === true;

/**
 * Runs this page's own update. Until it answers, its dialog shows the preview that was confirmed, so
 * the rule below leaves the branch alone; the command itself reads it at its end.
 */
export async function whileUpdatingBranch<T>(
  client: QueryClient,
  ref: BranchRef,
  update: () => Promise<T>,
): Promise<T> {
  const running = updating.get(client) ?? new Set<string>();
  const key = refKey(ref);
  updating.set(client, running.add(key));
  try {
    return await update();
  } finally {
    running.delete(key);
  }
}

/** The contradiction that was last answered by a read, by branch: it is not read for twice. */
const answered = new WeakMap<QueryClient, Map<string, string>>();

/** Reads the branch again after a change, and once for each contradiction that is left. */
function readWhenDifferent(
  client: QueryClient,
  ref: BranchRef,
  changed: boolean,
  contradiction: string | undefined,
): void {
  const seen = answered.get(client) ?? new Map<string, string>();
  answered.set(client, seen);
  const key = refKey(ref);
  const isOwn = awaitedRead(client, ref, checkoutGitKey(ref)) !== undefined;
  if ((changed && !isOwn) || (contradiction !== undefined && contradiction !== seen.get(key))) {
    void readBranchAgain(client, ref);
  }

  // After a change, a contradiction that is left is worth one more read.
  if (changed || contradiction === undefined) {
    seen.delete(key);
  } else {
    seen.set(key, contradiction);
  }
}

/**
 * The one rule for what happened in the checkout without this page: in a terminal, in another window
 * or before a reload. No event says so. Each read of the checkout is compared with the one `before`
 * and, as those reads are not one snapshot, with what the page shows of the branch. When it differs,
 * the branch is read again. The first read after an operation of this page shows what that operation
 * did, and the operation reads the branch itself (`readAfterOperation`): it is not read for twice.
 */
export function followCheckout(
  client: QueryClient,
  specId: string,
  before: CheckoutGitState | undefined,
  state: CheckoutGitState,
): void {
  // An unfinished operation also decides what the workflow offers. Another branch may be the one of
  // the main folder, after the end of a Close: the workspace says whether there is still a checkout.
  const isOtherBranch =
    before?.git === 'on' && state.git === 'on' && before.branch !== state.branch;
  if (isOtherBranch || (before && operationOf(before) !== operationOf(state))) {
    void client.invalidateQueries({ queryKey: ['workflow'] });
    void client.invalidateQueries({ queryKey: ['specifications', specId] });
  }

  if (before?.git === 'on' && state.git === 'on' && before.revision !== state.revision) {
    void readUncommittedAgain(client, specId);
  }

  if (isUpdatingBranch(client, specId)) {
    return;
  }

  const changed = before !== undefined && basisOf(before) !== basisOf(state);
  readWhenDifferent(client, specId, changed, contradictionOf(client, specId, state));
}

/** Without the number of files: they change often, and nothing of the branch follows from them. */
const placeOf = (checkout: RepositoryBranchWorktree): string =>
  JSON.stringify([
    checkout.state,
    checkout.state === 'none' ? undefined : checkout.worktree,
    checkout.state === 'present' ? checkout.head : undefined,
  ]);

/** {@link followCheckout} of a branch by its name. No number says whether its files changed. */
export function followNamedCheckout(
  client: QueryClient,
  ref: NamedBranch,
  before: RepositoryBranchWorktree | undefined,
  checkout: RepositoryBranchWorktree,
): void {
  if (before) {
    void readUncommittedAgain(client, ref);
  }

  const heads = checkout.state === 'present' ? otherHeads(client, ref, checkout.head) : [];
  readWhenDifferent(
    client,
    ref,
    before !== undefined && placeOf(before) !== placeOf(checkout),
    heads.length > 0 ? JSON.stringify([placeOf(checkout), heads]) : undefined,
  );
}
