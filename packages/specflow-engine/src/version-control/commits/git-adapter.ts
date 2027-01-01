import { isAbsolute, join } from 'node:path';

import type { SpecFlowEngine } from '../../application';
import { GitCapabilityError } from '../../git/errors';
import { executeGitMutation } from '../../git/mutation';
import type { GitProcessInput } from '../../git/process-shared';
import {
  executeGit,
  PATH_LIST_MAX_OUTPUT_BYTES,
  type GitCommandResult,
  type GitReadOptions,
} from '../../git/process';
import { disabledIntegrationHooksDirectory } from '../../specs/lifecycle/git/scratch-directories';
import { readProjectGitPolicy } from '../worktrees/config';
import { engineCommitRefusal } from './branch-patterns';
import {
  classifyDocumentPath,
  idsOfTrailerValue,
  isNonBlobState,
  splitEffectivePaths,
  type DocumentPathExpectation,
  type DocumentPathFacts,
  type DocumentPathInspection,
} from './document-change';
import { blocked, failed, inspectionFailed } from './commit-errors';
import { exists, indexUnlocked } from './checkout-locks';
import { gitMessageOf } from './git-message';
import { COMMIT_SUBJECT_MAX, commitBodyForGit, commitSubjectForGit } from './commit-message';
import { commitExactly, moveBranch, tidyMessage } from './exact-commit';
import { chunkPaths, PathFactsError, readPathFacts, type GitReader } from './path-facts';
import {
  COMMIT_DEADLINE_MS,
  type CommitAdmissionRequest,
  type CommitObjectRequest,
  type ConcludeMergeRequest,
  type MergeCommitRequest,
  type CommitPort,
  type EffectivePaths,
  type EngineCommitResult,
  type EngineCommitRequest,
  type FoundCommit,
  type PathsState,
} from './port';

const ENGINE_NAME = 'Nevo SpecFlow Engine';
/** The committer e-mail of every Engine commit: only its commits' trailers are SpecFlow records. */
export const ENGINE_EMAIL = 'engine@nevo.invalid';
const OPERATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const OBJECT_ID = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/iu;
const BRANCH_REF = /^refs\/heads\/./u;
const TRAILER_KEY = /^Nevo-[A-Za-z]+(?:-[A-Za-z]+)*$/u;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]+/gu;
/**
 * Git state files whose presence means another Git operation owns the checkout. Not `REBASE_HEAD`: Git
 * leaves it behind a rebase that stopped on a conflict and ended.
 */
export const BUSY_STATE = [
  'MERGE_HEAD',
  'CHERRY_PICK_HEAD',
  'REVERT_HEAD',
  'rebase-merge',
  'rebase-apply',
  'sequencer',
] as const;
/**
 * The Engine commits the pinned working-tree bytes whatever the user's `core.autocrlf` is:
 * conversion and its round-trip check (`core.safecrlf`) are disabled for every command that reads the
 * scaffold working-tree bytes into the index or compares them with the commit. `.gitattributes`
 * still apply, as they do for a hand commit: the blob is what Git's attributes store for the pinned
 * bytes (see ADR 0013).
 */
const EXACT_BYTES = ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false'] as const;
/** A Git step that has less of the attempt's budget left than this does not start (retryable). */
export const MIN_STEP_BUDGET_MS = 1000;
/** Once the user's index or the branch may change, every step keeps at least this long. */
const EFFECT_STEP_MS = 5000;
const READ_TIMEOUT_MS = 10_000;
/** Test seams of the Git commit port. */
export interface CommitPortSeams {
  /** The commit object exists; the checkout is not checked again yet and nothing has changed. */
  readonly afterPreflight?: () => Promise<void>;
  /** The checkout was checked again; nothing has changed. */
  readonly afterRecheck?: () => Promise<void>;
  /** The files were read and stored; nothing else was done. */
  readonly afterContentsRead?: () => Promise<void>;
  /** The user's index holds the committed files; the branch has not moved. */
  readonly afterIndex?: () => Promise<void>;
  /** The branch holds the merge commit; Git still shows the merge in progress. */
  readonly afterMergeCommit?: () => Promise<void>;
  /** The read-only Git runner (`executeGit`); a spawn probe or a failure injector. */
  readonly read?: (
    root: string,
    args: readonly string[],
    options?: GitReadOptions,
  ) => Promise<GitCommandResult>;
  /** The mutating Git runner (`executeGitMutation`). */
  readonly mutate?: typeof executeGitMutation;
}

