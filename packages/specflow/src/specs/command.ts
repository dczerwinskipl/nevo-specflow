import { randomUUID } from 'node:crypto';

import {
  createSpecificationFromRequest,
  resumeInterruptedCreateOperation,
  projectCreatedSpecification,
  abandonSpecification,
  listSecuredWork,
  openAgentAttempts,
  closeSpecificationOperation,
  closeWorktreeOperation,
  closeWorkspaceOperation,
  previewPublicWorkspaceCloseOperation,
  inspectPublicWorkspaceCloseOperation,
  resumeCloseOperation,
  inspectPublicCloseOperation,
  pendingCloseOperation,
  inspectCloseWithoutGitOperation,
  resumeCloseWithoutGitOperation,
  discoverSpecifications,
  resolveCreateArchetype,
  openSpecFlowEngine,
  resolveSpecification,
  withCheckoutQuiescence,
  withClosing,
  type CreateSpecificationRequest,
  type DiscoveredSpecification,
  type PublicCloseOperation,
  type SpecFlowEngine,
  type WorktreeFiles,
} from '@nevo/specflow-engine';
import { inspectCloseOperationDiagnostic } from '@nevo/specflow-engine/diagnostics';
import {
  localClosingPort,
  sessionStoreCheckoutQuiescence,
  TRUSTED_LOCAL_SUBJECT,
} from '@nevo/specflow-runtime';
import { Command, InvalidArgumentError, Option } from 'commander';

import { createDocumentsCommand, type DocumentsCommandContext } from '../documents/command';
import { createBranchCommand } from './branch';
import { engineAt } from '../engine-at';
import { resumeCommand, specsCommandLine } from './close/command-line';
import {
  closeWithFiles,
  withFileOptions,
  worktreeFilesLines,
  type CliFileOptions,
} from './close/files';
import { fetchBeforeClose } from './close/integration';
import {
  ARCHIVED_WITHOUT_GIT,
  contentOnTargetLine,
  previewCloseForCli,
  throughPullRequestLine,
  withoutGitLines,
} from './close/preview';
import { reportingCloseRefusals, type RefusedClose } from './close/refusal';
import { closeResultLines } from './close/result';
import { createValidateCommand } from './validate';
import { runExecution } from '../execution-session';
import { localOwner } from '../local-actor';
import {
  abandonKeepsLines,
  abandonLines,
  securedWorkCloseLines,
  setAsideCloseLines,
} from '../workflow/present';

export interface SpecsCommandContext extends Partial<
  Omit<DocumentsCommandContext, 'cwd' | 'stdout'>
> {
  readonly cwd: string;
  readonly stdout: (line: string) => void;
  /** The OS user behind the owner actor of `abandon`; the installed user unless a test supplies one. */
  readonly osUser?: string;
}

function summary(item: DiscoveredSpecification): Record<string, unknown> {
  if (item.status !== 'available') {
    return item;
  }

  return {
    status: item.status,
    specId: item.specId,
    workspaceId: item.workspaceId,
    workspaceRoot: item.workspaceRoot,
    binding: item.binding,
    specification: item.specification,
  };
}

/** Runs a Close or its preview; a refusal is printed. */
function refusedAsReported<T>(
  context: SpecsCommandContext,
  json: boolean | undefined,
  close: RefusedClose,
  body: () => Promise<T>,
): Promise<T> {
  return reportingCloseRefusals(
    { stdout: context.stdout, stderr: stderrOf(context) },
    json,
    close,
    body,
  );
}

/** {@link refusedAsReported} for a Close: the remote is fetched before one that merges. */
async function mergeAsReported<T>(
  context: SpecsCommandContext,
  engine: SpecFlowEngine,
  { json, archiveOnly }: { readonly json?: boolean; readonly archiveOnly?: boolean },
  close: RefusedClose,
  body: () => Promise<T>,
): Promise<T> {
  const fetched = archiveOnly ? {} : await fetchBeforeClose(engine, stderrOf(context));

  return refusedAsReported(context, json, { ...close, ...fetched }, body);
}

