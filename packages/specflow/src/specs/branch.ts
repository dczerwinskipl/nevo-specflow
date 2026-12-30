import { randomUUID } from 'node:crypto';

import {
  BranchRemoteError,
  BranchUpdateError,
  abortBranchUpdate,
  continueBranchUpdate,
  fetchProjectRemote,
  integrationName,
  pullBranch,
  pullIntegrationBranch,
  pushBranch,
  readBranchRemoteState,
  readProjectIntegrationBranch,
  readBranchUpdateStatus,
  readContinueReadiness,
  recoverBranchUpdate,
  reviewedAsItIs,
  updateBranch,
  type BranchRemoteState,
  type BranchUpdateBlocker,
  type BranchUpdateFrom,
  type BranchUpdateOperationView,
  type BranchUpdatePreview,
  type BranchUpdateStatus,
  type ContinueReadiness,
  type FastForward,
  type RepositoryRemoteState,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import { Command, Option } from 'commander';

import { engineAt } from '../engine-at';
import { ReportedFailure } from '../exit-code';

export interface BranchCommandContext {
  readonly cwd: string;
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
}

const collect = (value: string, previous: string[]): string[] => [...previous, value];

/** The lines of a blocker: what, why, what to do. */
export function blockerLines(blocker: BranchUpdateBlocker): string[] {
  return [
    `- ${blocker.summary}`,
    `  Why: ${blocker.reason}`,
    `  Do: ${blocker.remedy}`,
    ...(blocker.paths ?? []).slice(0, 20).map((path) => `  ${path}`),
  ];
}

function previewLines(preview: BranchUpdatePreview): string[] {
  const lines = [
    `Branch: ${preview.branch ?? '(detached)'} (${preview.checkout} checkout)`,
    preview.integration
      ? `${preview.integration.source === 'upstream' ? 'Remote branch' : 'Integration branch'}: ${integrationName(preview.integration)}${preview.integration.commit ? ` at ${preview.integration.commit.slice(0, 12)}` : ' (not found)'}`
      : 'Integration branch: none',
  ];
  if (preview.relation) {
    const { ahead, behind, upToDate, bothSides } = preview.relation;
    lines.push(
      upToDate
        ? 'Up to date.'
        : `Behind by ${String(behind)} commits, ahead by ${String(ahead)}; ${String(bothSides.count)} files changed on both sides.`,
    );
  }

  for (const consequence of preview.consequences) {
    lines.push(
      `${consequence.requiresConfirmation ? 'Confirm (--confirm)' : 'Note'}: ${consequence.summary}`,
    );
    if (consequence.kind === 'project-home') {
      for (const run of consequence.pinnedRuns ?? []) {
        lines.push(
          `  stops: ${run.specId}${run.taskId ? ` task ${run.taskId}` : ''} (${run.workflowId}, ${run.state}${run.step ? ` at ${run.step}` : ''})`,
        );
      }
    }
  }

  if (preview.startPoint?.status === 'available') {
    lines.push(
      `Update from start point: available (start commit ${preview.startPoint.startCommit.slice(0, 12)}, ` +
        `${String(preview.startPoint.skipped.length)} files take the integration version); ` +
        `use --start-point --confirm-integrated ${preview.startPoint.startCommit}`,
      ...(preview.startPoint.inLocalIntegration && preview.integration
        ? [
            `  Your local ${preview.integration.branch} has the start commit, ${integrationName(preview.integration)} does not: it may be work that was never pushed.`,
          ]
        : []),
    );
  } else if (preview.startPoint) {
    lines.push(
      `Update from start point: ${preview.startPoint.status} (${preview.startPoint.reason})`,
    );
  }

  if (preview.blockers.length > 0) {
    lines.push('Blocked:');
    for (const blocker of preview.blockers) {
      lines.push(...blockerLines(blocker));
    }
  }

  lines.push(`Fingerprint: ${preview.fingerprint}`);

  return lines;
}

function readinessLines(readiness: ContinueReadiness): string[] {
  return [
    ...readiness.conflicts.map(
      (entry) =>
        `  ${entry.markers ? 'markers' : entry.unmerged ? 'unmerged' : 'resolved'}  ${entry.kind.padEnd(13)} ${entry.path}` +
        (entry.resolution === 'choice-required'
          ? ' (keep it as Git left it with --accept, or stage the version to keep)'
          : ''),
    ),
    ...readiness.outsideChanges.map(
      (entry) => `  outside ${entry.change}: ${entry.path} (include it with --include)`,
    ),
    ...(readiness.turnRunning ? ['  An agent Turn is running in this checkout.'] : []),
    readiness.ready
      ? `Ready to continue. Review fingerprint: ${readiness.reviewFingerprint}`
      : 'Not ready to continue.',
  ];
}

function operationLines(operation: BranchUpdateOperationView): string[] {
  return [
    `Update ${operation.operationId}: ${operation.stage}${operation.outcome ? ` (${operation.outcome})` : ''}`,
    `Merging ${integrationName(operation.integration)} (${operation.integration.commit.slice(0, 12)}) into ${operation.branch}` +
      (operation.base === 'start-point' ? ' from the start point' : ''),
    ...(operation.sha ? [`Merge commit: ${operation.sha}`] : []),
    ...(operation.reason ? [`Reason: ${operation.reason}`] : []),
    ...(operation.conflicts.length > 0 ? [`Conflicts: ${String(operation.conflicts.length)}`] : []),
  ];
}

function statusLines(status: BranchUpdateStatus): string[] {
  if (status.kind === 'preview') {
    return previewLines(status.preview);
  }

  return [
    ...operationLines(status.operation),
    ...(status.observed
      ? [
          `Git shows: ${status.observed}. Run "nevo-specflow specs branch recover ${status.operation.specId}" to apply it.`,
        ]
      : []),
    ...(status.readiness ? readinessLines(status.readiness) : []),
  ];
}

const indented = (text: string): string[] => text.split('\n').map((line) => `  ${line}`);

/** The remote with its last fetch. */
function remoteLines(state: RepositoryRemoteState): string[] {
  if (state.remote === null) {
    return ['Remote: none'];
  }

  const { remote, fetch } = state;

  return [
    `Remote: ${remote.name}${remote.host ? ` (${remote.host})` : ''}, ` +
      (fetch?.at ? `fetched ${fetch.at}` : 'not fetched yet'),
    ...(fetch?.failure
      ? [`The last fetch failed (${fetch.failure.kind}):`, ...indented(fetch.failure.detail)]
      : []),
  ];
}

type PublishedBranch = NonNullable<Exclude<BranchRemoteState, { readonly remote: null }>['branch']>;

function branchRemoteLines(state: BranchRemoteState): string[] {
  const lines = remoteLines(state);
  if (state.remote === null) {
    return lines;
  }

  const { integration, branch } = state;
  if (integration?.local) {
    const { ahead, behind } = integration.local;
    lines.push(
      `Local ${integration.branch}: ${String(ahead)} ahead of ${integration.ref}, ${String(behind)} behind`,
    );
  }

  if (branch) {
    lines.push(relationLine(branch, state.remote.name));
  }

  if (state.activity === 'pushing') {
    lines.push('A push is running.');
  }

  if (branch?.state !== 'in-sync' && state.blockers.length > 0) {
    lines.push('Push blocked:', ...state.blockers.flatMap(blockerLines));
  }

  return lines;
}

function relationLine(
  { name, state, ahead, outgoing, incoming }: PublishedBranch,
  remote: string,
): string {
  const total = outgoing.code + outgoing.records;
  const toPush = `to push: ${String(outgoing.code)} with code, ${String(outgoing.records)} with records`;
  const lines: Readonly<Record<PublishedBranch['state'], string>> = {
    unpublished: `not on ${remote} yet, ${toPush}`,
    'in-sync': `in sync with ${remote}`,
    'to-push':
      total === 0 ? `${remote} has its commits on another branch, a push moves this one` : toPush,
    'to-pull': `new commits on ${remote}: ${String(incoming.total)}`,
    diverged: `diverged from ${remote}, commits only there: ${String(incoming.total)}, only here: ${String(ahead)}`,
  };

  return `${name}: ${lines[state]}`;
}

function notMoved(
  result: Extract<FastForward, { moved: false }>,
  specId: string | undefined,
): string {
  switch (result.reason) {
    case 'up-to-date':
      return 'up to date.';
    case 'not-on-remote':
      return 'not on the remote.';
    case 'no-local-branch':
      return 'there is no local branch.';
    case 'on-integration-branch':
      return 'this is the integration branch. Use --integration.';
    case 'own-commits':
      return specId === undefined
        ? 'has commits that are not on the remote.'
        : `diverged from the remote. Run "nevo-specflow specs branch update ${specId} --upstream".`;
    case 'dirty':
      return 'there are uncommitted changes. Commit or discard them.';
    case 'busy':
      return 'an agent or another operation is still working.';
    case 'ignored-file-in-the-way':
      return [
        'a pull would overwrite these files. Move or rename them.',
        ...result.paths.map((path) => `  ${path}`),
        ...(result.count > result.paths.length
          ? [`  and ${result.count - result.paths.length} more`]
          : []),
      ].join('\n');
  }
}

function pullLines(
  branch: string,
  result: FastForward,
  state: RepositoryRemoteState,
  specId?: string,
): string[] {
  return [
    ...(state.remote !== null && state.fetch?.failure !== undefined
      ? ['The fetch failed. Using the last fetched state.']
      : []),
    result.moved
      ? `${branch}: moved from ${result.from.slice(0, 12)} to ${result.to.slice(0, 12)}.`
      : `${branch}: ${notMoved(result, specId)}`,
  ];
}

function updateRefusalLines({ details }: BranchUpdateError): string[] {
  const blockers = details.blockers as readonly BranchUpdateBlocker[] | undefined;
  const paths = details.paths as readonly string[] | undefined;

  return [
    ...(blockers ?? []).flatMap(blockerLines),
    ...(paths ?? []).slice(0, 20).map((path) => `  ${path}`),
  ];
}

/** What a push or pull refusal says beyond its message. */
function remoteRefusalLines({ details }: BranchRemoteError): string[] {
  const { state, detail, failure } = details;

  return [
    ...(details.blockers ?? []).flatMap(blockerLines),
    ...(detail ? indented(detail) : []),
    ...(failure?.detail ? indented(failure.detail) : []),
    ...(state !== undefined && state.remote !== null && state.branch
      ? [relationLine(state.branch, state.remote.name)]
      : []),
  ];
}

/** A refusal of a branch command printed with its code, reason and the details that name it. */
async function reportingBranchRefusals(
  context: BranchCommandContext,
  json: boolean | undefined,
  body: () => Promise<void>,
): Promise<void> {
  try {
    await body();
  } catch (error) {
    if (!(error instanceof BranchUpdateError || error instanceof BranchRemoteError)) {
      throw error;
    }

    const lines =
      error instanceof BranchRemoteError ? remoteRefusalLines(error) : updateRefusalLines(error);
    const reason =
      error instanceof BranchUpdateError && typeof error.details.reason === 'string'
        ? ` (${error.details.reason})`
        : '';
    context.stderr(`${error.code}: ${error.message}${reason}`);
    lines.forEach((line) => context.stderr(line));

    if (json) {
      context.stdout(
        JSON.stringify({
          error: { code: error.code, message: error.message, details: error.details },
        }),
      );
    }

    throw new ReportedFailure(error.message, 1);
  }
}

/** The branch and its commit now. Without one the command itself says what is wrong. */
async function currentBranch(
  engine: SpecFlowEngine,
  specId: string,
): Promise<{ readonly branch: string; readonly head: string }> {
  const state = await readBranchRemoteState(engine, specId, { commits: false });
  const { name = '', head = '' } = (state.remote === null ? undefined : state.branch) ?? {};

  return { branch: name, head };
}

/** The open update of `specId`: the one `--operation` names, else the one its status shows. */
async function openOperationId(
  engine: SpecFlowEngine,
  specId: string,
  operation: string | undefined,
): Promise<string> {
  if (operation !== undefined) {
    return operation;
  }

  const status = await readBranchUpdateStatus(engine, specId);
  if (status.kind !== 'operation') {
    throw new BranchUpdateError(
      'BRANCH_UPDATE_NOT_FOUND',
      'This Specification has no open branch update.',
    );
  }

  return status.operation.operationId;
}

interface CommonOptions {
  readonly projectRoot?: string;
  readonly json?: boolean;
}

interface UpstreamOption {
  readonly upstream?: boolean;
}

const fromOf = ({ upstream }: UpstreamOption): BranchUpdateFrom =>
  upstream ? 'upstream' : 'integration';

/**
 * `specs branch status|fetch|push|pull|update|continue|abort|recover`: the owner's branch of a
 * Specification against its integration branch (#264) and the project's remote (ADR 0044), through
 * the Engine. Never available to an agent (the broker refuses every `specs branch` command): the
 * owner publishes the branch and concludes an update.
 */
export function createBranchCommand(context: BranchCommandContext): Command {
  const branch = new Command('branch').description(
    "Update a Specification's branch from its integration branch, push and pull it",
  );
  const print = (json: boolean | undefined, value: unknown, lines: () => string[]) => {
    if (json) {
      context.stdout(JSON.stringify(value));
    } else {
      for (const line of lines()) {
        context.stdout(line);
      }
    }
  };

  branch
    .command('status')
    .description(
      'Show the branch against its integration branch (blockers, consequences, fingerprint) or the open update, and against the remote as of the last fetch',
    )
    .argument('<spec-id>', 'Canonical Specification UUID')
    .option('--upstream', 'Preview the update from the same branch on the remote')
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option('--json', 'Output machine-readable result')
    .action(async (specId: string, options: CommonOptions & UpstreamOption) => {
      await reportingBranchRefusals(context, options.json, async () => {
        const engine = await engineAt(context.cwd, options.projectRoot);
        const status = await readBranchUpdateStatus(engine, specId, fromOf(options));
        const remoteState = await readBranchRemoteState(engine, specId, { commits: true });
        print(options.json, { ...status, remoteState }, () => [
          ...statusLines(status),
          ...branchRemoteLines(remoteState),
        ]);
      });
    });

  branch
    .command('fetch')
    .description("Fetch from the project's remote; changes no local branch")
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option('--json', 'Output machine-readable result')
    .action(async (options: CommonOptions) => {
      await reportingBranchRefusals(context, options.json, async () => {
        const state = await fetchProjectRemote(await engineAt(context.cwd, options.projectRoot));
        print(options.json, state, () => remoteLines(state));
        if (state.remote !== null && state.fetch?.failure) {
          throw new ReportedFailure(`Fetching from ${state.remote.name} failed.`, 1);
        }
      });
    });

  branch
    .command('push')
    .description("Push the branch to the project's remote, never with force")
    .argument('<spec-id>', 'Canonical Specification UUID')
    .option('--publish', 'Confirm the first push: it creates the branch on the remote')
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option('--json', 'Output machine-readable result')
    .action(async (specId: string, options: CommonOptions & { publish?: boolean }) => {
      await reportingBranchRefusals(context, options.json, async () => {
        const engine = await engineAt(context.cwd, options.projectRoot);
        const result = await pushBranch(engine, {
          specId,
          ...(await currentBranch(engine, specId)),
          ...(options.publish ? { publish: true } : {}),
        });
        print(options.json, result, () => [
          result.pushed ? `Pushed ${result.commit.slice(0, 12)}.` : 'Nothing to push.',
          ...branchRemoteLines(result.state),
        ]);
      });
    });

  branch
    .command('pull')
    .description(
      'Fast-forward the branch, or with --integration the local integration branch, to the remote',
    )
    .argument('[spec-id]', 'Canonical Specification UUID')
    .option('--integration', 'Pull the local integration branch of the project')
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option('--json', 'Output machine-readable result')
    .action(
      async (
        specId: string | undefined,
        options: CommonOptions & { integration?: boolean },
        command: Command,
      ) => {
        if ((specId === undefined) !== (options.integration === true)) {
          command.error('error: name a Specification, or pass --integration');
        }

        await reportingBranchRefusals(context, options.json, async () => {
          const engine = await engineAt(context.cwd, options.projectRoot);
          if (specId === undefined) {
            const pulled = await pullIntegrationBranch(engine, {
              branch: await readProjectIntegrationBranch(engine),
            });
            print(options.json, pulled, () =>
              pullLines(pulled.branch, pulled.result, pulled.state),
            );

            return;
          }

          const pulled = await pullBranch(engine, {
            specId,
            ...(await currentBranch(engine, specId)),
          });
          print(options.json, pulled, () => [
            ...pullLines('Branch', pulled.result, pulled.state, specId),
            ...branchRemoteLines(pulled.state),
          ]);
        });
      },
    );

  branch
    .command('update')
    .description(
      'Merge the integration branch, or with --upstream the same branch on the remote, into the branch; stops in conflicts for you to resolve, then continue or abort',
    )
    .argument('<spec-id>', 'Canonical Specification UUID')
    .option(
      '--fingerprint <hash>',
      'The preview fingerprint "status" showed (default: the current preview)',
    )
    .option('--operation-id <uuid>', 'Stable operation id; the same id replays the same update')
    .option('--upstream', 'Merge the same branch on the remote, as last fetched')
    .addOption(
      new Option(
        '--start-point',
        "Merge from the branch's start point instead of Git's merge base",
      ).conflicts('upstream'),
    )
    .option(
      '--confirm-integrated <sha>',
      'With --start-point: confirm that the integration branch already contains this start commit',
    )
    .option('--confirm', 'Confirm the consequences the preview names as needing confirmation')
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option('--json', 'Output machine-readable result')
    .action(
      async (
        specId: string,
        options: CommonOptions &
          UpstreamOption & {
            fingerprint?: string;
            operationId?: string;
            startPoint?: boolean;
            confirmIntegrated?: string;
            confirm?: boolean;
          },
      ) => {
        await reportingBranchRefusals(context, options.json, async () => {
          const engine = await engineAt(context.cwd, options.projectRoot);
          let fingerprint = options.fingerprint;
          if (fingerprint === undefined) {
            const status = await readBranchUpdateStatus(engine, specId, fromOf(options));
            if (status.kind === 'operation') {
              print(options.json, status, () => [
                ...statusLines(status),
                'An update is open: continue, abort or recover it first.',
              ]);

              return;
            }

            fingerprint = status.preview.fingerprint;
          }

          const result = await updateBranch(
            engine,
            {
              specId,
              operationId: options.operationId ?? randomUUID(),
              from: fromOf(options),
              base: options.startPoint ? 'start-point' : 'git',
              previewFingerprint: fingerprint,
              ...(options.confirm ? { confirmConsequences: true } : {}),
              ...(options.confirmIntegrated !== undefined
                ? { confirmStartPointIntegrated: options.confirmIntegrated }
                : {}),
            },
            {},
            { flushDocumentCommits: true },
          );
          print(options.json, result, () =>
            result.kind === 'up-to-date'
              ? ['Up to date: nothing to merge.']
              : [
                  ...operationLines(result.operation),
                  ...(result.operation.stage === 'conflicts'
                    ? [
                        `Resolve the conflicts, then run "nevo-specflow specs branch continue ${specId}" (or "abort").`,
                      ]
                    : []),
                ],
          );
        });
      },
    );

  branch
    .command('continue')
    .description(
      'Conclude the update after its conflicts are resolved: stages exactly the conflicts, the included paths and the accepted conflicts, and commits',
    )
    .argument('<spec-id>', 'Canonical Specification UUID')
    .option(
      '--operation-id <uuid>',
      'The open update (default: the open update of the Specification)',
    )
    .option(
      '--include <path>',
      'A changed path outside the conflicts to include in the merge commit (repeat for each)',
      collect,
      [],
    )
    .option(
      '--accept <path>',
      'A binary, delete/modify or rename conflict to keep as Git left it in the working tree (repeat for each)',
      collect,
      [],
    )
    .option('--fingerprint <hash>', 'The review fingerprint "status" showed')
    .option(
      '--confirm',
      'Confirm the result as it is in the checkout now (instead of --fingerprint)',
    )
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option('--json', 'Output machine-readable result')
    .action(
      async (
        specId: string,
        options: CommonOptions & {
          operationId?: string;
          include: string[];
          accept: string[];
          fingerprint?: string;
          confirm?: boolean;
        },
      ) => {
        await reportingBranchRefusals(context, options.json, async () => {
          if (options.fingerprint === undefined && !options.confirm) {
            throw new BranchUpdateError(
              'BRANCH_UPDATE_INVALID',
              'Continue concludes the merge as you reviewed it: pass the review fingerprint "status" shows (--fingerprint), or --confirm to take the checkout as it is now.',
            );
          }

          const engine = await engineAt(context.cwd, options.projectRoot);
          const operationId = await openOperationId(engine, specId, options.operationId);
          const id = { specId, operationId };
          // The owner reads the files in the checkout itself. The fingerprint they pass names what each
          // of them held then, so a file that changed since refuses.
          const readiness = await readContinueReadiness(engine, {
            ...id,
            include: options.include,
            acceptedAsIs: options.accept,
          });
          const done = await continueBranchUpdate(engine, {
            ...id,
            include: options.include,
            acceptedAsIs: options.accept,
            reviewFingerprint: options.fingerprint ?? readiness.reviewFingerprint,
            reviewed: reviewedAsItIs(readiness),
          });
          print(options.json, done, () => operationLines(done));
        });
      },
    );

  branch
    .command('abort')
    .description('Abort the open update (git merge --abort); resolution edits need --confirm')
    .argument('<spec-id>', 'Canonical Specification UUID')
    .option(
      '--operation-id <uuid>',
      'The open update (default: the open update of the Specification)',
    )
    .option('--confirm', 'Confirm that the resolution edits are discarded')
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option('--json', 'Output machine-readable result')
    .action(
      async (
        specId: string,
        options: CommonOptions & { operationId?: string; confirm?: boolean },
      ) => {
        await reportingBranchRefusals(context, options.json, async () => {
          const engine = await engineAt(context.cwd, options.projectRoot);
          const operationId = await openOperationId(engine, specId, options.operationId);
          const report = await abortBranchUpdate(engine, {
            specId,
            operationId,
            ...(options.confirm ? { confirmDestructive: true } : {}),
          });
          print(options.json, report, () => [
            ...operationLines(report.operation),
            ...report.untrackedLeft.map((path) => `  left untracked: ${path}`),
            ...report.modifiedLeft.map((path) => `  left modified: ${path}`),
          ]);
        });
      },
    );

  branch
    .command('recover')
    .description(
      'Check the open update again from Git evidence (a crash, a merge committed or aborted with plain Git)',
    )
    .argument('<spec-id>', 'Canonical Specification UUID')
    .option(
      '--operation-id <uuid>',
      'The open update (default: the open update of the Specification)',
    )
    .option('--release', 'End a recovery-required update without any Git effect')
    .option(
      '--confirmed-stopped',
      'Confirm that the process that ran the update has stopped, where that cannot be proven',
    )
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option('--json', 'Output machine-readable result')
    .action(
      async (
        specId: string,
        options: CommonOptions & {
          operationId?: string;
          release?: boolean;
          confirmedStopped?: boolean;
        },
      ) => {
        await reportingBranchRefusals(context, options.json, async () => {
          const engine = await engineAt(context.cwd, options.projectRoot);
          const operationId = await openOperationId(engine, specId, options.operationId);
          const view = await recoverBranchUpdate(engine, {
            specId,
            operationId,
            ...(options.release ? { release: true } : {}),
            ...(options.confirmedStopped ? { confirmStopped: true } : {}),
          });
          print(options.json, view, () => operationLines(view));
        });
      },
    );

  return branch;
}
