import { randomUUID } from 'node:crypto';

import {
  AGENT_COMMANDS,
  AGENT_NOTE_COMMANDS,
  AGENT_NOTE_RESOLUTIONS,
  AGENT_NOTES_HANDLING_INSTRUCTIONS,
  type AgentNoteChange,
  type AgentNoteKind,
  type AgentNoteRef,
  type AgentNoteResolution,
} from '@nevo/specflow-contracts/documents';
import { changeAgentNote, listAgentNotes, readAgentNote } from '@nevo/specflow-engine';
import { Command, InvalidArgumentError, Option } from 'commander';

import type { AgentBrokerTransport, BrokerOperation } from '../agent-broker/client';
import { refuse, runBrokeredWrite } from '../agent-broker/routing';
import { commitLine } from '../documents/present';
import { readContentInput } from '../documents/content-input';
import { runExecution, type ExecutionOutput } from '../execution-session';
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
    '',
    'Commands:',
    ...forms,
  ].join('\n');
}

/**
 * `nevo-specflow notes ...`: the agent notes of a Specification (ADR 0031) and their lifecycle (ADR
 * 0032). `add` records a note of the running agent Turn through the Runtime's broker (only inside an
 * agent Turn: an agent attempt's, or a Specification Session's ad-hoc Turn; the Engine fills its
 * source from the Turn's binding). `resolve`, `reject`, `reopen` and `edit` change a note: inside an
 * agent Turn through the broker (the Turn is the author), outside one as the owner (the local OS
 * user) with a local Engine write, committed by the commit policy. `list` and `read` are local reads.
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
      .description('Record a non-blocking observation for the owner (only inside an agent Turn)')
      .argument('<spec-id>', 'Specification UUID')
      .addOption(
        new Option('--kind <kind>', 'issue or idea')
          .choices(['issue', 'idea'])
          .makeOptionMandatory(),
      )
      .requiredOption('--title <title>', 'A short title')
      .option('--content-file <path>', 'The body (Markdown), read from this file')
      .option('--stdin', 'The body (Markdown), read from standard input')
      .option(
        '--target-task <task-id>',
        'The Task the note is about, one that will still handle it: not cancelled or finished (default: the Specification)',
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
        ref: AgentNoteRef[];
      },
      command: Command,
    ) => {
      if ((options.contentFile !== undefined) === (options.stdin === true)) {
        command.error('Give exactly one of --content-file and --stdin.');
      }

      if (context.broker === undefined) {
        refuse(
          context,
          options.json,
          'notes add',
          '"nevo-specflow notes add" records a note of a running agent Turn; it runs only inside an agent Turn.',
        );
      }

      const body = await readContentInput(options, context);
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
        },
        (value) => {
          const result = value.operation === 'notes.add' ? value.result : undefined;

          return [
            `${result?.kind === 'replayed' ? 'Already recorded' : 'Recorded'} agent note ${result?.noteId ?? ''}. Continue your work; the note changes nothing else.`,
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
        "List a Specification's agent notes, oldest first, with their status (open includes a note whose Task resolution lost its Task)",
      )
      .argument('<spec-id>', 'Specification UUID')
      .addOption(
        new Option('--status <status>', 'Only the notes in this status')
          .choices(['open', 'done', 'rejected', 'all'])
          .default('all'),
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
      ),
  ).action(
    async (
      specId: string,
      options: CommonOptions & {
        status: 'open' | 'done' | 'rejected' | 'all';
        targetTask?: string;
        specification?: boolean;
      },
    ) => {
      await runExecution(context, options, 'read', async ({ workflow }) => {
        const found = await listAgentNotes(workflow, specId, {
          status: options.status,
          ...(options.targetTask !== undefined ? { targetTaskId: options.targetTask } : {}),
          ...(options.specification ? { scope: 'specification' as const } : {}),
        });
        emit(options, found, [
          ...noteListLines(found.notes),
          `Open ${String(found.counts.open)}, done ${String(found.counts.done)}, rejected ${String(found.counts.rejected)} (the whole Specification).`,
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
      .option('--reason-file <path>', 'Why, read from this file (for a long reason)');

  common(
    reasonOptions(
      notes
        .command('resolve')
        .description(
          'Record how an open agent note was handled, with the reason (it reads open again when the Task it names is removed or cancelled)',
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
        '--ref <path[:line[-endLine]]>',
        'A checkout-relative file of the fix (repeatable)',
        collectRef,
        [] as AgentNoteRef[],
      ),
  ).action(
    async (
      specId: string,
      noteId: string,
      options: ChangeOptions & { as: AgentNoteResolution; task?: string; ref: AgentNoteRef[] },
      command: Command,
    ) => {
      const reason = await reasonOf(options, command);
      await runChange(specId, noteId, options, {
        kind: 'resolve',
        resolution: options.as,
        reason,
        ...(options.task !== undefined ? { taskId: options.task } : {}),
        ...(options.ref.length > 0 ? { refs: options.ref } : {}),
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
      .option('--reason <text>', 'Why (optional)'),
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
          value.operation === 'notes.retarget'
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
        eventId: randomUUID(),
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