/** Continues a Close, one through a pull request for the person who started it. */
async function resumeAsReported(
  context: SpecsCommandContext,
  engine: SpecFlowEngine,
  operationId: string,
  options: CliFileOptions & { readonly projectRoot?: string; readonly json?: boolean },
): Promise<void> {
  const { projectRoot, json } = options;
  const result = await refusedAsReported(
    context,
    json,
    { operationId, projectRoot, again: resumeCommand(operationId, projectRoot) },
    async () => {
      const startedBy = (await inspectPublicCloseOperation(engine, operationId))?.closing
        ?.startedBy;

      return closeWithFiles(options, (files) =>
        resumeCloseOperation(engine, operationId, files, startedBy),
      );
    },
  );
  if (json) {
    output(context, result);

    return;
  }

  closeResultLines('Close', result, projectRoot).forEach((line) => context.stdout(line));
  const decided = [options.copyFiles, options.deleteFile, options.keepWorktree].some(Boolean);
  if (decided && result.kind !== 'workspace-close' && isBeforeRemoval(result)) {
    stderrOf(context)('The choice about the files was not used: the worktree is not removed yet.');
  }
}

const isBeforeRemoval = ({ closing }: PublicCloseOperation): boolean =>
  closing !== undefined && closing.step !== 'worktree';

/** The Close of this call; its command repeats it with the same options, but for the files. */
function closeOf(
  { projectRoot }: { readonly projectRoot?: string },
  operationId: string,
  specId: string | undefined,
  ...command: (string | false | undefined)[]
): RefusedClose {
  return {
    operationId,
    ...(specId === undefined ? {} : { specId }),
    projectRoot,
    again: specsCommandLine(projectRoot, ...command, '--yes'),
  };
}

function stderrOf(context: SpecsCommandContext): (line: string) => void {
  return context.stderr ?? ((line: string) => process.stderr.write(line + '\n'));
}

function output(context: SpecsCommandContext, value: unknown): void {
  context.stdout(JSON.stringify(value));
}

/** The JSON plan on stdout, and for a person the files of the worktree on stderr. */
function outputPreview(
  context: SpecsCommandContext,
  json: boolean | undefined,
  plan: { readonly worktree?: WorktreeFiles },
): void {
  output(context, plan);
  if (!json && plan.worktree) {
    worktreeFilesLines(plan.worktree).forEach(stderrOf(context));
  }
}

/**
 * Offline capability adapter. This module has no dependency on Runtime or its
 * HTTP transport; all writes go through Engine's durable create use case.
 */