/** HEAD's commit as one Git process reads it. */
export interface HeadCommit {
  readonly sha: string;
  readonly parents: readonly string[];
  readonly tree: string;
  /** The committer e-mail. */
  readonly committer: string;
  /** Its `Nevo-Operation` trailer values, lower case. */
  readonly operations: readonly string[];
}

/** HEAD's parents, tree, committer e-mail and `Nevo-Operation` values; `undefined` without HEAD. */
export async function readHeadCommit(
  root: string,
  read: GitReader = (at, args) => executeGit(at, args),
): Promise<HeadCommit | undefined> {
  const shown = await read(root, [
    'log',
    '-1',
    '--format=%H%x1f%P%x1f%T%x1f%ce%x1f%(trailers:key=Nevo-Operation,valueonly=true,unfold=true,separator=%x1d)',
    'HEAD',
  ]);
  if (shown.exitCode !== 0) {
    return undefined;
  }

  const [sha, parents, tree, committer, operations] = shown.stdout.trim().split('\x1f');

  return {
    sha: sha ?? '',
    parents: (parents ?? '').split(' ').filter(Boolean),
    tree: tree ?? '',
    committer: committer ?? '',
    operations: (operations ?? '').split('\x1d').map((value) => value.trim().toLowerCase()),
  };
}

