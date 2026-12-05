import { homedir } from 'node:os';
import { lstat, readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import type { SpecFlowEngine } from '../application';
import { runGit } from '../project/git-checkout';
import { PROJECT_HOME_MARKER_RELATIVE_PATH } from '../project/home/home';
import { readPhysicalEntry, type PhysicalEntry } from '../project/home/lock-proof';
import { runVerifiedMutation, seedVerification } from '../project/request-verification-memo';
import { WORKSPACE_IDENTITY_RELATIVE_PATH } from '../project/workspace/identity';
import {
  readWorkspaceRegistry,
  verifyWorkspaceRoot,
  workspaceVerificationKey,
  type WorkspaceRegistry,
} from '../project/workspace/registry/registry';
import type { WorkspaceRegistration } from '../project/workspace/registry/types';
import { READ_GIT_CONCURRENCY, mapBounded } from '../concurrency';
import { isValidSpecificationId } from './model';

/**
 * Git verification of the linked checkouts an admission scans, proved OUTSIDE the project control
 * lock, with the physical evidence every one of its answers depends on. Under the lock the evidence
 * is read again with filesystem calls and a single `git config` listing, so the lock is held for a
 * time independent of how many checkouts are bound; any difference refuses the pin (stale) and the
 * caller proves again.
 *
 * What a linked checkout's Git verification depends on, and is pinned here:
 * - membership: the checkout root, its `.git` file, its worktree admin directory (`gitdir`,
 *   `commondir`, `config.worktree`, `HEAD`, which `includeIf` conditions read), the repository's
 *   `config` and `info/exclude`, and that the checkout carries no Project Home marker;
 * - identity marker: the `.nevo/local/state` directories, the marker bytes and every `.gitignore`
 *   on its path;
 * - Git configuration: every file the effective configuration of the checkout was read from, every
 *   `include.path` / `includeIf.*.path` target (also when absent) and the global excludes file. A
 *   configuration file created later (system or global) is caught by the Project Home's listing,
 *   which is taken again under the lock and must be identical.
 */
export interface PinnedCheckouts {
  readonly registryRevision: number;
  readonly configListing: string;
  readonly shared: readonly Evidence[];
  /** By `workspaceVerificationKey`: the canonical root and the evidence of its proof. */
  readonly checkouts: ReadonlyMap<
    string,
    { readonly root: string; readonly evidence: readonly Evidence[] }
  >;
}

/**
 * A file compared by identity and metadata only, not its bytes: the worktree's Git index, which
 * `git check-ignore` reads (a tracked path is never ignored) and Git rewrites as a new file on
 * every change.
 */
interface StatEntry {
  readonly path: string;
  readonly metadataOnly: true;
  readonly kind: 'missing' | 'file';
  readonly device?: number;
  readonly inode?: number;
  readonly size?: number;
  readonly modifiedMs?: number;
}

type Evidence = PhysicalEntry | StatEntry;

/** The pinned evidence no longer holds: prove again (outside the lock) before admitting. */
export class PinnedCheckoutsStaleError extends Error {
  constructor(reason: string) {
    super(`Checkout evidence changed after its Git verification: ${reason}.`);
    this.name = 'PinnedCheckoutsStaleError';
  }
}

/**
 * Prove every bound linked checkout with Git (outside any lock) and pin its evidence. A checkout
 * that cannot be proved is left unpinned: the admission verifies it with Git and refuses as before.
 * `undefined` when no linked checkout is bound: there is nothing to move out of the lock.
 */
export function pinBoundCheckouts(
  engine: SpecFlowEngine,
  /** Test seam: runs after a checkout's evidence paths are chosen, before they are first read. */
  hooks: { readonly afterEvidencePaths?: () => Promise<void> } = {},
): Promise<PinnedCheckouts | undefined> {
  return runVerifiedMutation(async () => {
    // Whether anything is bound is a file read; the Git proof of this checkout is the admission's.
    if (boundLinked(await readWorkspaceRegistry(engine.context)).length === 0) {
      return undefined;
    }

    const registry = await engine.readRegistry();

    const homeRoot = engine.context.project.homeRoot;
    const configListing = await configListingOf(homeRoot);
    const shared = await sharedEvidence(engine, homeRoot, configListing);
    const checkouts = new Map<
      string,
      { readonly root: string; readonly evidence: readonly Evidence[] }
    >();
    // Checkouts are independent: proved concurrently, like discovery inspects them.
    const known = new Set(shared.map((entry) => entry.path));
    // The checkout this Engine was opened in was verified by `readRegistry` above, before any
    // evidence was read: it is not pinned, and the admission proves it with Git.
    const linked = boundLinked(registry).filter(
      (registration) => registration.workspaceId !== engine.workspace.workspaceId,
    );
    const uniform = isWorktreeIndependent(configListing);
    const proofs = await mapBounded(linked, READ_GIT_CONCURRENCY, (registration) =>
      pinCheckout(engine, registration, known, uniform, hooks).catch(() => undefined),
    );
    linked.forEach((registration, index) => {
      const pinned = proofs[index];
      if (pinned) {
        checkouts.set(workspaceVerificationKey(registration.root, registration), pinned);
      }
    });

    // The listing and the shared evidence held for the whole verification.
    if (
      (await configListingOf(homeRoot)) !== configListing ||
      !isDeepStrictEqual(await sharedEvidence(engine, homeRoot, configListing), shared)
    ) {
      throw new PinnedCheckoutsStaleError('Git configuration changed during verification');
    }

    if ((await readWorkspaceRegistry(engine.context)).revision !== registry.revision) {
      throw new PinnedCheckoutsStaleError('the workspace registry changed during verification');
    }

    return { registryRevision: registry.revision, configListing, shared, checkouts };
  });
}

/**
 * Under the lock, inside the admission's verified scope: confirm the pinned evidence and record each
 * pinned checkout as verified, so the admission's lookup proves only the Project Home and the
 * checkouts it could not pin. One Git process (the configuration listing) whatever the count.
 */
export async function admitPinnedCheckouts(
  engine: SpecFlowEngine,
  pinned: PinnedCheckouts,
): Promise<void> {
  try {
    await confirmPinned(engine, pinned);
  } catch (error) {
    // Evidence that cannot even be read again is evidence that changed.
    throw error instanceof PinnedCheckoutsStaleError
      ? error
      : new PinnedCheckoutsStaleError('its evidence could not be read again');
  }
}

async function confirmPinned(engine: SpecFlowEngine, pinned: PinnedCheckouts): Promise<void> {
  const registry = await readWorkspaceRegistry(engine.context);
  if (registry.revision !== pinned.registryRevision) {
    throw new PinnedCheckoutsStaleError('the workspace registry changed');
  }

  const homeRoot = engine.context.project.homeRoot;
  if ((await configListingOf(homeRoot)) !== pinned.configListing) {
    throw new PinnedCheckoutsStaleError('the Git configuration changed');
  }

  if (!isDeepStrictEqual(await reread(pinned.shared), pinned.shared)) {
    throw new PinnedCheckoutsStaleError('repository configuration or ignore files changed');
  }

  const linked = boundLinked(registry).flatMap((registration) => {
    const key = workspaceVerificationKey(registration.root, registration);
    const proof = pinned.checkouts.get(key);

    return proof ? [{ registration, key, proof }] : [];
  });
  // Filesystem reads only: every checkout's evidence is read concurrently.
  const current = await Promise.all(linked.map(({ proof }) => reread(proof.evidence)));
  linked.forEach(({ registration, proof }, index) => {
    if (!isDeepStrictEqual(current[index], proof.evidence)) {
      throw new PinnedCheckoutsStaleError(`the checkout ${registration.workspaceId} changed`);
    }
  });
  // Only once every checkout is confirmed: a refused admission records nothing as verified.
  for (const { key, proof } of linked) {
    seedVerification(key, proof.root);
  }
}

/** The linked checkouts discovery scans: those a valid binding names (see `discoverWithAdmission`). */
function boundLinked(registry: WorkspaceRegistry): WorkspaceRegistration[] {
  const ids: string[] = [];
  for (const binding of registry.specBindings) {
    if (!isValidSpecificationId(binding.specId)) {
      break;
    }

    if (binding.workspaceId !== registry.primaryWorkspaceId && !ids.includes(binding.workspaceId)) {
      ids.push(binding.workspaceId);
    }
  }

  return ids.flatMap((id) => {
    const workspace = registry.workspaces.find((item) => item.workspaceId === id);

    return workspace?.kind === 'linked' ? [workspace] : [];
  });
}

async function pinCheckout(
  engine: SpecFlowEngine,
  registration: WorkspaceRegistration,
  /** Paths the shared evidence pins already (the repository and global configuration). */
  shared: ReadonlySet<string>,
  /** The Project Home's configuration is provably every checkout's (`isWorktreeIndependent`). */
  uniform: boolean,
  hooks: { readonly afterEvidencePaths?: () => Promise<void> },
): Promise<{ readonly root: string; readonly evidence: readonly Evidence[] }> {
  const chosen = await checkoutEvidencePaths(registration.root, uniform);
  const paths = chosen.paths.filter((path) => !shared.has(path));
  await hooks.afterEvidencePaths?.();
  const admin = await adminDirectoryOf(registration.root);
  const before = await reread([
    ...paths.map((path) => ({ path, kind: 'missing' as const })),
    ...(admin
      ? [{ path: join(admin, 'index'), metadataOnly: true as const, kind: 'missing' as const }]
      : []),
  ]);
  const root = await verifyWorkspaceRoot(engine.context, registration.root, registration);
  const after = await reread(before);
  // The paths were chosen from the checkout's configuration: it must be the one Git verified with.
  if (
    !isDeepStrictEqual(after, before) ||
    (chosen.listing !== undefined && (await configListingOf(registration.root)) !== chosen.listing)
  ) {
    throw new PinnedCheckoutsStaleError(`the checkout ${registration.workspaceId} changed`);
  }

  return { root, evidence: after };
}

/** The physical inputs of one linked checkout's membership and identity-marker verification. */
async function checkoutEvidencePaths(
  root: string,
  uniform: boolean,
): Promise<{ readonly paths: string[]; readonly listing?: string }> {
  const paths = [root, join(root, '.git'), join(root, PROJECT_HOME_MARKER_RELATIVE_PATH)];
  const marker = join(root, WORKSPACE_IDENTITY_RELATIVE_PATH);
  for (const relative of ['', '.nevo', '.nevo/local', '.nevo/local/state']) {
    paths.push(join(root, relative), join(root, relative, '.gitignore'));
  }

  paths.push(marker);
  const admin = await adminDirectoryOf(root);
  if (admin) {
    paths.push(
      admin,
      join(admin, 'gitdir'),
      join(admin, 'commondir'),
      join(admin, 'config.worktree'),
      join(admin, 'HEAD'),
    );
  }

  // The checkout may read other configuration than the Project Home: list its own.
  const listing = uniform ? undefined : await configListingOf(root);
  if (listing !== undefined) {
    paths.push(...configFilesOf(listing, root));
  }

  return { paths: [...new Set(paths)].sort(), ...(listing !== undefined ? { listing } : {}) };
}

async function sharedEvidence(
  engine: SpecFlowEngine,
  homeRoot: string,
  configListing: string,
): Promise<readonly Evidence[]> {
  const common = engine.context.project.gitCommonDir;
  const paths = [
    common,
    join(common, 'config'),
    join(common, 'info', 'exclude'),
    ...configFilesOf(configListing, homeRoot),
  ];

  return reread([...new Set(paths)].sort().map((path) => ({ path, kind: 'missing' as const })));
}

/** A linked checkout's `.git` file names its worktree admin directory (`gitdir: <path>`). */
async function adminDirectoryOf(root: string): Promise<string | undefined> {
  try {
    const pointer = /^gitdir:\s*(.+?)\s*$/mu.exec(await readFile(join(root, '.git'), 'utf8'))?.[1];

    return pointer === undefined ? undefined : resolve(root, pointer);
  } catch {
    return undefined;
  }
}

function reread(entries: readonly Evidence[]): Promise<Evidence[]> {
  return Promise.all(
    entries.map((entry) =>
      'metadataOnly' in entry ? readStatEntry(entry.path) : readPhysicalEntry(entry.path),
    ),
  );
}

async function readStatEntry(path: string): Promise<StatEntry> {
  try {
    const stat = await lstat(path);
    if (!stat.isFile()) {
      throw new PinnedCheckoutsStaleError(`${path} is not a regular file`);
    }

    return {
      path,
      metadataOnly: true,
      kind: 'file',
      device: stat.dev,
      inode: stat.ino,
      size: stat.size,
      modifiedMs: stat.mtimeMs,
    };
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return { path, metadataOnly: true, kind: 'missing' };
    }

    throw error;
  }
}

