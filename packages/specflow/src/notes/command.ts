import { randomUUID } from 'node:crypto';

import {
  AGENT_COMMANDS,
  AGENT_DECISION_REQUEST_INSTRUCTIONS,
  AGENT_NOTE_COMMANDS,
  AGENT_NOTE_DECISION_ANSWERS,
  AGENT_NOTE_RESOLUTIONS,
  AGENT_NOTES_HANDLING_INSTRUCTIONS,
  type AgentNoteChange,
  type AgentNoteDecisionAnswer,
  type AgentNoteKind,
  type AgentNoteRecommendation,
  type AgentNoteRef,
  type AgentNoteResolution,
} from '@nevo/specflow-contracts/documents';
import {
  addAgentNote,
  changeAgentNote,
  changeAgentNotes,
  listAgentNotes,
  ownerNoteEventId,
  ownerNoteId,
  readAgentNote,
} from '@nevo/specflow-engine';
import type { ChangeAgentNotesBody } from '@nevo/specflow-contracts/notes';
import { Command, InvalidArgumentError, Option } from 'commander';

import type { AgentBrokerTransport, BrokerOperation } from '../agent-broker/client';
import { refuse, runBrokeredWrite } from '../agent-broker/routing';
import { commitLine } from '../documents/present';
import { readContentInput } from '../documents/content-input';
import { runExecution, type ExecutionOutput } from '../execution-session';
import { ReportedFailure } from '../exit-code';
import { localOwner } from '../local-actor';
import { postActionLines } from '../workflow/present';
import { noteChangeLines, noteLines, noteListLines } from './present';
import { collectRef } from './ref-input';

export interface NotesCommandContext extends ExecutionOutput {
  readonly cwd: string;
  /** Reads all of standard input (`--stdin`). */
  readonly readStdin?: () => Promise<string>;
  /** Inside an agent Turn: the Runtime's broker, to which `add` sends the note. */
  readonly broker?: AgentBrokerTransport;
}

interface CommonOptions {
  readonly projectRoot?: string;
  readonly json?: boolean;
}

interface ChangeOptions extends CommonOptions {
  readonly reason?: string;
  readonly reasonFile?: string;
  /** The owner's request id (outside an agent Turn): the same id again is the same change. */
  readonly requestId?: string;
}

interface RecommendationOptions {
  readonly recommend?: string;
  readonly because?: string;
  /** False with `--no-recommendation`. */
  readonly recommendation?: boolean;
  readonly recommendReturn?: string;
}

const noRecommendation = () =>
  new Option('--no-recommendation', 'Say that you recommend nothing').conflicts([
    'recommend',
    'because',
    'recommendReturn',
  ]);

/** What the agent recommends; the Engine says when a request lacks it. */
function recommendationOf(
  { recommend, because, recommendation, recommendReturn }: RecommendationOptions,
  command: Command,
): { recommendation?: AgentNoteRecommendation; recommendedReturn?: string } {
  if ((recommend === undefined) !== (because === undefined)) {
    command.error('Give --recommend and --because together: what you recommend and why.');
  }

  return {
    ...(recommend !== undefined && because !== undefined
      ? { recommendation: { text: recommend, reason: because } }
      : recommendation === false
        ? { recommendation: 'none' as const }
        : {}),
    ...(recommendReturn !== undefined ? { recommendedReturn: recommendReturn } : {}),
  };
}

/**
 * What `nevo-specflow notes --help` tells an agent, after the command list: the guidance an agent of
 * a Session's ad-hoc Turn has (it gets no brief), with the same owner instructions and command forms
 * an agent attempt's brief shows ("Handling agent notes").
 */