/** Internal Engine composition; the mutating commit never leaves the Engine package. */
export function createGitCommitPort(
  engine: SpecFlowEngine,
  testHooks?: CommitPortSeams,
): CommitPort {
  const baseRead = testHooks?.read ?? executeGit;
  const runMutation = testHooks?.mutate ?? executeGitMutation;
  const plainRead: GitReader = (root, args, options) => baseRead(root, args, options);

  /** The read-only operations over one Git reader (a commit attempt reads within its budget). */
  const operations = (run: GitReader) => {
    const head = async (root: string): Promise<string | undefined> => {
      const result = await run(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
      const sha = result.stdout.trim();

      return result.exitCode === 0 && OBJECT_ID.test(sha) ? sha : undefined;
    };

    /** HEAD is attached to exactly the expected branch and the committed policy allows committing there. */
    const assertAttachedToExpected = async (request: CommitAdmissionRequest): Promise<void> => {
      const attached = await run(request.root, ['symbolic-ref', '--quiet', 'HEAD']);
      if (attached.exitCode !== 0) {
        throw blocked('detached');
      }

      if (attached.stdout.trim() !== 'refs/heads/' + request.expectedBranch) {
        throw blocked('branch-changed');
      }

      // Always the committed Project Home policy, read fresh: a branch protected after reservation
      // blocks, and a linked checkout cannot loosen its own protection.
      const { policy } = await readProjectGitPolicy(engine.context);
      const refusal = engineCommitRefusal(policy.commits, request.expectedBranch);
      if (refusal) {
        throw new GitCapabilityError(
          'BRANCH_PROTECTED',
          'The Engine does not commit on this branch.',
          refusal,
        );
      }
    };

    const assertNotBusy = async (gitPaths: ReadonlyMap<string, string>): Promise<void> => {
      for (const name of BUSY_STATE) {
        if (await exists(gitPaths.get(name)!)) {
          throw blocked('git-busy');
        }
      }
    };

    /** Refuses a checkout that cannot take the commit; returns what it checked. */
    const preflight = async (
      request: CommitAdmissionRequest,
    ): Promise<{
      readonly parentHead: string;
      readonly gitPaths: ReadonlyMap<string, string>;
    }> => {
      validateRequest(request);
      const { root } = request;
      await assertAttachedToExpected(request);

      const gitPaths = await resolveGitPaths(root, [...BUSY_STATE, 'index.lock'], run);
      await assertNotBusy(gitPaths);

      const unmerged = await run(root, ['ls-files', '--unmerged', '-z']);
      if (unmerged.exitCode !== 0) {
        throw blocked('index-unreadable');
      }

      if (unmerged.stdout.length > 0) {
        throw blocked('unmerged-paths');
      }

      const headCommit = await head(root);
      if (!headCommit) {
        throw blocked('no-commits');
      }

      // One process per chunk of paths; it lists the ignored ones (exit 0) or nothing (exit 1).
      for (const chunk of chunkPaths(request.paths)) {
        const ignored = await run(root, ['check-ignore', '--no-index', '--', ...chunk]);
        if (ignored.exitCode === 0 && ignored.stdout.trim().length > 0) {
          throw blocked('path-ignored');
        }

        if (ignored.exitCode !== 0 && ignored.exitCode !== 1) {
          throw blocked('ignore-check-failed');
        }
      }

      if (!(await indexUnlocked(gitPaths.get('index.lock')!))) {
        throw blocked('index-locked');
      }

      return { parentHead: headCommit, gitPaths };
    };

    const findByOperation = async (
      root: string,
      operationId: string,
      sinceHead: string,
    ): Promise<FoundCommit> => {
      if (!OPERATION_ID.test(operationId) || !OBJECT_ID.test(sinceHead)) {
        throw new GitCapabilityError('COMMIT_BLOCKED', 'Invalid commit search request.', 'invalid');
      }

      const ancestor = await run(root, ['merge-base', '--is-ancestor', sinceHead, 'HEAD']);
      if (ancestor.exitCode === 1) {
        return { status: 'history-changed' };
      }

      if (ancestor.exitCode !== 0) {
        throw inspectionFailed('merge-base');
      }

      // The operation is read from the REAL trailer block (`%(trailers)` parses only the last
      // paragraph, like `git interpret-trailers`) and only on a commit the Engine itself committed
      // (Engine committer identity). A title or body line that looks like a trailer, or a user commit
      // that quotes one, can therefore never claim an operation.
      const log = await run(root, [
        'log',
        '--format=%x1e%H%x1f%ce%x1f%(trailers:key=Nevo-Operation,valueonly=true,unfold=true,separator=%x1d)%x1f%(trailers:key=Nevo-Coalesced,valueonly=true,unfold=true,separator=%x1d)',
        sinceHead + '..HEAD',
      ]);
      if (log.exitCode !== 0) {
        throw inspectionFailed('log');
      }

      const shas = log.stdout
        .split('\x1e')
        .map((record) => record.split('\x1f'))
        .filter(
          ([, committer, trailers, coalesced]) =>
            committer?.trim() === ENGINE_EMAIL &&
            ((trailers ?? '')
              .split('\x1d')
              .some((value) => value.trim().toLowerCase() === operationId.toLowerCase()) ||
              // A document batch names the operations it consolidated in `Nevo-Coalesced`.
              (coalesced ?? '')
                .split('\x1d')
                .flatMap(idsOfTrailerValue)
                .some((value) => value.toLowerCase() === operationId.toLowerCase())),
        )
        .map(([sha]) => sha!.trim());
      if (shas.length === 0) {
        return { status: 'absent' };
      }

      if (shas.length > 1) {
        throw new GitCapabilityError(
          'GIT_OPERATION_UNCERTAIN',
          'More than one commit claims this operation.',
          'duplicate-operation-commit',
        );
      }

      const sha = shas[0]!;

      return { status: 'found', sha, paths: await changedPaths(root, sha) };
    };

    const changedPaths = async (root: string, sha: string): Promise<string[]> => {
      const changed = await run(
        root,
        ['diff-tree', '--no-commit-id', '--name-only', '--no-renames', '-r', '-z', '--root', sha],
        { maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES },
      );
      if (changed.exitCode !== 0) {
        throw inspectionFailed('diff-tree');
      }

      return changed.stdout.split('\0').filter(Boolean).sort();
    };

    const landedCommit = async (
      root: string,
      branch: string,
      sha: string,
    ): Promise<readonly string[] | undefined> => {
      if (!OBJECT_ID.test(sha)) {
        throw inspectionFailed('object-id');
      }

      const ref = 'refs/heads/' + branch;
      // A branch that is gone holds nothing, and neither does an object Git has collected.
      for (const name of [ref, sha]) {
        const known = await run(root, ['rev-parse', '--verify', '--quiet', name + '^{commit}']);
        if (known.exitCode === 1) {
          return undefined;
        }

        if (known.exitCode !== 0) {
          throw inspectionFailed('rev-parse');
        }
      }

      return (await isAncestor(root, sha, ref)) ? changedPaths(root, sha) : undefined;
    };

    const currentBranch = async (root: string): Promise<string> => {
      const attached = await run(root, ['symbolic-ref', '--quiet', 'HEAD']);
      const ref = attached.stdout.trim();
      if (attached.exitCode !== 0 || !ref.startsWith('refs/heads/')) {
        throw blocked('detached');
      }

      return ref.slice('refs/heads/'.length);
    };

    const inspectPaths = async (root: string, paths: readonly string[]): Promise<PathsState> => {
      const literals = paths.map((path) => ':(literal)' + path);
      const tree = await run(root, [
        'ls-tree',
        '-r',
        '--name-only',
        '-z',
        'HEAD',
        '--',
        ...literals,
      ]);
      if (tree.exitCode !== 0) {
        throw inspectionFailed('ls-tree');
      }

      const tracked = tree.stdout.split('\0').filter(Boolean);
      if (tracked.length === 0) {
        return { state: 'uncommitted' };
      }

      if (!sameSet(tracked, paths)) {
        return { state: 'mixed' };
      }

      const status = await run(root, [
        ...EXACT_BYTES,
        'status',
        '--porcelain=v1',
        '-z',
        '--untracked-files=all',
        '--',
        ...literals,
      ]);
      if (status.exitCode !== 0) {
        throw inspectionFailed('status');
      }

      if (status.stdout.length > 0) {
        return { state: 'mixed' };
      }

      // A clean status may reuse index stat data recorded under another clean-filter policy
      // (for example core.autocrlf=true). Prove the blobs under our exact-byte policy as well.
      const facts = await pathFacts(root, paths);
      if (
        facts.some(
          (fact) => fact.head === null || isNonBlobState(fact.head) || fact.working !== fact.head,
        )
      ) {
        return { state: 'mixed' };
      }

      const last = await run(root, ['log', '-1', '--format=%H', 'HEAD', '--', ...literals]);
      const sha = last.stdout.trim();
      if (last.exitCode !== 0 || !OBJECT_ID.test(sha)) {
        throw inspectionFailed('log');
      }

      return { state: 'committed', sha };
    };

    const isAncestor = async (
      root: string,
      ancestor: string,
      descendant: string,
    ): Promise<boolean> => {
      if (
        !OBJECT_ID.test(ancestor) ||
        !(OBJECT_ID.test(descendant) || BRANCH_REF.test(descendant))
      ) {
        throw inspectionFailed('object-id');
      }

      const result = await run(root, ['merge-base', '--is-ancestor', ancestor, descendant]);
      if (result.exitCode === 0) {
        return true;
      }

      if (result.exitCode === 1) {
        return false;
      }

      throw inspectionFailed('merge-base');
    };

    const factsDeps = { run, exactBytes: EXACT_BYTES };
    const pathFacts = async (
      root: string,
      paths: readonly string[],
      at = 'HEAD',
    ): Promise<DocumentPathFacts[]> => {
      if (at !== 'HEAD' && !OBJECT_ID.test(at)) {
        throw inspectionFailed('object-id');
      }

      try {
        return await readPathFacts(factsDeps, root, paths, at);
      } catch (error) {
        if (error instanceof PathFactsError) {
          throw inspectionFailed(error.reason, gitMessageOf(error.stderr ?? '', root, paths));
        }

        throw error;
      }
    };

    const effectivePaths = async (
      root: string,
      paths: readonly string[],
    ): Promise<EffectivePaths> => {
      const facts = await pathFacts(root, paths);

      return { ...splitEffectivePaths(facts), facts };
    };

    const inspectDocumentPaths = async (
      root: string,
      expectations: readonly DocumentPathExpectation[],
      at = 'HEAD',
    ): Promise<DocumentPathInspection[]> => {
      const facts = await pathFacts(
        root,
        expectations.map((expectation) => expectation.path),
        at,
      );

      return facts.map((fact, index) => ({
        ...fact,
        state: classifyDocumentPath(fact, expectations[index]!),
      }));
    };

    return {
      run,
      head,
      assertAttachedToExpected,
      assertNotBusy,
      preflight,
      findByOperation,
      landedCommit,
      currentBranch,
      inspectPaths,
      isAncestor,
      pathFacts,
      effectivePaths,
      inspectDocumentPaths,
    };
  };

  const ops = operations(plainRead);

  const commitSerialized = async (request: EngineCommitRequest): Promise<EngineCommitResult> => {
    const { root } = request;
    const contents = new Map(
      request.paths.map((path) => [path, request.contents.get(path)] as const),
    );
    if (!allChecked(contents)) {
      throw new GitCapabilityError('COMMIT_BLOCKED', 'Invalid Engine commit request.', 'invalid');
    }

    // One budget for the call: every Git step gets what is left of it, and a step with less than
    // `MIN_STEP_BUDGET_MS` left does not start (the retryable `deadline-exceeded`). Once the index or
    // the branch may change the steps keep a floor, so the call can always tell what it did.
    const deadline = Date.now() + (request.deadlineMs ?? COMMIT_DEADLINE_MS);
    let changing = false;
    const left = (): number => {
      const remaining = deadline - Date.now();
      if (!changing && remaining < MIN_STEP_BUDGET_MS) {
        throw blocked('deadline-exceeded');
      }

      return changing ? Math.max(remaining, EFFECT_STEP_MS) : remaining;
    };

    const budgeted: GitReader = async (cwd, args, options) =>
      baseRead(cwd, args, { ...options, timeoutMs: Math.min(left(), READ_TIMEOUT_MS) });
    const reads = operations(budgeted);
    const { parentHead, gitPaths } = await reads.preflight(request);
    const [hooks, author] = await Promise.all([
      disabledIntegrationHooksDirectory(engine),
      userAuthor(root, reads.run),
    ]);
    const sha = await commitExactly(
      {
        root,
        ref: 'refs/heads/' + request.expectedBranch,
        parent: parentHead,
        contents,
        droppedPaths: request.droppedPaths ?? [],
        conversion: EXACT_BYTES,
        message: tidyMessage(messageParagraphs(request)),
        identity: commitIdentity(author),
      },
      {
        read: budgeted,
        write: async (args, input) =>
          runMutation(root, ['-c', 'core.hooksPath=' + hooks, ...args], {
            ...input,
            timeoutMs: left(),
          }),
        recheck: async () => {
          await testHooks?.afterPreflight?.();
          const [head] = await Promise.all([
            reads.head(root),
            reads.assertAttachedToExpected(request),
            reads.assertNotBusy(gitPaths),
          ]);
          if (head !== parentHead) {
            throw blocked('head-changed');
          }

          left();
          changing = true;
          await testHooks?.afterRecheck?.();
        },
        ...(request.onPrepared ? { onPrepared: request.onPrepared } : {}),
        ...(testHooks?.afterContentsRead ? { afterContentsRead: testHooks.afterContentsRead } : {}),
        ...(testHooks?.afterIndex ? { afterIndex: testHooks.afterIndex } : {}),
      },
    );

    return { sha, parentHead };
  };

  const endMerge = async (root: string, mergeHead: string): Promise<void> => {
    const merging = async (): Promise<boolean> => {
      const result = await plainRead(root, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD']);

      return result.exitCode === 0 && result.stdout.trim() === mergeHead;
    };

    if (!(await merging())) {
      return;
    }

    // As `git commit` does: a resolution is recorded for those who turned `rerere` on.
    await runMutation(root, ['rerere']).catch(() => undefined);
    await runMutation(root, ['merge', '--quit']).catch(() => undefined);
    if (await merging()) {
      throw new GitCapabilityError(
        'GIT_OPERATION_UNCERTAIN',
        'Git still shows the merge that was committed.',
        'merge-not-ended',
      );
    }
  };

  const concludeMergeSerialized = async (
    request: ConcludeMergeRequest,
  ): Promise<EngineCommitResult> => {
    const { root } = request;
    assertMergeRequest(request);
    const asCommit = {
      root,
      expectedBranch: request.expectedBranch,
      paths: [],
      operationId: request.operationId,
      kind: request.kind,
      subject: request.subject,
    } satisfies CommitAdmissionRequest;
    const check = async (): Promise<void> => {
      await ops.assertAttachedToExpected(asCommit);
      if ((await ops.head(root)) !== request.parentHead) {
        throw blocked('head-changed');
      }

      const merging = await plainRead(root, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD']);
      if (merging.exitCode !== 0 || merging.stdout.trim() !== request.mergeHead) {
        throw blocked('merge-head-changed');
      }

      const unmerged = await plainRead(root, ['ls-files', '--unmerged', '-z']);
      if (unmerged.exitCode !== 0) {
        throw blocked('index-unreadable');
      }

      if (unmerged.stdout.length > 0) {
        throw blocked('unmerged-paths');
      }

      const gitPaths = await resolveGitPaths(root, ['index.lock'], plainRead);
      if (!(await indexUnlocked(gitPaths.get('index.lock')!))) {
        throw blocked('index-locked');
      }

      const tree = await plainRead(root, ['write-tree']);
      if (tree.exitCode !== 0 || tree.stdout.trim() !== request.tree) {
        throw blocked('index-changed');
      }
    };

    await check();
    const [hooks, sha] = await Promise.all([
      disabledIntegrationHooksDirectory(engine),
      writeMergeCommit(request),
    ]);
    await testHooks?.afterPreflight?.();
    await check();
    await testHooks?.afterRecheck?.();
    // The commit is the reviewed tree whatever the index holds by now; the index stays the user's.
    await moveBranch(
      {
        root,
        ref: 'refs/heads/' + request.expectedBranch,
        from: request.parentHead,
        to: sha,
        reflog: 'commit (merge): ' + commitSubjectForGit(request.subject, 200),
        paths: [],
      },
      {
        read: plainRead,
        write: (args, input) =>
          runMutation(root, ['-c', 'core.hooksPath=' + hooks, ...args], input),
      },
    );
    await testHooks?.afterMergeCommit?.();
    await endMerge(root, request.mergeHead);

    return { sha, parentHead: request.parentHead };
  };

  const writeMergeCommit = async (request: MergeCommitRequest): Promise<string> => {
    assertMergeRequest(request);
    const { root, tree, parentHead, mergeHead } = request;

    return commitTree(root, tree, [parentHead, mergeHead], {
      stdin: mergeMessage(request),
      env: commitIdentity(await userAuthor(root, plainRead)),
    });
  };

  const commitTree = async (
    root: string,
    tree: string,
    parents: readonly string[],
    input: GitProcessInput,
  ): Promise<string> => {
    const written = await runMutation(
      root,
      ['commit-tree', tree, ...parents.flatMap((id) => ['-p', id]), '-F', '-'],
      input,
    );
    const sha = written.stdout.trim();
    if (written.exitCode !== 0 || !OBJECT_ID.test(sha)) {
      throw failed('commit-tree-exit-' + String(written.exitCode));
    }

    return sha;
  };

  const writeCommitObject = async (request: CommitObjectRequest): Promise<string> => {
    if (
      !OPERATION_ID.test(request.operationId) ||
      !OBJECT_ID.test(request.tree) ||
      request.parents.length === 0 ||
      !request.parents.every((id) => OBJECT_ID.test(id)) ||
      Object.keys(request.trailers ?? {}).some((key) => !TRAILER_KEY.test(key))
    ) {
      throw new GitCapabilityError('COMMIT_BLOCKED', 'Invalid Engine commit request.', 'invalid');
    }

    const author = await userAuthor(request.root, plainRead);
    const trailers = [
      'Nevo-Operation: ' + request.operationId,
      'Nevo-Kind: ' + request.kind,
      ...Object.entries(request.trailers ?? {}).map(
        ([key, value]) => key + ': ' + value.replace(CONTROL, ' ').trim().slice(0, 200),
      ),
    ].join('\n');
    const message = commitSubjectForGit(request.subject, 200) + '\n\n' + trailers + '\n';

    return commitTree(request.root, request.tree, request.parents, {
      stdin: message,
      env: commitIdentity(author),
    });
  };

  return {
    preflight: async (request) => {
      await ops.preflight(request);
    },
    findByOperation: ops.findByOperation,
    landedCommit: ops.landedCommit,
    head: ops.head,
    currentBranch: ops.currentBranch,
    inspectPaths: ops.inspectPaths,
    isAncestor: ops.isAncestor,
    effectivePaths: ops.effectivePaths,
    pathFacts: ops.pathFacts,
    inspectDocumentPaths: ops.inspectDocumentPaths,
    // Commits in one checkout run one at a time inside this process (they all move the same HEAD);
    // another process is covered by the lost-race retries below.
    commit: (request) => serializePerCheckout(request.root, () => commitSerialized(request)),
    concludeMerge: (request) =>
      serializePerCheckout(request.root, () => concludeMergeSerialized(request)),
    endMerge,
    writeCommitObject,
    writeMergeCommit,
  };
}

function assertMergeRequest({
  operationId,
  parentHead,
  mergeHead,
  tree,
  trailerLines,
}: MergeCommitRequest): void {
  if (
    !OPERATION_ID.test(operationId) ||
    ![parentHead, mergeHead, tree].every((id) => OBJECT_ID.test(id)) ||
    trailerLines.some((line) => !TRAILER_KEY.test(line.split(':')[0] ?? ''))
  ) {
    throw new GitCapabilityError('COMMIT_BLOCKED', 'Invalid Engine commit request.', 'invalid');
  }
}

function validateRequest(request: CommitAdmissionRequest): void {
  if (
    !OPERATION_ID.test(request.operationId) ||
    request.paths.length === 0 ||
    request.paths.some(
      (path) =>
        path.length === 0 ||
        isAbsolute(path) ||
        path.includes('\0') ||
        path.includes('\\') ||
        path.split('/').some((part) => part === '' || part === '.' || part === '..'),
    ) ||
    Object.keys(request.trailers ?? {}).some((key) => !TRAILER_KEY.test(key))
  ) {
    throw new GitCapabilityError('COMMIT_BLOCKED', 'Invalid Engine commit request.', 'invalid');
  }
}

/** The paragraphs of the message; the last one is the trailer block. */
function messageParagraphs(request: EngineCommitRequest): string[] {
  const line = (value: string, max: number): string =>
    value.replace(CONTROL, ' ').trim().slice(0, max);
  const trailers = [
    'Nevo-Operation: ' + request.operationId,
    'Nevo-Kind: ' + request.kind,
    ...Object.entries(request.trailers ?? {}).map(([key, value]) => key + ': ' + line(value, 200)),
  ].join('\n');
  // A user-controlled line that looks like a trailer is neutralised (defence in depth: only the
  // real trailer block is ever parsed).
  const text = (value: string, max: number): string => {
    const clean = line(value, max);

    return /^Nevo-[A-Za-z]+\s*:/iu.test(clean) ? '> ' + clean : clean;
  };

  if (request.kind === 'manual-commit') {
    // The person's text: a subject and a multi-line body, cleaned and neutralised line by line.
    const subject = commitSubjectForGit(request.subject, COMMIT_SUBJECT_MAX);
    const multiline = request.body ? commitBodyForGit(request.body) : '';

    return [subject, ...(multiline ? [multiline] : []), trailers];
  }

  if (request.kind === 'document-change') {
    // The Engine's own list of the changes (document names are user input): cleaned the same way.
    const multiline = request.body ? commitBodyForGit(request.body) : '';

    return [text(request.subject, 200), ...(multiline ? [multiline] : []), trailers];
  }

  const body = request.body ? text(request.body, 100) : '';

  return [text(request.subject, 200), ...(body ? [body] : []), trailers];
}

/**
 * The message of a merge commit the Engine concludes: the subject, the Engine's multi-line body
 * (cleaned and neutralised) and the trailer block, its lines in the given order.
 */
function mergeMessage(request: MergeCommitRequest): string {
  const value = (text: string): string => text.replace(CONTROL, ' ').trim().slice(0, 200);
  const trailers = [
    'Nevo-Operation: ' + request.operationId,
    'Nevo-Kind: ' + request.kind,
    ...request.trailerLines.map((line) => {
      const colon = line.indexOf(':');

      return line.slice(0, colon) + ': ' + value(line.slice(colon + 1));
    }),
  ].join('\n');
  const body = request.body ? commitBodyForGit(request.body) : '';

  return (
    [commitSubjectForGit(request.subject, 200), ...(body ? [body] : []), trailers].join('\n\n') +
    '\n'
  );
}

/** Author and committer of a commit: the user (the Engine without one) and the Engine. */
export function commitIdentity(author?: string): GitProcessInput['env'] {
  const match = author ? /^(.*) <(.*)>$/u.exec(author) : null;

  return {
    GIT_AUTHOR_NAME: match?.[1] ?? ENGINE_NAME,
    GIT_AUTHOR_EMAIL: match?.[2] ?? ENGINE_EMAIL,
    GIT_COMMITTER_NAME: ENGINE_NAME,
    GIT_COMMITTER_EMAIL: ENGINE_EMAIL,
  };
}

/** The user's configured identity as `Name <email>`, or undefined (the Engine authors then). */
async function userAuthor(root: string, run: GitReader): Promise<string | undefined> {
  // One process for both keys; `-z` separates entries, and the last value of a key wins (`--get`).
  const result = await run(root, ['config', '-z', '--get-regexp', '^user\\.(name|email)$']);
  const values = new Map<string, string>();
  for (const entry of result.exitCode === 0 ? result.stdout.split('\0') : []) {
    const [key = '', ...value] = entry.split('\n');
    values.set(key, value.join('\n').replace(CONTROL, ' ').replace(/[<>]/gu, '').trim());
  }

  const name = values.get('user.name');
  const email = values.get('user.email');

  return name && email ? name + ' <' + email + '>' : undefined;
}

/** Absolute locations of Git state files (correct for linked worktrees) in ONE Git process. */
async function resolveGitPaths(
  root: string,
  names: readonly string[],
  run: GitReader,
): Promise<ReadonlyMap<string, string>> {
  const result = await run(root, ['rev-parse', ...names.flatMap((name) => ['--git-path', name])]);
  const lines = result.stdout.split('\n').filter(Boolean);
  if (result.exitCode !== 0 || lines.length !== names.length) {
    throw blocked('git-path-unreadable');
  }

  return new Map(
    names.map((name, index) => [
      name,
      isAbsolute(lines[index]!) ? lines[index]! : join(root, lines[index]!),
    ]),
  );
}

const checkoutQueues = new Map<string, Promise<unknown>>();

/** Runs `task` after every earlier task for the same checkout settled (failures do not block the queue). */
function serializePerCheckout<T>(root: string, task: () => Promise<T>): Promise<T> {
  const previous = checkoutQueues.get(root) ?? Promise.resolve();
  const run = previous.then(task, task);
  const tail = run.catch(() => undefined);
  checkoutQueues.set(root, tail);
  void tail.then(() => {
    if (checkoutQueues.get(root) === tail) {
      checkoutQueues.delete(root);
    }
  });

  return run;
}

const allChecked = (
  contents: ReadonlyMap<string, string | null | undefined>,
): contents is ReadonlyMap<string, string | null> =>
  [...contents.values()].every((sha256) => sha256 !== undefined);

function sameSet(actual: readonly string[], expected: readonly string[]): boolean {
  const left = [...actual].sort();
  const right = [...expected].sort();

  return left.length === right.length && left.every((value, index) => value === right[index]);
}