/** `git config --list --show-origin -z` in `root`: the effective configuration and its sources. */
async function configListingOf(root: string): Promise<string> {
  const result = await runGit(root, ['config', '--list', '--show-origin', '-z']);
  if (result.code !== 0) {
    throw new PinnedCheckoutsStaleError('the Git configuration could not be listed');
  }

  return result.stdout;
}

/**
 * Whether the Project Home's effective configuration is provably every linked checkout's, so a
 * checkout's own listing would add nothing: no conditional include (`includeIf.*`, also from an
 * included file, since the listing shows included keys), no per-worktree configuration
 * (`extensions.worktreeConfig`) or `core.worktree`, and a global excludes file that does not depend
 * on the checkout directory (absent, absolute or home-relative). Anything else: each checkout's
 * configuration is listed and pinned on its own. No configuration is interpreted beyond these keys.
 */
function isWorktreeIndependent(listing: string): boolean {
  const fields = listing.split('\0');
  for (let index = 1; index < fields.length; index += 2) {
    const entry = fields[index]!;
    const newline = entry.indexOf('\n');
    const key = (newline < 0 ? entry : entry.slice(0, newline)).toLowerCase();
    const value = newline < 0 ? '' : entry.slice(newline + 1);
    if (
      key.startsWith('includeif.') ||
      key === 'extensions.worktreeconfig' ||
      key === 'core.worktree' ||
      (key === 'core.excludesfile' && !value.startsWith('~/') && !isAbsolute(value))
    ) {
      return false;
    }
  }

  return true;
}