export function agentNotesHelp(): string {
  const forms = ['notes add', ...AGENT_NOTE_COMMANDS].flatMap((path) => {
    const entry = AGENT_COMMANDS[path];

    return entry?.form
      ? [`  nevo-specflow ${entry.form({ specId: '<spec-id>' })}`, `      ${entry.purpose ?? ''}`]
      : [];
  });

  return [
    '',
    'For agents working on a Specification (an agent attempt, or a conversation in a Session of the Specification):',
    'An observation for the owner (a defect outside your work, a contradiction in the Specification, an idea) is an agent note: record it with "notes add", never as a document. Before you work, list the open notes with "notes list <spec-id> --status open".',
    AGENT_NOTES_HANDLING_INSTRUCTIONS,
    AGENT_DECISION_REQUEST_INSTRUCTIONS,
    '',
    'The owner (outside an agent Turn) also adds notes ("notes add", --request-id makes a repeat the same note) and decides decision requests: "notes decide <spec-id> <note-id> (--instruction <text> | --instruction-file <file>) [--return <step>]", or "--answer (recommendation | delegated) --request <request-id>". Only the owner gives notes to Tasks ("notes plan <spec-id> <note-id...> --task <task-id>") and postpones them ("notes postpone <spec-id> <note-id...> [--outside]"); both take several notes.',
    '',
    'Commands:',
    ...forms,
  ].join('\n');
}

/**
 * `nevo-specflow notes ...`: the agent notes of a Specification (ADR 0031) and their lifecycle (ADR
 * 0032). `add` records a note: inside an agent Turn through the Runtime's broker (an agent attempt's,
 * or a Specification Session's ad-hoc Turn; the Engine fills its source from the Turn's binding),
 * outside one as the owner (#328 S2). `resolve`, `reject`, `reopen`, `edit` and `escalate` change a
 * note: inside an agent Turn through the broker (the Turn is the author), outside one as the owner
 * (the local OS user) with a local Engine write, committed by the commit policy. `decide` is the
 * owner's only (#328 S2), and so are `plan` and `postpone`, which take several notes at once. `list` and `read` are local reads.
 *
 * Exit codes: 0 success; 1 a refusal (`CODE: message` on stderr) or another failure; 2 a usage error.
 */