export function createSpecsCommand(context: SpecsCommandContext): Command {
  const specs = new Command('specs').description(
    'Create and inspect canonical local Specifications',
  );

  specs
    .command('create')
    .description('Create a Specification in the current checkout or a managed Git worktree')
    .requiredOption('--title <title>', 'Human-readable Specification title')
    // Required, no default in any layer: a CLI default would be a hidden second place that decides
    // the shape of the work.
    .requiredOption('--archetype <id>', 'Archetype of the Specification (for example minimal)')
    .option(
      '--with <templateId>',
      'Suggested document of the archetype to create (repeatable)',
      collectUnique,
      [] as string[],
    )
    .option('--goal <description>', 'Optional Specification goal')
    .option('--workspace-id <id>', 'Target an existing registered workspace ID')
    .option('--worktree', 'Provision a managed Git worktree')
    .option('--base-ref <ref>', 'Optional Git base override (defaults to Project Home policy)')
    .option('--branch <branch>', 'Branch name for new worktree')
    .option(
      '--integration-target-workspace-id <id>',
      'Registered checkout to integrate the new worktree into',
    )
    .option('--operation-id <uuid>', 'Stable UUID for idempotent retries')
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option('--json', 'Print canonical result as JSON')
    .action(
      async (options: {
        title: string;
        archetype: string;
        with: string[];
        goal?: string;
        workspaceId?: string;
        worktree?: boolean;
        baseRef?: string;
        branch?: string;
        integrationTargetWorkspaceId?: string;
        operationId?: string;
        projectRoot?: string;
        json?: boolean;
      }) => {
        validateCreateOptions(options);
        const engine = await engineAt(context.cwd, options.projectRoot);
        const result = await createSpecificationFromRequest(engine, {
          operationId: options.operationId,
          title: options.title,
          goal: options.goal,
          target: resolveCliCreateTarget(engine, options),
          // The Engine resolves the current version and revision of the catalogue of the project's
          // definitions; an unknown archetype id is refused there as ARCHETYPE_UNKNOWN and a project
          // without definitions as DEFINITIONS_MISSING.
          ...(await resolveCreateArchetype(engine, options.archetype)),
          optionalDocumentIds: options.with,
        });
        if (options.json) {
          output(context, projectCreatedSpecification(result));
        } else {
          context.stdout('Created Specification: ' + result.slug + ' (' + result.specId + ')');
          context.stdout('Workspace: ' + result.workspaceRoot + ' (' + result.workspaceId + ')');
          context.stdout('Manifest: ' + result.relativeManifestPath);
          context.stdout('Operation ID: ' + result.operationId);
          context.stdout('Documents: ' + result.documentIds.join(', '));
          if (result.uncommitted) {
            context.stdout(
              'Not committed: Git is disabled in this project. Commit the new files before closing the Specification.',
            );
          }
        }
      },
    );

  specs
    .command('recover')
    .description(
      'Resume an interrupted Create (stuck journal) with the intent it recorded; see specification-lifecycle docs',
    )
    .argument('<operation-id>', 'Create operation UUID (shown by the operations list)')
    .requiredOption(
      '--confirmed-stopped',
      'Confirm that no process of the original Create is still running',
    )
    .option(
      '--confirmed-git-stopped',
      'Also confirm that no Git process of the original Create is running (needed from stage git-initiated)',
    )
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option('--json', 'Print canonical result as JSON')
    .action(
      async (
        operationId: string,
        options: {
          confirmedStopped: true;
          confirmedGitStopped?: boolean;
          projectRoot?: string;
          json?: boolean;
        },
      ) => {
        const engine = await engineAt(context.cwd, options.projectRoot);
        const result = await resumeInterruptedCreateOperation(engine, operationId, {
          confirmOriginalStopped: true,
          ...(options.confirmedGitStopped ? { confirmInterruptedGitSettled: true } : {}),
        });
        if (options.json) {
          output(context, projectCreatedSpecification(result));
        } else {
          context.stdout('Recovered Create: ' + result.slug + ' (' + result.specId + ')');
          context.stdout('Operation ID: ' + result.operationId);
        }
      },
    );

  const worktree = specs.command('worktree').description('Manage a dedicated linked Git workspace');
  withFileOptions(worktree.command('close'))
    .description(
      'Integrate the linked branch into its pinned destination, rebind the Spec and remove the managed worktree',
    )
    .argument('<spec-id>', 'Canonical Specification UUID')
    .option('--operation-id <uuid>', 'Stable operation UUID; reuse it for idempotent retry')
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option(
      '--finish-after-external-merge',
      'Finish after the branch was already merged externally (e.g. a GitHub squash merge): proves content equivalence instead of merging again',
    )
    .option('--preview', 'Inspect the Close plan without writing')
    .option('--yes', 'Confirm whole-branch integration and worktree removal')
    .option('--json', 'Output machine-readable result')
    .action(async (specId: string, options: CliCloseOptions) => {
      const engine = await engineForClose(context.cwd, options.projectRoot);
      const operationId = options.operationId ?? randomUUID();
      const request = {
        operationId,
        specId,
        ...(options.finishAfterExternalMerge ? { finishAfterExternalMerge: true } : {}),
      };
      const close = closeOf(
        options,
        operationId,
        specId,
        'worktree close',
        specId,
        options.finishAfterExternalMerge && '--finish-after-external-merge',
      );
      if (options.preview) {
        await mergeAsReported(context, engine, options, close, async () =>
          outputPreview(
            context,
            options.json,
            await previewCloseForCli(engine, { kind: 'worktree-close', ...request }),
          ),
        );

        return;
      }

      if (!options.yes) {
        throw new Error('Closing a Git worktree requires --yes. Use --preview first.');
      }

      const result = await mergeAsReported(context, engine, options, close, () =>
        closeWithFiles(options, (files) =>
          closeWorktreeOperation(engine, { ...request, ...(files ? { files } : {}) }),
        ),
      );
      if (options.json) {
        output(context, result);
      } else {
        closeResultLines('Worktree Close', result, options.projectRoot).forEach((line) =>
          context.stdout(line),
        );
      }
    });

  const workspace = specs
    .command('workspace')
    .description('Operate on an entire registered managed linked worktree');
  withFileOptions(workspace.command('close'))
    .description('Integrate a whole branch and atomically transfer all canonical Specs')
    .argument('<workspace-id>', 'Registered workspace UUID, not a Specification ID')
    .option('--operation-id <uuid>', 'Stable operation UUID for retries')
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option('--preview', 'Read-only preview, including every affected Spec')
    .option('--yes', 'Confirm WHOLE-branch integration and worktree removal')
    .option('--json', 'Output machine-readable result')
    .action(async (workspaceId: string, options: CliCloseOptions) => {
      const engine = await engineForClose(context.cwd, options.projectRoot);
      const operationId = options.operationId ?? randomUUID();
      const request = { workspaceId, operationId };
      const close = closeOf(options, operationId, undefined, 'workspace close', workspaceId);
      if (options.preview) {
        await mergeAsReported(context, engine, options, close, async () =>
          outputPreview(
            context,
            options.json,
            await previewPublicWorkspaceCloseOperation(engine, request),
          ),
        );

        return;
      }

      if (!options.yes) {
        throw new Error(
          'Whole-branch Workspace Close requires --yes. Use workspace close --preview first.',
        );
      }

      const result = await mergeAsReported(context, engine, options, close, () =>
        closeWithFiles(options, (files) =>
          closeWorkspaceOperation(engine, { ...request, ...(files ? { files } : {}) }),
        ),
      );
      if (options.json) {
        output(context, result);
      } else {
        closeResultLines('Workspace Close', result, options.projectRoot).forEach((line) =>
          context.stdout(line),
        );
        context.stdout('Affected Specifications: ' + result.occupantCount);
      }
    });
  workspace
    .command('inspect')
    .description('Inspect workspace-level Close without mutating Git')
    .argument('<workspace-id>', 'Original source workspace UUID')
    .argument('<operation-id>', 'Durable operation UUID')
    .option('--project-root <path>', 'Require this verified Project Home root')
    .action(async (workspaceId: string, operationId: string, options: { projectRoot?: string }) => {
      const engine = await engineForClose(context.cwd, options.projectRoot);
      const result = await inspectPublicWorkspaceCloseOperation(engine, operationId, workspaceId);
      if (!result) {
        throw new Error('Workspace Close operation not found: ' + operationId);
      }

      output(context, result);
    });

  withFileOptions(specs.command('close'))
    .description(
      'Commit an archival move; optionally integrate a linked source into its pinned destination',
    )
    .argument('<spec-id>', 'Canonical Specification UUID')
    .option('--operation-id <uuid>', 'Stable operation UUID; reuse it for idempotent retry')
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option('--archive-only', 'Archive linked Specification without merging or removing worktree')
    .option('--preview', 'Inspect the Close plan without writing')
    .addOption(
      new Option(
        '--resume',
        'Continue the unfinished Close of this Specification, for example one that waited for its pull request',
      ).conflicts(['preview', 'archiveOnly', 'operationId']),
    )
    .option(
      '--secured-work <ref=sha>',
      "Confirm one ref of the agents' discarded work the preview named, as <ref>=<sha> (repeat for each); Close deletes exactly these and refuses when the work differs. Close never deletes set-aside work: it refuses while any exists",
      collectSecuredWork,
      [] as { ref: string; sha: string }[],
    )
    .option('--yes', 'Confirm archival mutation')
    .option('--json', 'Output machine-readable result')
    .action(
      async (
        specId: string,
        options: CliCloseOptions & {
          archiveOnly?: boolean;
          resume?: boolean;
          securedWork: { ref: string; sha: string }[];
        },
      ) => {
        const engine = await engineForClose(context.cwd, options.projectRoot);
        if (options.resume) {
          const pending = await pendingCloseOperation(engine, specId);
          if (!pending) {
            throw new Error('There is no unfinished Close of this Specification.');
          }

          await resumeAsReported(context, engine, pending.operationId, options);

          return;
        }

        const operationId = options.operationId ?? randomUUID();
        const request = {
          kind: 'specification-close' as const,
          operationId,
          specId,
          ...(options.archiveOnly ? { integrateToTargetBranch: false } : {}),
        };
        const close = closeOf(
          options,
          operationId,
          specId,
          'close',
          specId,
          options.archiveOnly && '--archive-only',
          ...options.securedWork.map(({ ref, sha }) => `--secured-work ${ref}=${sha}`),
        );
        if (options.preview) {
          await mergeAsReported(context, engine, options, close, async () => {
            const plan = await previewCloseForCli(engine, request);
            outputPreview(context, options.json, plan);
            if (
              !options.json &&
              plan.merge.status === 'not-integrated' &&
              plan.merge.reason === 'git-off'
            ) {
              withoutGitLines(plan.merge.checkout).forEach(stderrOf(context));
            }

            if (!options.json && plan.merge.status === 'integrates' && plan.via !== undefined) {
              stderrOf(context)(throughPullRequestLine(plan.merge.targetBranch));
            }

            if (!options.json && plan.merge.status === 'integrates' && plan.merge.contentOnTarget) {
              stderrOf(context)(contentOnTargetLine(plan.merge.targetBranch));
            }

            // The agents' discarded work Close deletes for good (ADR 0037), named by the preview
            // itself (`securedWork` in the JSON plan), and the set-aside work that blocks it
            // (`setAsideWork`); a preview that cannot read it is refused.
            if (!options.json) {
              setAsideCloseLines(plan.setAsideWork ?? []).forEach(stderrOf(context));
              const secured = plan.securedWork ?? [];
              securedWorkCloseLines(secured).forEach(stderrOf(context));
              if (secured.length > 0) {
                stderrOf(context)(
                  'Close it with: ' +
                    secured.map((item) => `--secured-work ${item.ref}=${item.sha}`).join(' '),
                );
              }
            }
          });

          return;
        }

        if (!options.yes) {
          throw new Error('Archiving a Specification requires --yes. Use --preview first.');
        }

        const result = await mergeAsReported(context, engine, options, close, () =>
          closeWithFiles(options, (files) =>
            // The confirmed secured work: the Engine refuses unless it is exactly the current work.
            closeSpecificationOperation(engine, {
              ...request,
              securedWork: options.securedWork,
              startedBy: TRUSTED_LOCAL_SUBJECT,
              ...(files ? { files } : {}),
            }),
          ),
        );
        if (options.json) {
          output(context, result);
        } else {
          closeResultLines('Specification Close', result, options.projectRoot).forEach((line) =>
            context.stdout(line),
          );
          if (!result.closing) {
            context.stdout('Outcome: ' + (result.outcome ?? result.status));
          }

          if (result.outcome === 'archived-without-git') {
            context.stdout(ARCHIVED_WITHOUT_GIT);
          }
        }
      },
    );

  specs
    .command('abandon')
    .description(
      'End a Specification without realizing it: its unfinished work is abandoned or cancelled (final); archive it with "specs close" afterwards',
    )
    .argument('<spec-id>', 'Canonical Specification UUID')
    .option(
      '--reason <text>',
      'Why the Specification is abandoned (recorded; required unless --preview)',
    )
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option(
      '--preview',
      "Show the agents' secured work the abandon keeps and what it means, without writing",
    )
    .option('--yes', 'Confirm the abandon, which is final')
    .option('--json', 'Output machine-readable result')
    .action(
      async (
        specId: string,
        options: {
          reason?: string;
          projectRoot?: string;
          preview?: boolean;
          yes?: boolean;
          json?: boolean;
        },
      ) => {
        if (!options.preview && !options.yes) {
          throw new Error(
            'Abandoning a Specification is final and requires --yes (see what it keeps with --preview).',
          );
        }

        if (!options.preview && options.reason === undefined) {
          throw new Error('Say why the Specification is abandoned: --reason <text>.');
        }

        const refusalOutput = {
          stdout: context.stdout,
          stderr: context.stderr ?? ((line: string) => process.stderr.write(line + '\n')),
        };
        const executionContext = { ...refusalOutput, cwd: context.cwd };
        const mode = options.preview ? 'read' : 'change';
        await runExecution(executionContext, options, mode, async ({ engine, workflow }) => {
          // Read before: an abandon never changes the secured work, it keeps it.
          const kept = await listSecuredWork(await openAgentAttempts(engine), specId);
          const keptJson = {
            keptSecuredWork: kept.items,
            ...(kept.unreadable ? { keptSecuredWorkUnreadable: true } : {}),
          };
          if (options.preview) {
            if (options.json) {
              output(context, keptJson);
            } else {
              for (const line of abandonKeepsLines(kept)) {
                context.stdout(line);
              }
            }

            return;
          }

          const result = await abandonSpecification(workflow, {
            specId,
            reason: options.reason!,
            actor: localOwner(context.osUser),
          });
          if (options.json) {
            output(context, { ...result, ...keptJson });
          } else {
            for (const line of [...abandonLines(result), ...abandonKeepsLines(kept)]) {
              context.stdout(line);
            }
          }
        });
      },
    );

  withFileOptions(specs.command('close-resume'))
    .description(
      'Continue an unfinished Close from where it stopped, or remove the worktree of a closed Specification',
    )
    .argument('<operation-id>', 'Operation UUID of the Close')
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option('--json', 'Output machine-readable result')
    .action(
      async (
        operationId: string,
        options: CliFileOptions & { projectRoot?: string; json?: boolean },
      ) => {
        const engine = await engineForClose(context.cwd, options.projectRoot);
        await resumeAsReported(context, engine, operationId, options);
      },
    );

  specs
    .command('close-recover')
    .description(
      'Finish a Close with Git off that stopped after its archive intent (recovery-required); see specification-lifecycle docs',
    )
    .argument('<operation-id>', 'Stable Close operation UUID')
    .option('--preview', 'Only report where the archive move stopped, without writing')
    .option(
      '--confirmed-stopped',
      'Confirm the original Close stopped and nothing else writes the checkout',
    )
    .option('--project-root <path>', 'Require this verified Project Home root')
    .action(
      async (
        operationId: string,
        options: { preview?: boolean; confirmedStopped?: boolean; projectRoot?: string },
      ) => {
        const engine = await engineForClose(context.cwd, options.projectRoot);
        if (options.preview) {
          output(context, {
            operationId,
            ...(await inspectCloseWithoutGitOperation(engine, operationId)),
          });

          return;
        }

        if (!options.confirmedStopped) {
          throw new Error('Recovering a Close requires --confirmed-stopped. Use --preview first.');
        }

        output(context, await resumeCloseWithoutGitOperation(engine, operationId, true));
      },
    );

  specs
    .command('close-inspect')
    .description('Inspect a durable Close operation without mutating Git')
    .argument('<operation-id>', 'Stable Close operation UUID')
    .option('--project-root <path>', 'Require this verified Project Home root')
    .action(async (operationId: string, options: { projectRoot?: string }) => {
      const engine = await engineAt(context.cwd, options.projectRoot);
      const journal = await inspectCloseOperationDiagnostic(engine, operationId);
      if (!journal) {
        throw new Error('Close operation not found: ' + operationId);
      }

      output(context, journal);
    });

  specs
    .command('list')
    .description('List canonical Specs, including unavailable bindings')
    .option('--json', 'Output structured JSON')
    .option('--project-root <path>', 'Require this verified Project Home root')
    .action(async (options: { json?: boolean; projectRoot?: string }) => {
      const engine = await engineAt(context.cwd, options.projectRoot);
      const found = await discoverSpecifications(engine);
      if (options.json) {
        output(context, found.map(summary));
      } else {
        for (const item of found) {
          context.stdout(
            item.specId +
              ' ' +
              (item.status === 'available' ? item.specification.slug : item.status),
          );
        }
      }
    });

  specs.addCommand(createValidateCommand(context));

  specs
    .command('resolve')
    .description('Resolve a canonical Spec ID and its verified source workspace')
    .argument('<spec-id>', 'Canonical specification UUID')
    .option('--json', 'Output structured JSON')
    .option('--project-root <path>', 'Require this verified Project Home root')
    .action(async (id: string, options: { json?: boolean; projectRoot?: string }) => {
      const item = await resolveSpecification(await engineAt(context.cwd, options.projectRoot), id);
      if (options.json) {
        output(context, summary(item));
      } else {
        context.stdout('Spec: ' + item.specId);
        context.stdout('Status: ' + item.status);
        context.stdout('Workspace: ' + item.workspaceId);
        if (item.status === 'available') {
          context.stdout('Manifest: ' + item.specification.relativeManifestPath);
        }
      }
    });
  specs.addCommand(
    createBranchCommand({ cwd: context.cwd, stdout: context.stdout, stderr: stderrOf(context) }),
  );
  specs.addCommand(
    createDocumentsCommand({
      cwd: context.cwd,
      stdout: context.stdout,
      stderr: context.stderr ?? (() => undefined),
      ...(context.readStdin ? { readStdin: context.readStdin } : {}),
      ...(context.api ? { api: context.api } : {}),
      ...(context.broker ? { broker: context.broker } : {}),
    }),
  );

  return specs;
}

