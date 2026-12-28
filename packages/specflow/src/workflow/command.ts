import { randomUUID } from 'node:crypto';

import {
  agentInterruptFactsOf,
  confirmAgentResult,
  interruptAgentAttempt,
  dropSecuredWork,
  listSecuredWork,
  restoreSecuredWork,
  engineAgentContextSource,
  finishStep,
  inspectActions,
  readStepContext,
  openAgentAttempts,
  reevaluateWait,
  rejectAgentResult,
  resolveSpecification,
  retryAgentAttemptCommit,
  returnDuringAgentAttempt,
  startSpecificationExecution,
  startTaskExecution,
  takeOverAgentAttempt,
  withdrawSavedAnswer,
  type FinishStepInput,
  type TaskDecision,
  type TaskProposal,
  WorkflowError,
  type WorkflowSubject,
} from '@nevo/specflow-engine';
import { readAutomation, readCurrentAgentBrief } from '@nevo/specflow-runtime';
import type { FindingEntry } from '@nevo/specflow-contracts/documents';
import { namesArtifactHandOver } from '@nevo/specflow-contracts/sessions';
import { Command, Option } from 'commander';

import type { AgentBrokerTransport, BrokerOperation } from '../agent-broker/client';
import { runBrokeredWrite } from '../agent-broker/routing';
import { readContentInput } from '../documents/content-input';
import { turnScope } from '../agent-broker/turn-scope';
import { ReportedFailure } from '../exit-code';
import {
  reportingWorkflowRefusals,
  runExecution,
  type ExecutionOutput,
  type ExecutionSession,
} from '../execution-session';
import { localOwner } from '../local-actor';
import { projectDocumentLookup } from '../project-document-lookup';
import { parsePositiveInt, readStructuredFile } from '../structured-input';
import { addFindingsCommands } from './findings';
import {
  actionLines,
  confirmLines,
  securedWorkLines,
  contextLines,
  finishLines,
  openNotesLeftLines,
  interruptFactLines,
  interruptLines,
  previousLines,
  proposalLines,
  rejectLines,
  retryCommitLines,
  returnLines,
  startLines,
  takeOverLines,
  withdrawLines,
} from './present';

export interface WorkflowCommandContext extends ExecutionOutput {
  readonly cwd: string;
  /** The OS user behind the owner actor; the installed user unless a test supplies one. */
  readonly osUser?: string;
  /**
   * Inside an agent Turn: the Runtime's broker, to which `finish` sends the attempt's finish
   * proposal (recorded, applied once the Turn ended; the Engine is never opened for writing).
   */
  readonly broker?: AgentBrokerTransport;
}

interface CommonOptions {
  readonly task?: string;
  readonly projectRoot?: string;
  readonly json?: boolean;
}

/**
 * `nevo-specflow workflow ...`: the manual execution of a Specification or a Task, offline, through
 * the same Engine use cases as the Runtime. `<spec-id>` alone names the Specification's own run;
 * `--task <task-id>` names the run of one of its Tasks.
 *
 * The actor is always the local owner (`local:<os-user>`, `trust: local`, class `human`), built by
 * the CLI: there is no option for an actor or an executor class, and `trust: local` is not proof
 * of a human. Exit codes: 0 success; 1 a refusal (`CODE: message` on stderr) or another failure;
 * 2 a usage error.
 */