export function createNotesCommand(context: NotesCommandContext): Command {
  const notes = new Command('notes')
    .description(
      'Agent notes of a Specification: non-blocking observations for the owner that agents record (not documents), with how they were handled',
    )
    .addHelpText('after', agentNotesHelp());
  const common = (command: Command): Command =>
    command
      .option('--project-root <path>', 'Require this verified Project Home root')
      .option('--json', 'Print the result as JSON');

  common(
    notes
      .command('add')
      .description(
        'Record a non-blocking observation for the owner, or with --decision a decision request (inside an agent Turn: the Turn records it; outside one: the owner)',
      )
      .argument('<spec-id>', 'Specification UUID')
      .addOption(
        new Option('--kind <kind>', 'issue or idea')
          .choices(['issue', 'idea'])
          .makeOptionMandatory(),
      )
      .requiredOption('--title <title>', 'A short title')
      .option('--content-file <path>', 'The body (Markdown), read from this file')
      .option('--stdin', 'The body (Markdown), read from standard input')
      .addOption(
        new Option(
          '--target-task <task-id>',
          'The Task the note is about, one that will still handle it: not cancelled or finished (default: the Specification)',
        ).conflicts('decision'),
      )
      .option(
        '--decision',
        'Record it as a decision request: something only the owner may decide (always about the whole Specification)',
      )
      .option(
        '--recommend-return <step>',
        'With --decision, an agent only: the checkpoint you recommend returning to (workflow actions: decisions.returns)',
      )
      .option('--recommend <text>', 'With --decision, an agent only: what you would decide')
      .option('--because <text>', 'Why you recommend it, in one or two sentences')
      .addOption(noRecommendation())
      .option(
        '--request-id <id>',
        'The owner only: a request id, so the same command again is the same note (default: a new one)',
      )
      .option(
        '--ref <path[:line[-endLine]]>',
        'A checkout-relative file it points at (repeatable)',
        collectRef,
        [] as AgentNoteRef[],
      ),
  ).action(
    async (
      specId: string,
      options: CommonOptions & {
        kind: AgentNoteKind;
        title: string;
        contentFile?: string;
        stdin?: boolean;
        targetTask?: string;
        decision?: boolean;
        requestId?: string;
        ref: AgentNoteRef[];
      } & RecommendationOptions,
      command: Command,
    ) => {
      if ((options.contentFile !== undefined) === (options.stdin === true)) {
        command.error('Give exactly one of --content-file and --stdin.');
      }

      const recommended = recommendationOf(options, command);
      if (Object.keys(recommended).length > 0 && options.decision !== true) {
        command.error('A recommendation belongs to a decision request: add --decision.');
      }

      const body = await readContentInput(options, context);
      const decision = options.decision === true ? recommended : undefined;
      if (context.broker === undefined) {
        await addAsOwner(specId, options, {
          kind: options.kind,
          title: options.title,
          body,
          ...(options.targetTask !== undefined ? { targetTaskId: options.targetTask } : {}),
          refs: options.ref,
          ...(decision !== undefined ? { decision } : {}),
        });

        return;
      }

      if (options.requestId !== undefined) {
        command.error(
          "--request-id is the owner's; inside an agent Turn the broker derives the request id.",
        );
      }

      await runBrokeredWrite(
        context,
        context.broker,
        options,
        {
          name: 'notes.add',
          specId,
          kind: options.kind,
          title: options.title,
          body,
          ...(options.targetTask !== undefined ? { targetTaskId: options.targetTask } : {}),
          ...(options.ref.length > 0 ? { refs: options.ref } : {}),
          ...(decision !== undefined ? { decision } : {}),
        },
        (value) => {
          const result = value.operation === 'notes.add' ? value.result : undefined;

          return [
            decision !== undefined
              ? `${result?.kind === 'replayed' ? 'Already recorded' : 'Recorded'} decision request ${result?.noteId ?? ''}. Finish your step normally: the owner decides it, and the Specification cannot complete until it is settled.`
              : `${result?.kind === 'replayed' ? 'Already recorded' : 'Recorded'} agent note ${result?.noteId ?? ''}. Continue your work; the note changes nothing else.`,
            ...(result?.commit !== undefined ? [`Commit: ${commitLine(result.commit)}`] : []),
          ];
        },
      );
    },
  );

  common(
    notes
      .command('list')
      .description(
        "List a Specification's agent notes, oldest first, with their status (open includes a planned or postponed note, and one whose Task is gone)",
      )
      .argument('<spec-id>', 'Specification UUID')
      .addOption(
        new Option('--status <status>', 'Only the notes in this status')
          .choices(['open', 'done', 'rejected', 'outside', 'all'])
          .default('all'),
      )
      .addOption(
        new Option(
          '--view <view>',
          "Only the open notes that need the owner's attention (attention), or the other open ones: given to Tasks, carried out by a step, or postponed (planned)",
        ).choices(['attention', 'planned']),
      )
      .addOption(
        new Option(
          '--target-task <task-id>',
          'Only the notes about this Task (an open note of a removed, cancelled or finished Task is about the Specification)',
        ).conflicts('specification'),
      )
      .option(
        '--specification',
        'Only the notes about the whole Specification, including open notes of a removed, cancelled or finished Task',
      )
      .addOption(
        new Option(
          '--decision [phase]',
          'Only decision requests: open ones waiting for the owner (awaiting-owner), decided and not carried out (awaiting-execution), or all of them (any, the default)',
        ).choices(['awaiting-owner', 'awaiting-execution', 'any']),
      ),
  ).action(
    async (
      specId: string,
      options: CommonOptions & {
        status: 'open' | 'done' | 'rejected' | 'outside' | 'all';
        view?: 'attention' | 'planned';
        targetTask?: string;
        specification?: boolean;
        decision?: 'awaiting-owner' | 'awaiting-execution' | 'any' | true;
      },
    ) => {
      await runExecution(context, options, 'read', async ({ workflow }) => {
        const decision = options.decision === true ? 'any' : options.decision;
        const found = await listAgentNotes(workflow, specId, {
          status: options.status,
          ...(options.view !== undefined ? { view: options.view } : {}),
          ...(options.targetTask !== undefined ? { targetTaskId: options.targetTask } : {}),
          ...(options.specification ? { scope: 'specification' as const } : {}),
          ...(decision !== undefined ? { decision } : {}),
        });
        const decisions = found.counts.decisions;
        emit(options, found, [
          ...noteListLines(found.notes),
          ...found.unreadable.map((file) => `Cannot read ${file.path}: ${file.reason}`),
          `Open ${String(found.counts.open)} (${String(found.counts.attention)} need the owner, ${String(found.counts.planned)} planned), done ${String(found.counts.done)}, rejected ${String(found.counts.rejected)}, outside this Specification ${String(found.counts.outside)} (all notes).`,
          ...(decisions !== undefined && decisions.awaitingOwner + decisions.awaitingExecution > 0
            ? [
                `Decision requests: ${String(decisions.awaitingOwner)} wait for the owner, ${String(decisions.awaitingExecution)} decided and not carried out.`,
              ]
            : []),
        ]);
      });
    },
  );

  common(
    notes
      .command('read')
      .description('Show one agent note')
      .argument('<spec-id>', 'Specification UUID')
      .argument('<note-id>', 'Note id', (value: string) => {
        if (value.length === 0) {
          throw new InvalidArgumentError('Give a note id.');
        }

        return value;
      }),
  ).action(async (specId: string, noteId: string, options: CommonOptions) => {
    await runExecution(context, options, 'read', async ({ workflow }) => {
      const note = await readAgentNote(workflow, specId, noteId);
      emit(options, { note }, noteLines(note));
    });
  });

  const reasonOptions = (command: Command): Command =>
    command
      .addOption(new Option('--reason <text>', 'Why (required)').conflicts('reasonFile'))
      .option('--reason-file <path>', 'Why, read from this file (for a long reason)')
      .option(
        '--request-id <id>',
        'The owner only: a request id, so the same command again is the same change (default: a new one)',
      );

  common(
    reasonOptions(
      notes
        .command('resolve')
        .description(
          'Record how an open agent note was handled, with what was done, or what was decided and why (it reads open again when the Task it names is removed or cancelled)',
        )
        .argument('<spec-id>', 'Specification UUID')
        .argument('<note-id>', 'Note id')
        .addOption(
          new Option('--as <resolution>', 'How it was handled')
            .choices([...AGENT_NOTE_RESOLUTIONS])
            .makeOptionMandatory(),
        ),
    )
      .option(
        '--task <task-id>',
        'The Task created for it or updated to cover it (task-created, task-updated)',
      )
      .option(
        '--decision <decision-id>',
        "A decision request: the owner's decision you carried out (its id, from notes read); required for an agent once the owner decided",
      )
      .option(
        '--ref <path[:line[-endLine]]>',
        'A checkout-relative file of the fix (repeatable)',
        collectRef,
        [] as AgentNoteRef[],
      ),
  ).action(
    async (
      specId: string,
      noteId: string,
      options: ChangeOptions & {
        as: AgentNoteResolution;
        task?: string;
        decision?: string;
        ref: AgentNoteRef[];
      },
      command: Command,
    ) => {
      const reason = await reasonOf(options, command);
      await runChange(specId, noteId, options, {
        kind: 'resolve',
        resolution: options.as,
        reason,
        ...(options.task !== undefined ? { taskId: options.task } : {}),
        ...(options.ref.length > 0 ? { refs: options.ref } : {}),
        ...(options.decision !== undefined ? { decision: options.decision } : {}),
      });
    },
  );

  common(
    reasonOptions(
      notes
        .command('reject')
        .description('Close an open agent note that is wrong or not worth doing, with the reason')
        .argument('<spec-id>', 'Specification UUID')
        .argument('<note-id>', 'Note id'),
    ).option(
      '--ref <path[:line[-endLine]]>',
      'A checkout-relative file that shows why (repeatable)',
      collectRef,
      [] as AgentNoteRef[],
    ),
  ).action(
    async (
      specId: string,
      noteId: string,
      options: ChangeOptions & { ref: AgentNoteRef[] },
      command: Command,
    ) => {
      const reason = await reasonOf(options, command);
      await runChange(specId, noteId, options, {
        kind: 'reject',
        reason,
        ...(options.ref.length > 0 ? { refs: options.ref } : {}),
      });
    },
  );

  common(
    reasonOptions(
      notes
        .command('reopen')
        .description('Open a resolved or rejected agent note again, with the reason')
        .argument('<spec-id>', 'Specification UUID')
        .argument('<note-id>', 'Note id'),
    ),
  ).action(async (specId: string, noteId: string, options: ChangeOptions, command: Command) => {
    const reason = await reasonOf(options, command);
    await runChange(specId, noteId, options, { kind: 'reopen', reason });
  });

  common(
    notes
      .command('edit')
      .description(
        'Change what an agent note is about (a Task or the whole Specification); it keeps its status, an open note stays open',
      )
      .argument('<spec-id>', 'Specification UUID')
      .argument('<note-id>', 'Note id')
      .addOption(
        new Option(
          '--target-task <task-id>',
          'The Task it is about now, one that will still handle it: not cancelled or finished',
        ).conflicts('specification'),
      )
      .option('--specification', 'It is about the whole Specification now')
      .option('--reason <text>', 'Why (optional)')
      .option(
        '--request-id <id>',
        'The owner only: a request id, so the same command again is the same change (default: a new one)',
      ),
  ).action(
    async (
      specId: string,
      noteId: string,
      options: ChangeOptions & { targetTask?: string; specification?: boolean },
      command: Command,
    ) => {
      if ((options.targetTask !== undefined) === (options.specification === true)) {
        command.error('Give exactly one of --target-task and --specification.');
      }

      await runChange(specId, noteId, options, {
        kind: 'retarget',
        targetTaskId: options.targetTask ?? null,
        ...(options.reason !== undefined ? { reason: options.reason } : {}),
      });
    },
  );

  common(
    reasonOptions(
      notes
        .command('escalate')
        .description(
          'Turn an open agent note into a decision request for the owner, with what is to be decided (it is then about the whole Specification). An agent of the Specification also gives a request the owner decided back this way, with why and the decision (--decision), which is then no longer in force',
        )
        .argument('<spec-id>', 'Specification UUID')
        .argument('<note-id>', 'Note id'),
    )
      .option(
        '--recommend-return <step>',
        'The checkpoint you recommend returning to (workflow actions: decisions.returns)',
      )
      .option('--recommend <text>', 'An agent only: what you would decide')
      .option('--because <text>', 'Why you recommend it, in one or two sentences')
      .addOption(noRecommendation())
      .option(
        '--decision <decision-id>',
        'An agent only: the decision of the owner you give back (its id, from notes read); refused when they decided again',
      ),
  ).action(
    async (
      specId: string,
      noteId: string,
      options: ChangeOptions & RecommendationOptions & { decision?: string },
      command: Command,
    ) => {
      const reason = await reasonOf(options, command);
      await runChange(specId, noteId, options, {
        kind: 'escalate',
        reason,
        ...recommendationOf(options, command),
        ...(options.decision !== undefined ? { decision: options.decision } : {}),
      });
    },
  );

  common(
    notes
      .command('decide')
      .description(
        "The owner's decision on an open note (outside an agent Turn): an instruction, in place or with a return to a checkpoint applied together; or an answer to the request: accept what the agent recommends, or let the agent decide",
      )
      .argument('<spec-id>', 'Specification UUID')
      .argument('<note-id>', 'Note id')
      .addOption(
        new Option('--instruction <text>', 'What is to be done').conflicts('instructionFile'),
      )
      .option('--instruction-file <path>', 'The instruction, read from this file')
      .addOption(
        new Option(
          '--answer <answer>',
          'Instead of an instruction: accept the recommendation as it is, or leave the decision to the agent',
        )
          .choices([...AGENT_NOTE_DECISION_ANSWERS])
          .conflicts(['instruction', 'instructionFile', 'return']),
      )
      .option(
        '--request <request-id>',
        'With --answer: the request you answer (its id, from notes read); refused when a newer one replaced it',
      )
      .option(
        '--return <step>',
        'Return the Specification to this checkpoint with the decision (workflow actions: decisions.returns)',
      )
      .option('--request-id <id>', 'A request id, so the same command again is the same decision'),
  ).action(
    async (
      specId: string,
      noteId: string,
      options: ChangeOptions & {
        instruction?: string;
        instructionFile?: string;
        answer?: AgentNoteDecisionAnswer;
        request?: string;
        return?: string;
      },
      command: Command,
    ) => {
      if ((options.answer !== undefined) !== (options.request !== undefined)) {
        command.error('Give --answer and --request together: the request is the one you answer.');
      }

      if (options.answer !== undefined && options.request !== undefined) {
        await runChange(specId, noteId, options, {
          kind: 'decide',
          answer: options.answer,
          escalation: options.request,
        });

        return;
      }

      const instruction =
        options.instructionFile !== undefined
          ? await readContentInput({ contentFile: options.instructionFile }, context)
          : options.instruction;
      if (instruction === undefined) {
        command.error(
          'Give the decision with --instruction <text>, --instruction-file <path> or --answer.',
        );
      }

      await runChange(specId, noteId, options, {
        kind: 'decide',
        instruction,
        route:
          options.return !== undefined
            ? { kind: 'return', step: options.return }
            : { kind: 'in-place' },
      });
    },
  );

  const several = (command: Command): Command =>
    common(command)
      .argument('<spec-id>', 'Specification UUID')
      .argument('<note-id...>', 'Note ids (up to 100)')
      .option(
        '--request-id <id>',
        'A request id, so the same command again is the same change (default: a new one)',
      );

  several(
    notes
      .command('plan')
      .description(
        'The owner (outside an agent Turn) gives open notes to Tasks: the agent of each Task has to say whether its part is done before it completes the Task',
      ),
  )
    .requiredOption(
      '--task <task-id>',
      'A Task that will still handle them (repeatable)',
      (value: string, previous: string[] | undefined) => [...(previous ?? []), value],
    )
    .option('--reason <text>', 'Why (optional)')
    .action(
      async (
        specId: string,
        noteIds: string[],
        options: ChangeOptions & { readonly task: string[] },
      ) => {
        await changeSeveral(specId, noteIds, options, {
          kind: 'plan',
          taskIds: options.task,
          ...(options.reason !== undefined ? { reason: options.reason } : {}),
        });
      },
    );

  several(
    notes
      .command('postpone')
      .description(
        'The owner (outside an agent Turn) puts open notes off for later in this Specification (they come back once every Task ended), or outside it',
      ),
  )
    .option('--outside', 'Outside this Specification: nothing waits for them (needs a reason)')
    .addOption(
      new Option('--reason <text>', 'Why (required with --outside)').conflicts('reasonFile'),
    )
    .option('--reason-file <path>', 'Why, read from this file (for a long reason)')
    .action(
      async (
        specId: string,
        noteIds: string[],
        options: ChangeOptions & { readonly outside?: boolean },
        command: Command,
      ) => {
        const reason =
          options.outside || options.reasonFile !== undefined
            ? await reasonOf(options, command)
            : options.reason;
        await changeSeveral(specId, noteIds, options, {
          kind: 'postpone',
          until: options.outside ? 'outside' : 'later',
          ...(reason !== undefined ? { reason } : {}),
        });
      },
    );

  /** The owner's one change of several notes, each judged as it is now; exit 1 when any was refused. */
  async function changeSeveral(
    specId: string,
    noteIds: readonly string[],
    options: ChangeOptions,
    change: ChangeAgentNotesBody['change'],
  ): Promise<void> {
    await runExecution(context, options, 'change', async ({ workflow }) => {
      const listed = await listAgentNotes(workflow, specId);
      const revisions = new Map(listed.notes.map((entry) => [entry.note.id, entry.state.revision]));
      const result = await changeAgentNotes(workflow, {
        by: { kind: 'owner', specId, actor: localOwner() },
        requestId: options.requestId ?? randomUUID(),
        notes: noteIds.map((noteId) => ({ noteId, revision: revisions.get(noteId) ?? noteId })),
        change,
      });
      const answer = {
        operationId: result.operationId,
        notes: result.notes.map((note) =>
          note.kind === 'refused'
            ? note
            : {
                noteId: note.noteId,
                kind: note.kind,
                eventId: note.event.id,
                state: note.entry.state,
              },
        ),
        ...(result.postActions !== undefined ? { postActions: result.postActions } : {}),
      };
      emit(options, answer, [
        ...answer.notes.flatMap((note) => (note.kind === 'refused' ? [] : noteChangeLines(note))),
        ...postActionLines(result.postActions ?? []),
      ]);
      const refused = result.notes.flatMap((note) => (note.kind === 'refused' ? [note] : []));
      for (const note of refused) {
        context.stderr(`${note.code}: ${note.message}`);
      }

      if (refused.length > 0) {
        throw new ReportedFailure(
          `${String(refused.length)} of ${String(noteIds.length)} agent notes were not changed.`,
          1,
        );
      }
    });
  }

  /**
   * The owner's new note (outside an agent Turn, #328 S2): a local Engine write under the id derived
   * from `--request-id` (a new one without), committed by the commit policy.
   */
  async function addAsOwner(
    specId: string,
    options: CommonOptions & { readonly requestId?: string },
    input: Parameters<typeof addAgentNote>[1]['input'],
  ): Promise<void> {
    await runExecution(context, options, 'change', async ({ workflow }) => {
      const noteId = ownerNoteId(specId, options.requestId ?? randomUUID());
      const result = await addAgentNote(workflow, {
        turn: { kind: 'owner', specId, actor: localOwner() },
        noteId,
        input,
      });
      const answer = {
        noteId,
        kind: result.kind,
        note: result.note,
        ...(result.postActions !== undefined ? { postActions: result.postActions } : {}),
      };
      emit(options, answer, [
        `${result.kind === 'replayed' ? 'Already recorded' : 'Recorded'} ${
          result.escalation !== undefined ? 'decision request' : 'note'
        } ${noteId}.`,
        ...postActionLines(result.postActions ?? []),
      ]);
    });
  }

  /** The required reason of a change, from `--reason` or `--reason-file` (a usage error without). */
  async function reasonOf(options: ChangeOptions, command: Command): Promise<string> {
    if (options.reasonFile !== undefined) {
      return readContentInput({ contentFile: options.reasonFile }, context);
    }

    if (options.reason === undefined) {
      command.error('Give the reason with --reason <text> or --reason-file <path>.');
    }

    return options.reason;
  }

  /**
   * A note change: inside an agent Turn sent to the broker (the Turn is its author, the request id
   * derived from the command so a repeat replays); outside one the owner's local Engine write under a
   * new event id, committed by the commit policy (with automatic commits off the owner's commit
   * right after it, `postActions`).
   */
  async function runChange(
    specId: string,
    noteId: string,
    options: ChangeOptions,
    change: AgentNoteChange,
  ): Promise<void> {
    if (context.broker !== undefined) {
      if (options.requestId !== undefined) {
        refuse(
          context,
          options.json,
          'notes',
          "--request-id is the owner's; inside an agent Turn the broker derives the request id.",
        );
      }

      const { kind, ...input } = change;
      const operation = {
        name: `notes.${kind}`,
        specId,
        noteId,
        ...input,
      } as BrokerOperation;
      await runBrokeredWrite(context, context.broker, options, operation, (value) => {
        const result =
          value.operation === 'notes.resolve' ||
          value.operation === 'notes.reject' ||
          value.operation === 'notes.reopen' ||
          value.operation === 'notes.retarget' ||
          value.operation === 'notes.escalate'
            ? value.result
            : undefined;

        return result === undefined
          ? []
          : [
              ...noteChangeLines(result),
              ...(result.commit !== undefined ? [`Commit: ${commitLine(result.commit)}`] : []),
            ];
      });

      return;
    }

    await runExecution(context, options, 'change', async ({ workflow }) => {
      const result = await changeAgentNote(workflow, {
        by: { kind: 'owner', specId, actor: localOwner() },
        noteId,
        eventId:
          options.requestId !== undefined
            ? ownerNoteEventId(noteId, options.requestId)
            : randomUUID(),
        change,
      });
      const answer = {
        noteId,
        eventId: result.event.id,
        kind: result.kind,
        state: result.entry.state,
        ...(result.postActions !== undefined ? { postActions: result.postActions } : {}),
      };
      emit(options, answer, [
        ...noteChangeLines(answer),
        ...postActionLines(result.postActions ?? []),
      ]);
    });
  }

  function emit(options: CommonOptions, json: unknown, lines: readonly string[]): void {
    if (options.json) {
      context.stdout(JSON.stringify(json));

      return;
    }

    for (const line of lines) {
      context.stdout(line);
    }
  }

  return notes;
}