/** `--secured-work <ref>=<sha>`, repeated: the secured work the owner confirms for Close. */
function collectSecuredWork(
  value: string,
  previous: { ref: string; sha: string }[],
): { ref: string; sha: string }[] {
  const at = value.lastIndexOf('=');
  if (at <= 0 || at === value.length - 1) {
    throw new InvalidArgumentError('Expected <ref>=<sha>, as "specs close --preview" names it.');
  }

  return [...previous, { ref: value.slice(0, at), sha: value.slice(at + 1) }];
}

/**
 * Closing the caller's own linked checkout must not invalidate Engine's control workspace. The CLI
 * does not own the Session store, so its Close asks the store's owner record whether an agent can
 * work in a checkout it removes. A Close through a pull request asks the project's Git host itself.
 */
async function engineForClose(cwd: string, projectRoot?: string): Promise<SpecFlowEngine> {
  const selected = await engineAt(cwd, projectRoot);
  const engine = await openSpecFlowEngine({
    cwd: selected.context.project.homeRoot,
    projectRoot: selected.context.project.homeRoot,
  });

  return withClosing(
    withCheckoutQuiescence(engine, sessionStoreCheckoutQuiescence(engine)),
    localClosingPort(engine),
  );
}

interface CliCloseOptions extends CliFileOptions {
  readonly operationId?: string;
  readonly projectRoot?: string;
  readonly preview?: boolean;
  readonly yes?: boolean;
  readonly json?: boolean;
  readonly finishAfterExternalMerge?: boolean;
}

