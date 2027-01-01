import { lstat, realpath, readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

import {
  areGitIgnored,
  LOCAL_CONFIG_RELATIVE_PATH,
  LOCAL_IGNORE_ENTRY,
  PROJECT_CONFIG_RELATIVE_PATH,
  resolveGitCheckoutIdentity,
  runGit,
} from '../git-checkout';
import { READ_GIT_CONCURRENCY, mapBounded } from '../../concurrency';
import { verifyGitInstance } from '../git-instance';
import { HOME_VERIFICATION_KEY, memoizeVerification } from '../request-verification-memo';
import { ProjectHomeError } from './error';

/**
 * Workstation-owned home designation. This is deliberately not committed:
 * it identifies one local clone/coordination scope, not a portable project ID.
 * Creation and migration are reserved for the initialization/coordination gate.
 */
export const PROJECT_HOME_MARKER_RELATIVE_PATH = '.nevo/local/state/project-home.json';
export const PROJECT_STATE_RELATIVE_PATH = '.nevo/local/state';

export { ProjectHomeError, type ProjectHomeErrorCode } from './error';

export interface ResolveProjectHomeOptions {
  readonly cwd: string;
  /** Verified, absolute override. Must identify a Git worktree of the caller's common repository. */
  readonly projectRoot?: string;
  /**
   * Inside a workflow mutation (`runVerifiedMutation`) the Git answers of one resolution are
   * remembered for the rest of the operation. `refresh` asks Git again and replaces them: the
   * control-lock admission, which must prove the Project Home afresh on every attempt.
   */
  readonly refresh?: boolean;
}

export interface ResolvedProjectHome {
  readonly project: {
    /** Local-only identity, never use as a portable HTTP authorization scope. */
    readonly projectId: string;
    readonly homeRoot: string;
    readonly gitCommonDir: string;
    readonly gitInstanceId: string;
    readonly stateRoot: string;
    readonly projectConfigPath: string;
    readonly localConfigPath: string;
  };
  readonly workspace: {
    /** Verified current checkout. Stable workspaceId/registration are owned by E1.T04. */
    readonly root: string;
    readonly gitCommonDir: string;
  };
}

interface GitCheckout {
  readonly root: string;
  readonly commonDir: string;
}

interface HomeMarker {
  readonly version: 1;
  readonly projectId: string;
  readonly homeRoot: string;
  readonly gitCommonDir: string;
  readonly gitInstanceId: string;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/**
 * Resolve one existing designated Project Home without writing any state.
 * Git common-dir proves local repository membership; it does not select a home.
 * Exactly one valid local marker must select that home. An explicit
 * override can identify the sole home, but cannot bypass competing designations:
 * divergent state authorities must never admit independent workspace writers.
 */
export async function resolveProjectHome(
  options: ResolveProjectHomeOptions,
): Promise<ResolvedProjectHome> {
  const remember = { refresh: options.refresh === true };
  const caller = await memoizeVerification(
    HOME_VERIFICATION_KEY + 'checkout:' + options.cwd,
    () => inspectCheckout(options.cwd),
    remember,
  );
  const roots = await memoizeVerification(
    HOME_VERIFICATION_KEY + 'worktrees:' + caller.commonDir,
    () => worktreeRoots(caller),
    remember,
  );
  if (!roots.includes(caller.root)) {
    throw new ProjectHomeError(
      'PROJECT_HOME_INVALID',
      'The current checkout is not registered in its Git worktree metadata.',
    );
  }

  // First validate a supplied locator, but NEVER let it bypass discovery of
  // competing authorities. Repair tooling may inspect markers separately;
  // this API returns a context potentially used for mutations.
  let requested: string | undefined;
  if (options.projectRoot !== undefined) {
    if (!isAbsolute(options.projectRoot)) {
      throw new ProjectHomeError('PROJECT_HOME_INVALID', 'Project Home override must be absolute.');
    }

    try {
      requested = await realpath(options.projectRoot);
    } catch (error) {
      if (!isMissing(error)) {
        throw error;
      }

      throw new ProjectHomeError(
        'PROJECT_HOME_NOT_FOUND',
        'The requested Project Home is unavailable.',
      );
    }

    if (!roots.includes(requested)) {
      throw new ProjectHomeError(
        'PROJECT_HOME_MISMATCH',
        'Project Home override is not a worktree of the invoking Git repository.',
      );
    }
  }

  // Worktree roots are independent read-only probes; only roots carrying a
  // marker spawn Git. Errors surface in worktree order, as in a sequential scan.
  const designated = (
    await mapBounded(roots, READ_GIT_CONCURRENCY, (root) =>
      memoizeVerification(
        HOME_VERIFICATION_KEY + 'designated:' + JSON.stringify([root, caller.commonDir]),
        () => readDesignatedHome(root, caller, remember),
        remember,
      ),
    )
  ).filter(
    (selected): selected is { checkout: GitCheckout; marker: HomeMarker } => selected !== undefined,
  );
  if (designated.length > 1) {
    throw new ProjectHomeError(
      'PROJECT_HOME_AMBIGUOUS',
      'Multiple Project Home designations exist. Resolve the conflict before using this project; an override cannot grant write authority.',
    );
  }

  const selected = designated[0];
  if (!selected) {
    throw new ProjectHomeError(
      'PROJECT_HOME_NOT_FOUND',
      'No designated Project Home exists for this local Git repository. Run "nevo-specflow init" in the primary checkout to initialize Nevo SpecFlow, or "nevo-specflow project bootstrap" when its configuration is already initialized.',
    );
  }

  if (requested !== undefined && requested !== selected.checkout.root) {
    throw new ProjectHomeError(
      'PROJECT_HOME_MISMATCH',
      'Project Home override does not identify the sole designated home.',
    );
  }

  const { checkout: home, marker } = selected;

  return {
    project: {
      projectId: marker.projectId,
      homeRoot: home.root,
      gitCommonDir: home.commonDir,
      gitInstanceId: marker.gitInstanceId,
      stateRoot: join(home.root, PROJECT_STATE_RELATIVE_PATH),
      projectConfigPath: join(home.root, PROJECT_CONFIG_RELATIVE_PATH),
      localConfigPath: join(home.root, LOCAL_CONFIG_RELATIVE_PATH),
    },
    workspace: {
      root: caller.root,
      gitCommonDir: caller.commonDir,
    },
  };
}

async function inspectCheckout(cwd: string): Promise<GitCheckout> {
  const { root, commonDir } = await resolveGitCheckoutIdentity(cwd);
  if (commonDir === undefined) {
    throw new ProjectHomeError('PROJECT_HOME_INVALID', 'Unable to inspect Git common directory.');
  }

  return { root, commonDir };
}

async function worktreeRoots(caller: GitCheckout): Promise<string[]> {
  const result = await runGit(caller.root, ['worktree', 'list', '--porcelain', '-z']);
  if (result.code !== 0) {
    throw new ProjectHomeError('PROJECT_HOME_INVALID', 'Unable to enumerate Git worktrees.');
  }

  const roots = new Set<string>();
  for (const record of result.stdout.split('\0')) {
    if (!record.startsWith('worktree ')) {
      continue;
    }

    const raw = record.slice('worktree '.length);
    try {
      roots.add(await realpath(raw));
    } catch (error) {
      // Git may retain an unavailable worktree. Never use a stale path as a home
      // or create fallback state; absence is diagnosed by the final selection.
      if (!isMissing(error)) {
        throw error;
      }
    }
  }

  return [...roots];
}

async function readDesignatedHome(
  root: string,
  caller: GitCheckout,
  remember: { readonly refresh: boolean },
): Promise<{ checkout: GitCheckout; marker: HomeMarker } | undefined> {
  const markerPath = join(root, PROJECT_HOME_MARKER_RELATIVE_PATH);
  // Inspect the file and every parent before reading through them. A replaced
  // symlink must not redirect discovery to another workstation's local state.
  try {
    await lstat(markerPath);
  } catch (error) {
    if (isMissing(error)) {
      return undefined;
    }

    throw error;
  }

  await requireDirectory(root, '.nevo');
  await requireDirectory(root, '.nevo/local');
  await requireDirectory(root, PROJECT_STATE_RELATIVE_PATH);
  await requirePlainFile(markerPath);
  await requirePlainFile(join(root, PROJECT_CONFIG_RELATIVE_PATH));
  const source = await readFile(markerPath, 'utf8');

  let parsed: unknown;
  try {
    parsed = JSON.parse(source) as unknown;
  } catch {
    throw new ProjectHomeError('PROJECT_HOME_INVALID', 'Project Home marker is not valid JSON.');
  }

  if (!isHomeMarker(parsed)) {
    throw new ProjectHomeError(
      'PROJECT_HOME_INVALID',
      'Project Home marker has an unsupported schema or invalid local project identity.',
    );
  }

  // The identity probe and ignore audit are independent read-only Git calls.
  // Start both, but evaluate in the original order so errors keep precedence.
  const [checkoutResult, ignoredResult] = await Promise.allSettled([
    // The caller's own checkout was just inspected by this resolution: reuse that answer.
    root === caller.root
      ? caller
      : memoizeVerification(
          HOME_VERIFICATION_KEY + 'checkout:' + root,
          () => inspectCheckout(root),
          remember,
        ),
    areGitIgnored(root, PROJECT_HOME_LOCAL_PATHS),
  ]);
  if (checkoutResult.status === 'rejected') {
    throw checkoutResult.reason;
  }

  const checkout = checkoutResult.value;
  if (
    checkout.root !== root ||
    checkout.commonDir !== caller.commonDir ||
    parsed.gitCommonDir !== caller.commonDir ||
    parsed.homeRoot !== root
  ) {
    throw new ProjectHomeError(
      'PROJECT_HOME_MISMATCH',
      'Project Home designation does not match the current Git repository or physical checkout.',
    );
  }

  // Git common-dir path alone cannot prove its physical incarnation. A fresh
  // git init at the same path must not inherit the old Project Home authority.
  await verifyGitInstance(checkout.commonDir, parsed.projectId, parsed.gitInstanceId);
  // The entire local namespace must be ignored, not merely the identity marker.
  // An isolated marker rule could otherwise expose credentials, registry data,
  // claims or provider transcripts. Checking actual paths also detects Git
  // negation rules that selectively re-expose a sensitive descendant.
  if (ignoredResult.status === 'rejected') {
    throw ignoredResult.reason;
  }

  const ignored = ignoredResult.value;
  assertAllLocalPathsIgnored(ignored);

  return { checkout, marker: parsed };
}

const PROJECT_HOME_LOCAL_PATHS = [
  LOCAL_IGNORE_ENTRY,
  LOCAL_CONFIG_RELATIVE_PATH,
  PROJECT_STATE_RELATIVE_PATH + '/',
  PROJECT_HOME_MARKER_RELATIVE_PATH,
  PROJECT_STATE_RELATIVE_PATH + '/workspaces.json',
  PROJECT_STATE_RELATIVE_PATH + '/engine/operations/probe.json',
  PROJECT_STATE_RELATIVE_PATH + '/engine/claims/probe.json',
  PROJECT_STATE_RELATIVE_PATH + '/runtime/sessions/probe.json',
] as const;

function assertAllLocalPathsIgnored(ignored: readonly boolean[]): void {
  const firstExposed = PROJECT_HOME_LOCAL_PATHS.find((_, index) => !ignored[index]);
  if (firstExposed !== undefined) {
    throw new ProjectHomeError(
      'PROJECT_HOME_INVALID',
      `Workstation-local SpecFlow path is not Git-ignored: ${firstExposed}.`,
    );
  }
}

/**
 * Re-verifies only the mutable Git ignore rules for `homeRoot`'s local namespace (covering
 * global `core.excludesFile`, `info/exclude`, nested `.gitignore`, and index state) without
 * re-running full worktree discovery.
 */
export async function verifyProjectHomeIgnoreRules(homeRoot: string): Promise<void> {
  assertAllLocalPathsIgnored(await areGitIgnored(homeRoot, PROJECT_HOME_LOCAL_PATHS));
}

function isHomeMarker(value: unknown): value is HomeMarker {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }

  const marker = value as Record<string, unknown>;

  return (
    marker.version === 1 &&
    typeof marker.projectId === 'string' &&
    UUID_PATTERN.test(marker.projectId) &&
    typeof marker.homeRoot === 'string' &&
    isAbsolute(marker.homeRoot) &&
    typeof marker.gitCommonDir === 'string' &&
    isAbsolute(marker.gitCommonDir) &&
    typeof marker.gitInstanceId === 'string' &&
    UUID_PATTERN.test(marker.gitInstanceId)
  );
}

async function requireDirectory(root: string, relative: string): Promise<void> {
  const path = join(root, relative);
  let stat;
  try {
    stat = await lstat(path);
  } catch (error) {
    if (!isMissing(error)) {
      throw error;
    }

    throw new ProjectHomeError('PROJECT_HOME_INVALID', 'Project Home state directory is missing.');
  }

  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new ProjectHomeError(
      'PROJECT_HOME_INVALID',
      'Project Home state path is not a physical directory.',
    );
  }
}

async function requirePlainFile(path: string): Promise<void> {
  let stat;
  try {
    stat = await lstat(path);
  } catch (error) {
    if (!isMissing(error)) {
      throw error;
    }

    throw new ProjectHomeError(
      'PROJECT_HOME_INVALID',
      'Project Home marker/config file is missing.',
    );
  }

  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new ProjectHomeError(
      'PROJECT_HOME_INVALID',
      'Project Home marker/config must be regular files.',
    );
  }
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  );
}