export function createWorkflowCommand(context: WorkflowCommandContext): Command {
  const owner = () => localOwner(context.osUser);
  const workflow = new Command('workflow').description(
    'Inspect and drive the manual execution of a Specification or Task (offline, through the Engine)',
  );

  const common = (command: Command): Command =>
    command
      .argument('<spec-id>', 'Specification UUID')
      .option(
        '--task <task-id>',
        'Act on this Task of the Specification instead of the Specification',
      )
      .option('--project-root <path>', 'Require this verified Project Home root')
      .option('--json', 'Print the result as JSON');

  const subjectOf = (specId: string, options: CommonOptions): WorkflowSubject =>
    options.task === undefined
      ? { kind: 'specification', specId }
      : { kind: 'task', specId, taskId: options.task };

  /** The finish input of `workflow finish`, with its files read (the owner's and an agent's). */
  const finishInputOf = async (options: {
    readonly result?: string;
    readonly feedback?: string;
    readonly feedbackFile?: string;
    readonly artifact: string[];
    readonly findingsFile?: string;
    readonly tasksFile?: string;
    readonly taskDecisionsFile?: string;
  }): Promise<FinishStepInput['input']> => ({
    ...(options.result !== undefined ? { result: options.result } : {}),
    ...(options.feedback !== undefined ? { feedback: options.feedback } : {}),
    ...(options.feedbackFile !== undefined
      ? {
          // Trimmed as the Engine stores it, so a file's last newline never counts to the limit.
          feedback: (await readContentInput({ contentFile: options.feedbackFile }, context)).trim(),
        }
      : {}),
    ...(options.artifact.length > 0 ? { artifacts: options.artifact } : {}),
    ...(options.findingsFile !== undefined
      ? {
          findings: (await readStructuredFile(
            context.cwd,
            options.findingsFile,
            '--findings-file',
            context.stderr,
          )) as FindingEntry[],
        }
      : {}),
    ...(options.tasksFile !== undefined
      ? {
          tasks: (await readStructuredFile(
            context.cwd,
            options.tasksFile,
            '--tasks-file',
            context.stderr,
          )) as TaskProposal[],
        }
      : {}),
    ...(options.taskDecisionsFile !== undefined
      ? {
          taskDecisions: (await readStructuredFile(
            context.cwd,
            options.taskDecisionsFile,
            '--task-decisions-file',
            context.stderr,
          )) as TaskDecision[],
        }
      : {}),
  });

  /** An artifact belongs to a Session, so only the agent of one hands it over; here it would stay text. */
  const assertHandsNothingOver = (
    options: CommonOptions & { readonly artifact: readonly string[] },
  ): Promise<void> =>
    reportingWorkflowRefusals(context, options.json, () =>
      options.artifact.some(namesArtifactHandOver)
        ? Promise.reject(
            new WorkflowError(
              'WORKFLOW_INPUT_INVALID',
              'Only an agent hands an artifact over, in its Turn. Add the file with `specs documents add` and name its path here. Nothing was written.',
            ),
          )
        : Promise.resolve(),
    );

  const run = (
    options: CommonOptions,
    kind: 'read' | 'change',
    body: (session: ExecutionSession) => Promise<void>,
  ): Promise<void> => runExecution(context, options, kind, body);

  const emit = (options: CommonOptions, json: unknown, lines: readonly string[]): void => {
    if (options.json) {
      context.stdout(JSON.stringify(json));
    } else {
      for (const line of lines) {
        context.stdout(line);
      }
    }
  };

  common(
    workflow
      .command('actions')
      .description('Show where the run stands and the actions the owner may take now (read-only)'),
  ).action(async (specId: string, options: CommonOptions) => {
    await run(options, 'read', async ({ engine, workflow: dependencies }) => {
      const subject = subjectOf(specId, options);
      const projection = await inspectActions(dependencies, subject);
      // The interrupt of the active agent attempt, or the attempt interrupted (ADR 0036).
      const interrupt = await agentInterruptFactsOf(await openAgentAttempts(engine), subject);
      emit(options, interrupt ? { ...projection, interrupt } : projection, [
        ...actionLines(
          projection,
          context.broker ? { kind: 'agent', scope: await turnScope(context.broker) } : undefined,
        ),
        ...(interrupt ? interruptFactLines(subject, interrupt) : []),
      ]);
    });
  });

  common(
    workflow
      .command('context')
      .description(
        'Show what the active attempt works from: the handoff from the previous step, the earlier work (handoffs a gate passed on, the previous attempt of the step, what the dependencies of the Task delivered, with commits), documents, document types and the Task context as references with digests (read-only)',
      ),
  ).action(async (specId: string, options: CommonOptions) => {
    await run(options, 'read', async ({ engine, workflow: dependencies }) => {
      const result = await readStepContext(
        dependencies,
        engineAgentContextSource(engine),
        subjectOf(specId, options),
      );
      emit(options, result, contextLines(result));
    });
  });

  common(
    workflow
      .command('brief')
      .description(
        "Print the full brief of the current Turn of the active agent attempt, every section included: the agent's read when its conversation no longer holds a section an incremental brief left out as delivered earlier (read-only)",
      ),
  ).action(async (specId: string, options: CommonOptions) => {
    await run(options, 'read', async ({ engine }) => {
      const text = await readCurrentAgentBrief({
        attempts: await openAgentAttempts(engine, {
          projectDocument: projectDocumentLookup(),
          // The brief asks the owner directly unless automation runs the Task.
          decisionAutomation: async (id) => ({
            ...(await readAutomation(engine.context.project.stateRoot, id)),
            tries: new Map(),
          }),
        }),
        subject: subjectOf(specId, options),
        projectConfigPath: engine.context.project.projectConfigPath,
        localConfigPath: engine.context.project.localConfigPath,
      });
      if (options.json) {
        context.stdout(JSON.stringify({ text }));
      } else {
        context.stdout(text.trimEnd());
      }
    });
  });

  workflow
    .command('previous')
    .description(
      'Inside an agent Turn that continues interrupted work: read the conversation of the interrupted attempt it continues, newest first and bounded (tool work by name and state only). Served by the Runtime; outside an agent Turn, read it in the Session view (read-only)',
    )
    .argument('<spec-id>', 'Specification UUID')
    .option('--task <task-id>', 'The Task subject of the attempt')
    .option(
      '--attempt <agent-attempt-id>',
      'One of the interrupted attempts this attempt continues (default: the one just before it)',
    )
    .option('--before <cursor>', 'The cursor of an earlier page: read the next older page')
    .option('--json', 'Print the page as JSON')
    .action(
      async (
        specId: string,
        options: { task?: string; attempt?: string; before?: string; json?: boolean },
      ) => {
        if (context.broker === undefined) {
          const message =
            'workflow previous runs only inside an agent Turn that continues interrupted work; read the previous conversation in the Session view.';
          context.stderr(`AGENT_TURN_REQUIRED: ${message}`);
          if (options.json) {
            context.stdout(JSON.stringify({ error: { code: 'AGENT_TURN_REQUIRED', message } }));
          }

          throw new ReportedFailure(message, 1);
        }

        const command = `nevo-specflow workflow previous ${specId}${options.task !== undefined ? ` --task ${options.task}` : ''}`;
        await runBrokeredWrite(
          context,
          context.broker,
          options,
          {
            name: 'workflow.previous',
            specId,
            ...(options.task !== undefined ? { taskId: options.task } : {}),
            ...(options.attempt !== undefined ? { agentAttemptId: options.attempt } : {}),
            ...(options.before !== undefined ? { before: options.before } : {}),
          },
          (value) =>
            value.operation === 'workflow.previous'
              ? previousLines(value.result, command)
              : [`Unexpected broker answer: ${value.operation}.`],
        );
      },
    );

  common(
    workflow
      .command('start')
      .description(
        'Start (or resume) the next step as the owner; the first start pins the workflow',
      )
      .option(
        '--expected-workflow-revision <revision>',
        'Task first start: the workflow revision shown by "workflow actions"; a different one is refused',
      ),
  ).action(
    async (
      specId: string,
      options: CommonOptions & { expectedWorkflowRevision?: string },
      command: Command,
    ) => {
      if (options.task === undefined && options.expectedWorkflowRevision !== undefined) {
        command.error('--expected-workflow-revision applies to a Task start (--task).');
      }

      await run(options, 'change', async ({ engine, workflow: dependencies }) => {
        const actor = owner();
        const result =
          options.task !== undefined
            ? await startTaskExecution(dependencies, {
                specId,
                taskId: options.task,
                actor,
                ...(options.expectedWorkflowRevision !== undefined
                  ? { expectedWorkflowRevision: options.expectedWorkflowRevision }
                  : {}),
              })
            : await startSpecificationExecution(dependencies, {
                specId,
                archetype: await archetypeOf(engine, specId),
                actor,
              });
        emit(options, result, startLines(result));
      });
    },
  );

  common(
    workflow
      .command('finish')
      .description('Finish the active attempt of the owner with a result and what it hands over')
      .requiredOption('--step <step-id>', 'The step you worked on')
      .requiredOption(
        '--attempt <number>',
        'The attempt you worked on (see "workflow actions"); a stale one is refused',
        parsePositiveInt,
      )
      .option('--result <result>', 'The result the step finishes with (see "workflow actions")')
      .addOption(
        new Option(
          '--feedback <text>',
          'Feedback handed to the next step; required by some transitions',
        ).conflicts('feedbackFile'),
      )
      .option(
        '--feedback-file <path>',
        'The feedback, read from this file (for a long one); the same limits as --feedback',
      )
      .option(
        '--findings-file <path>',
        'Findings of this finish: a YAML/JSON list. A new finding has place (one line), severity (blocking or minor) and text. A change names the id of a finding and exactly one of verified, rejected, still-open (the step that raised it), addressed, disputed (any other step) or risk-accepted (the owner only) with its reason, for example [{"id": "F2", "addressed": "The guard covers it now."}]. One bad entry refuses the finish',
      )
      .option(
        '--artifact <ref>',
        'What the step hands over (repeatable): a reference kept in its result as you write it; or, inside an agent Turn, an artifact that becomes a document: <artifact-id>@<version>=<path>[:<type>]. The path is relative to the folder of the Specification or Task. A new document needs the type; leave it out to replace a registered one',
        collect,
        [] as string[],
      )
      .option(
        '--tasks-file <path>',
        'A step that produces Tasks: YAML/JSON list of the complete draft Tasks. A Task only this list creates gets just its generated task.md, which a step requiring written or accepted task.md (see "workflow start") refuses: an agent planner creates the draft first (tasks create --content-file) and lists it; an owner adds Tasks by hand (tasks create) and leaves them out of this list',
      )
      .option(
        '--task-decisions-file <path>',
        'A Specification step: YAML/JSON list of Task status decisions, one entry per Task: taskId, status (ready, on-hold or cancelled) and an optional reason, for example [{"taskId": "create-adapter", "status": "ready", "reason": "Its question is answered."}]. The owner confirms those an agent proposes',
      )
      .option(
        '--changed <path>',
        'Inside an agent Turn, optional: a file you changed outside SpecFlow, checkout-relative ' +
          '(repeatable); the list must equal the changed files. Without it SpecFlow takes the ' +
          'changed files it detects',
        collect,
        [] as string[],
      )
      .addOption(
        new Option(
          '--no-changes',
          'Inside an agent Turn, optional: declare that you changed no file outside SpecFlow; ' +
            'refused if one changed',
        ).conflicts('changed'),
      )
      .addOption(
        new Option(
          '--work <work>',
          'Inside an agent Turn, an escalating result only: what you propose for your uncommitted ' +
            'work (commit as work in progress, set it aside, or discard it). Applied without the ' +
            'owner only when the workflow delegates it; otherwise the owner decides, starting from it. ' +
            'Discard is never implicit',
        ).choices(['commit', 'set-aside', 'discard']),
      )
      .addHelpText(
        'after',
        `
An escalating result suspends the Task and escalates to its Specification; it is taken only when named.
With changed files, --work proposes what happens to them:
  commit     committed as work in progress (what you propose without --work)
  set-aside  secured on a private ref and removed from the checkout; the owner restores or drops it
  discard    the same, but meant to be dropped; deleted for good when the Specification closes
The owner confirms or changes the proposal, or rejects it: then the same attempt continues with the
owner's reason. A choice the workflow delegates is applied without the owner; one that cannot be
carried out (for example a file Git cannot secure exactly) waits for the owner instead.`,
      ),
  ).action(
    async (
      specId: string,
      options: CommonOptions & {
        step: string;
        attempt: number;
        result?: string;
        feedback?: string;
        feedbackFile?: string;
        artifact: string[];
        findingsFile?: string;
        tasksFile?: string;
        taskDecisionsFile?: string;
        changed: string[];
        /** `false` with `--no-changes`. */
        changes: boolean;
        work?: 'commit' | 'set-aside' | 'discard';
      },
    ) => {
      if (context.broker !== undefined) {
        const input = await finishInputOf(options);
        await runBrokeredWrite(
          context,
          context.broker,
          options,
          {
            ...input,
            name: 'workflow.finish',
            specId,
            ...(options.task !== undefined ? { taskId: options.task } : {}),
            step: options.step,
            stepAttempt: options.attempt,
            // Absent: SpecFlow takes the changed files it detects; `--no-changes` declares none.
            ...(options.changed.length > 0
              ? { changes: { paths: options.changed } }
              : !options.changes
                ? { changes: { paths: [] } }
                : {}),
            ...(options.work !== undefined ? { work: options.work } : {}),
          } as BrokerOperation,
          (value) =>
            value.operation === 'workflow.finish'
              ? proposalLines(value.result)
              : [`Unexpected broker answer: ${value.operation}.`],
        );

        return;
      }

      await assertHandsNothingOver(options);
      const input = await finishInputOf(options);
      await run(options, 'change', async ({ workflow: dependencies }) => {
        if (options.changed.length > 0 || !options.changes || options.work !== undefined) {
          throw new WorkflowError(
            'WORKFLOW_INPUT_INVALID',
            '--changed, --no-changes and --work are for an agent finish proposal inside an agent Turn.',
          );
        }

        const result = await finishStep(dependencies, {
          subject: subjectOf(specId, options),
          step: options.step,
          attempt: options.attempt,
          input,
          actor: owner(),
        });
        emit(options, result, finishLines(result));
      });
    },
  );

  common(
    workflow
      .command('return')
      .description('Send the run back to an earlier step it already reached ("back to the table")')
      .requiredOption('--step <step-id>', 'The declared return target (see "workflow actions")')
      .option('--reason <text>', 'Why; handed to the step as feedback, required by some returns'),
  ).action(async (specId: string, options: CommonOptions & { step: string; reason?: string }) => {
    await run(options, 'change', async ({ engine }) => {
      // During an agent attempt whose Turn may still run, the return is recorded and applies once
      // the agent's process stopped (D19); offline, nothing stops it: the owner stops it.
      const result = await returnDuringAgentAttempt(await openAgentAttempts(engine), {
        subject: subjectOf(specId, options),
        step: options.step,
        ...(options.reason !== undefined ? { feedback: options.reason } : {}),
        actor: owner(),
      });
      emit(options, result, returnLines(result));
    });
  });

  common(
    workflow
      .command('retry-commit')
      // A set-aside's or discard's snapshot (ADR 0037) waits before the commit: the same retry
      // runs it.
      .alias('retry-set-aside')
      .alias('retry-discard')
      .description(
        "Retry the commit of a finished agent attempt that failed or an interruption left pending (one commit of the attempt's own files), or the commit of a confirmation an interruption left undone; as retry-set-aside or retry-discard, the set-aside or discard of its work that failed or is pending",
      )
      .requiredOption('--step <step-id>', 'The step the agent finished (see "workflow actions")')
      .requiredOption(
        '--attempt <number>',
        'The attempt whose commit failed or is pending',
        parsePositiveInt,
      ),
  ).action(async (specId: string, options: CommonOptions & { step: string; attempt: number }) => {
    await run(options, 'change', async ({ engine }) => {
      const subject = subjectOf(specId, options);
      const result = await retryAgentAttemptCommit(await openAgentAttempts(engine), {
        subject,
        step: options.step,
        attempt: options.attempt,
        actor: owner(),
      });
      emit(options, result, retryCommitLines(subject, options.step, options.attempt, result));
    });
  });

  common(
    workflow
      .command('take-over')
      .description(
        "Take over a stopped agent attempt and go on yourself; the agent's changes stay uncommitted",
      )
      .requiredOption('--step <step-id>', 'The step the agent works on (see "workflow actions")')
      .requiredOption('--attempt <number>', "The agent's attempt", parsePositiveInt),
  ).action(async (specId: string, options: CommonOptions & { step: string; attempt: number }) => {
    await run(options, 'change', async ({ engine }) => {
      const result = await takeOverAgentAttempt(await openAgentAttempts(engine), {
        subject: subjectOf(specId, options),
        step: options.step,
        attempt: options.attempt,
        actor: owner(),
      });
      emit(options, result, takeOverLines(result));
    });
  });

  common(
    workflow
      .command('interrupt')
      .description(
        "Interrupt a stopped agent attempt so that the step's next attempt continues its work: the attempt ends, and its work is committed as work in progress under its own attribution",
      )
      .requiredOption('--step <step-id>', 'The step the agent works on (see "workflow actions")')
      .requiredOption('--attempt <number>', "The agent's attempt", parsePositiveInt)
      .addOption(
        new Option(
          '--work <work>',
          "commit: the attempt left work, committed as work in progress; set-aside or discard: its files are secured on a private ref and cleaned from the checkout (SpecFlow's documents are committed; Restore brings the files back); none: it left nothing of its own",
        )
          .choices(['none', 'commit', 'set-aside', 'discard'])
          .makeOptionMandatory(),
      )
      .option('--yes', 'Confirm --work discard')
      .requiredOption(
        '--interrupts-digest <sha256>',
        'The digest "workflow actions" shows with the interrupt: you interrupt exactly what you read',
      )
      .option(
        '--request-id <uuid>',
        'Repeat an earlier interrupt (idempotency key); new by default',
      ),
  ).action(
    async (
      specId: string,
      options: CommonOptions & {
        step: string;
        attempt: number;
        work: 'none' | 'commit' | 'set-aside' | 'discard';
        interruptsDigest: string;
        requestId?: string;
        yes?: boolean;
      },
    ) => {
      const requestId = options.requestId ?? randomUUID();
      // Before the Engine is opened, so an interrupt cut short can be repeated with the same id.
      context.stderr(`Request id: ${requestId} (repeat with --request-id ${requestId})`);
      await run(options, 'change', async ({ engine }) => {
        const result = await interruptAgentAttempt(await openAgentAttempts(engine), {
          subject: subjectOf(specId, options),
          step: options.step,
          attempt: options.attempt,
          work: options.work,
          ...(options.yes === true ? { confirmDestructive: true } : {}),
          interruptsDigest: options.interruptsDigest,
          requestId,
          actor: owner(),
        });
        emit(options, result, interruptLines(result));
      });
    },
  );

  common(
    workflow
      .command('confirm')
      .description(
        "Confirm an agent's result that waits for you: its transition and effects apply as yours, then the owner's commit; a held suspension commits the agent's work as work in progress and suspends the step. While another agent works in the checkout, your answer is saved and applied after it",
      )
      .requiredOption('--step <step-id>', 'The step the agent finished (see "workflow actions")')
      .requiredOption('--attempt <number>', 'The attempt whose result waits', parsePositiveInt)
      .requiredOption(
        '--confirms-digest <sha256>',
        'The digest "workflow actions" shows with the result: Confirm applies exactly what you read',
      )
      .addOption(
        new Option(
          '--work <work>',
          'A held suspension only: commit its work as work in progress, set it aside or discard it: its files are secured on a private ref and cleaned from the checkout (Restore brings them back). Default: what the agent proposed ("workflow actions" shows it), else commit',
        ).choices(['commit', 'set-aside', 'discard']),
      )
      .option('--yes', 'Confirm --work discard')
      .option('--request-id <uuid>', 'Repeat an earlier confirm (idempotency key); new by default'),
  ).action(
    async (
      specId: string,
      options: CommonOptions & {
        step: string;
        attempt: number;
        confirmsDigest: string;
        work?: 'commit' | 'set-aside' | 'discard';
        yes?: boolean;
        requestId?: string;
      },
    ) => {
      const requestId = options.requestId ?? randomUUID();
      // Before the Engine is opened, so an interrupted confirm can be repeated with the same id.
      context.stderr(`Request id: ${requestId} (repeat with --request-id ${requestId})`);
      await run(options, 'change', async ({ engine }) => {
        const result = await confirmAgentResult(await openAgentAttempts(engine), {
          subject: subjectOf(specId, options),
          step: options.step,
          attempt: options.attempt,
          confirmsDigest: options.confirmsDigest,
          ...(options.work !== undefined ? { work: options.work } : {}),
          ...(options.yes === true ? { confirmDestructive: true } : {}),
          requestId,
          actor: owner(),
        });
        emit(options, result, confirmLines(result));
      });
    },
  );

  common(
    workflow
      .command('reject')
      .description(
        "Reject an agent's result that waits for you: the step is ready again with your feedback; a held suspension's attempt continues with it instead. While another agent works in the checkout, your answer is saved and applied after it",
      )
      .requiredOption('--step <step-id>', 'The step the agent finished (see "workflow actions")')
      .requiredOption('--attempt <number>', 'The attempt whose result waits', parsePositiveInt)
      .requiredOption('--feedback <text>', 'What should change; the next attempt reads it first')
      .option(
        '--rejects-digest <digest>',
        'A held suspension only: its digest as "workflow actions" shows it',
      )
      .option('--request-id <uuid>', 'Repeat an earlier reject (idempotency key); new by default'),
  ).action(
    async (
      specId: string,
      options: CommonOptions & {
        step: string;
        attempt: number;
        feedback: string;
        rejectsDigest?: string;
        requestId?: string;
      },
    ) => {
      const requestId = options.requestId ?? randomUUID();
      context.stderr(`Request id: ${requestId} (repeat with --request-id ${requestId})`);
      await run(options, 'change', async ({ engine }) => {
        const result = await rejectAgentResult(await openAgentAttempts(engine), {
          subject: subjectOf(specId, options),
          step: options.step,
          attempt: options.attempt,
          feedback: options.feedback,
          ...(options.rejectsDigest !== undefined ? { rejectsDigest: options.rejectsDigest } : {}),
          requestId,
          actor: owner(),
        });
        emit(options, result, rejectLines(result));
      });
    },
  );

  common(
    workflow
      .command('withdraw-answer')
      .description(
        "Take back your Confirm or Reject of an agent's result while it is saved: given while another agent works in the checkout, it is applied after that agent; the result waits for you again",
      )
      .requiredOption('--step <step-id>', 'The step the agent finished (see "workflow actions")')
      .requiredOption(
        '--attempt <number>',
        'The attempt whose result you answered',
        parsePositiveInt,
      )
      .requiredOption(
        '--request-id <uuid>',
        'The answer to take back, as "workflow actions" shows it',
      ),
  ).action(
    async (
      specId: string,
      options: CommonOptions & { step: string; attempt: number; requestId: string },
    ) => {
      await run(options, 'change', async ({ engine }) => {
        const result = await withdrawSavedAnswer(await openAgentAttempts(engine), {
          subject: subjectOf(specId, options),
          step: options.step,
          attempt: options.attempt,
          requestId: options.requestId,
          actor: owner(),
        });
        emit(options, result, withdrawLines(result));
      });
    },
  );

  workflow
    .command('reevaluate-wait')
    .description('End a Specification wait when all its Tasks are closed')
    .argument('<spec-id>', 'Specification UUID')
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option('--json', 'Print the result as JSON')
    .requiredOption('--step <step-id>', 'The wait step shown in workflow actions')
    .requiredOption(
      '--attempt <number>',
      'The wait attempt shown in workflow actions',
      parsePositiveInt,
    )
    .action(async (specId: string, options: CommonOptions & { step: string; attempt: number }) => {
      await run(options, 'change', async ({ workflow: dependencies }) => {
        const result = await reevaluateWait(dependencies, {
          specId,
          step: options.step,
          attempt: options.attempt,
          actor: owner(),
        });
        emit(options, result, [
          `Wait "${result.step}" attempt ${result.attempt}: ${result.status}`,
          ...openNotesLeftLines(result),
        ]);
      });
    });

  addFindingsCommands(workflow, { common, run, emit, subjectOf, owner });

  // The agents' set-aside and discarded work (ADR 0037): list it, Restore it at the next start of its step, or
  // Drop it. Only the owner restores or drops.
  const work = workflow
    .command('work')
    .description(
      "The agents' set-aside and discarded work of a Specification or Task: list, restore, drop",
    );

  common(
    work
      .command('list')
      .description(
        "List the agents' set-aside and discarded work, with whether Restore can apply now",
      ),
  ).action(async (specId: string, options: CommonOptions) => {
    await run(options, 'read', async ({ engine }) => {
      const subject = subjectOf(specId, options);
      const items = (await listSecuredWork(await openAgentAttempts(engine), specId)).filter(
        (entry) =>
          subject.kind === 'specification' ||
          (entry.subject.kind === 'task' && entry.subject.taskId === subject.taskId),
      );
      emit(options, { items }, securedWorkLines(items));
    });
  });

  common(
    work
      .command('restore')
      .description(
        'Restore set-aside or discarded work: its files come back at the next start of its step, before the agent runs (refused rather than merged when a file of it changed since)',
      )
      .requiredOption(
        '--attempt-id <uuid>',
        'The attempt whose set-aside or discarded work it is (see "work list")',
      ),
  ).action(async (specId: string, options: CommonOptions & { attemptId: string }) => {
    await run(options, 'change', async ({ engine }) => {
      const result = await restoreSecuredWork(await openAgentAttempts(engine), {
        specId,
        ...subjectFilter(subjectOf(specId, options)),
        attemptId: options.attemptId,
        actor: owner(),
      });
      emit(options, result, [
        `${result.replayed ? 'Already marked' : 'Marked'}: the work of ${options.attemptId} comes back at the next start of ${result.step} (${result.tier === 'A' ? 'onto the same commit' : 'onto a later commit that left its files unchanged'})`,
      ]);
    });
  });

  common(
    work
      .command('drop')
      .description(
        'Drop set-aside or discarded work: it is deleted and cannot be restored any more',
      )
      .requiredOption(
        '--attempt-id <uuid>',
        'The attempt whose set-aside or discarded work it is (see "work list")',
      )
      .option('--yes', 'Confirm the drop'),
  ).action(
    async (specId: string, options: CommonOptions & { attemptId: string; yes?: boolean }) => {
      await run(options, 'change', async ({ engine }) => {
        const result = await dropSecuredWork(await openAgentAttempts(engine), {
          specId,
          ...subjectFilter(subjectOf(specId, options)),
          attemptId: options.attemptId,
          actor: owner(),
          ...(options.yes === true ? { confirmDestructive: true } : {}),
        });
        emit(options, result, [`Dropped: the secured work of ${result.attemptId} (${result.sha})`]);
      });
    },
  );

  return workflow;
}

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

/** The archetype whose execution binding starts the Specification run. */
async function archetypeOf(
  engine: Parameters<typeof resolveSpecification>[0],
  specId: string,
): Promise<string> {
  const found = await resolveSpecification(engine, specId);
  if (found.status !== 'available') {
    throw new WorkflowError(
      'WORKFLOW_SUBJECT_NOT_FOUND',
      `The Specification "${specId}" is not available in a registered checkout (${found.status}).`,
    );
  }

  return found.specification.archetype.id;
}

/** `--task`: the work must be that Task's; without it, any subject of the Specification. */
function subjectFilter(subject: WorkflowSubject): { readonly subject?: WorkflowSubject } {
  return subject.kind === 'task' ? { subject } : {};
}