interface CliCreateOptions {
  readonly worktree?: boolean;
  readonly workspaceId?: string;
  readonly baseRef?: string;
  readonly branch?: string;
  readonly integrationTargetWorkspaceId?: string;
}

/** Repeatable option value: each template id once; a repeat is a usage error. */
function collectUnique(value: string, previous: string[]): string[] {
  if (previous.includes(value)) {
    throw new InvalidArgumentError(`--with ${value} was given more than once.`);
  }

  return [...previous, value];
}

function validateCreateOptions(options: CliCreateOptions): void {
  if (options.worktree && options.workspaceId) {
    throw new Error('Choose either --worktree or --workspace-id.');
  }

  if (
    !options.worktree &&
    (options.baseRef || options.branch || options.integrationTargetWorkspaceId)
  ) {
    throw new Error(
      '--base-ref, --branch and --integration-target-workspace-id require --worktree.',
    );
  }
}

function resolveCliCreateTarget(
  engine: SpecFlowEngine,
  options: CliCreateOptions,
): CreateSpecificationRequest['target'] {
  if (options.worktree) {
    return {
      kind: 'new-worktree',
      ...(options.baseRef !== undefined ? { baseRef: options.baseRef } : {}),
      ...(options.branch !== undefined ? { branch: options.branch } : {}),
      ...(options.integrationTargetWorkspaceId !== undefined
        ? { integrationTargetWorkspaceId: options.integrationTargetWorkspaceId }
        : {}),
    };
  }

  return { kind: 'existing', workspaceId: options.workspaceId ?? engine.workspace.workspaceId };
}