/**
 * The files a configuration listing depends on: every origin file, every include target (relative
 * to the file that names it; an absent target is pinned as absent) and the global excludes file.
 */
function configFilesOf(listing: string, root: string): string[] {
  const files: string[] = [];
  let excludes: string | undefined;
  const fields = listing.split('\0');
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const origin = fields[index]!;
    const entry = fields[index + 1]!;
    const file = origin.startsWith('file:')
      ? resolve(root, origin.slice('file:'.length))
      : undefined;
    if (file) {
      files.push(file);
    }

    const newline = entry.indexOf('\n');
    const key = (newline < 0 ? entry : entry.slice(0, newline)).toLowerCase();
    const value = newline < 0 ? '' : entry.slice(newline + 1);
    if (key === 'include.path' || (key.startsWith('includeif.') && key.endsWith('.path'))) {
      files.push(pathOf(value, file ? dirname(file) : root));
    } else if (key === 'core.excludesfile') {
      excludes = pathOf(value, root);
    }
  }

  // Git's default global excludes file: $XDG_CONFIG_HOME/git/ignore, an empty variable counting as unset.
  const xdg = process.env.XDG_CONFIG_HOME;
  const configHome = xdg !== undefined && xdg !== '' ? xdg : join(gitHome(), '.config');
  files.push(excludes ?? join(configHome, 'git', 'ignore'));

  return files;
}

function pathOf(value: string, base: string): string {
  if ((value.startsWith('~') && !value.startsWith('~/')) || value.startsWith('%(')) {
    // `~user/`, a backslash after `~` or `%(prefix)/` is not resolved here: the admission proves
    // with Git instead of pinning a file Git may not read.
    throw new PinnedCheckoutsStaleError(`the configuration path ${value} is not pinned`);
  }

  const expanded = value.startsWith('~/') ? join(gitHome(), value.slice(2)) : value;

  return isAbsolute(expanded) ? resolve(expanded) : resolve(base, expanded);
}

/** The home directory as Git resolves it: `HOME`, on Windows then `HOMEDRIVE` + `HOMEPATH`. */
function gitHome(): string {
  const { HOME, HOMEDRIVE, HOMEPATH } = process.env;
  if (HOME) {
    return HOME;
  }

  return process.platform === 'win32' && HOMEDRIVE && HOMEPATH ? HOMEDRIVE + HOMEPATH : homedir();
}
