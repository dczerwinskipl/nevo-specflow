import { useMemo } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import type { SpecificationWorkspaceResponse } from '@nevo/specflow-contracts/specs/workspace';
import type {
  DecisionFacts,
  NotesGateStatus,
  WorkflowActionProjection,
} from '@nevo/specflow-contracts/workflow';
import { HttpClientError } from '@nevo/http-client';
import { ApiError } from '../../../api';
import type { AppLocale } from '../../../i18n';
import { confirmationWithCommit } from '../../tasks/execution/agent/agentAttempt.stories-support';
import { RoutedSpecificationApp } from '../../tasks/overview/ControlCenterApp.stories-support';
import {
  controlCenterHistory,
  controlCenterProjection,
  controlCenterTaskList,
  controlCenterWorkspace,
} from '../../tasks/overview/controlCenter.stories-support';
import {
  awaitingDecisionNote,
  createFixtureAgentNotesApi,
  decidedDecisionNote,
  dueNotes,
  givenBackDecisionNote,
  openNote,
  ownerDecisionNote,
  plannedNote,
  reopenedDecisionNote,
  replacedDecisionNote,
  settledDecisionNote,
  unreadableNoteFiles,
} from '../page/noteEntries.stories-support';

/*
 * Decision requests (#328 S2) in the routed application of the control center's "Single sign-on"
 * Specification: Needs you, Now at a finish that waits for them, and the Notes page with its
 * dialogs. Only the Runtime is a fake: the notes read and changes, the workspace's attention and
 * the Specification's projection (its decision facts) answer from fixtures.
 */

type Situation =
  | 'awaiting'
  | 'decided'
  | 'given-back'
  | 'task-cancelled'
  | 'no-executor'
  | 'held-confirmation'
  | 'held-person'
  | 'acceptance'
  | 'open-notes'
  | 'open-notes-allowed'
  | 'refused-finish'
  | 'unreadable'
  | 'unreadable-acceptance'
  | 'busy'
  | 'confirmation'
  | 'settled';

interface DecisionStoryArgs {
  readonly situation: Situation;
  /** The note shown on the Notes page (empty: the list alone); absent: the Overview. */
  readonly noteId?: string;
  readonly show?: 'planned' | 'all';
  readonly locale?: AppLocale;
}

const stepTitles = {
  requirements: 'Requirements',
  solution: 'Solution',
  breakdown: 'Break the solution down',
};

const facts = (executor: DecisionFacts['executor']): DecisionFacts => ({
  returns: [
    { step: 'requirements', title: 'Requirements' },
    { step: 'solution', title: 'Solution', label: 'Rework the solution' },
    { step: 'breakdown', title: 'Break the solution down' },
  ],
  executor,
});
const closeStep = { kind: 'step', step: 'close', title: 'Close' } as const;

const awaiting = awaitingDecisionNote;

const notesOf: Record<Situation, readonly AgentNoteEntry[]> = {
  awaiting: [awaiting, ownerDecisionNote, openNote],
  settled: [settledDecisionNote, ownerDecisionNote, openNote],
  decided: [replacedDecisionNote, ownerDecisionNote, openNote],
  'given-back': [givenBackDecisionNote, openNote],
  'task-cancelled': [reopenedDecisionNote, openNote],
  'no-executor': [decidedDecisionNote, openNote],
  'held-confirmation': [decidedDecisionNote, openNote],
  'held-person': [decidedDecisionNote, openNote],
  acceptance: [ownerDecisionNote, decidedDecisionNote],
  'open-notes': dueNotes,
  'open-notes-allowed': dueNotes,
  'refused-finish': dueNotes,
  unreadable: [openNote],
  'unreadable-acceptance': [plannedNote],
  busy: [awaiting, openNote],
  confirmation: [awaiting, openNote],
};

const SESSION = 'session-tidy-copy';

function projectionOf(situation: Situation): WorkflowActionProjection {
  const base = controlCenterProjection('waiting');
  switch (situation) {
    case 'no-executor':
      return {
        ...base,
        decisions: facts({ kind: 'none', until: { step: 'close', title: 'Close' } }),
      };
    case 'held-confirmation':
      return {
        ...confirmationWithCommit('committed'),
        decisions: facts({
          kind: 'none',
          held: { reason: 'awaiting-confirmation', step: 'breakdown', title: 'Breakdown' },
        }),
      };
    case 'held-person':
      return {
        ...base,
        decisions: facts({
          kind: 'none',
          held: { reason: 'person-working', step: 'solution', title: 'Solution' },
        }),
      };
    case 'acceptance':
      return acceptanceProjection(
        base,
        {
          unavailable: 'decisions-open',
          openDecisions: [
            {
              noteId: ownerDecisionNote.note.id,
              title: ownerDecisionNote.note.title,
              phase: 'awaiting-owner',
            },
            {
              noteId: decidedDecisionNote.note.id,
              title: decidedDecisionNote.note.title,
              phase: 'awaiting-execution',
            },
          ],
        },
        allNotesGate([]),
      );
    case 'open-notes':
      return acceptanceProjection(
        base,
        {
          unavailable: 'notes-open',
          openNotes: dueNotes.map(({ note: { id, title } }) => ({ noteId: id, title })),
        },
        allNotesGate(dueNotes),
      );
    case 'unreadable-acceptance':
      return acceptanceProjection(
        base,
        { unavailable: 'notes-unreadable' },
        {
          ...allNotesGate([]),
          status: 'unsatisfied',
          openCount: 0,
          notes: [],
          unreadable: unreadableNoteFiles.map((file) => file.path),
        },
      );
    // Read before the notes were added: only the finish itself is refused.
    case 'refused-finish':
      return acceptanceProjection(base, {}, allNotesGate([]));
    case 'open-notes-allowed':
      return acceptanceProjection(base, {
        openNotes: dueNotes.map(({ note: { id, title } }) => ({ noteId: id, title })),
      });
    case 'busy':
      return {
        ...base,
        decisions: facts(closeStep),
        checkoutHold: {
          kind: 'agent-working',
          subject: { specId: 'sso', taskId: 'T-05', title: 'Tidy the sign-in error copy' },
          sessionId: SESSION,
        },
      };
    case 'confirmation':
      return { ...confirmationWithCommit('committed'), decisions: facts(closeStep) };
    default:
      return { ...base, decisions: facts(closeStep) };
  }
}

type Transition = NonNullable<WorkflowActionProjection['actions']['finish']>['transitions'][number];

/** The shipped workflow's `all-notes` gate of its acceptance over these open notes. */
function allNotesGate(open: readonly AgentNoteEntry[]): NotesGateStatus {
  return {
    id: 'all-notes',
    type: 'notes',
    label: 'No agent note of the Specification is open',
    labelDeclared: false,
    noteScope: 'all',
    scope: { kind: 'specification', specId: 'sso' },
    ...(open.length > 0
      ? {
          status: 'unsatisfied',
          openCount: open.length,
          notes: open.map(({ note: { id, kind, title } }) => ({ noteId: id, kind, title })),
        }
      : { status: 'satisfied' }),
  };
}

/** At Close, a person's step: "Specification accepted" waits for the notes the Engine names. */
function acceptanceProjection(
  base: WorkflowActionProjection,
  hold: Pick<Transition, 'unavailable' | 'openDecisions' | 'openNotes'>,
  gate?: NotesGateStatus,
): WorkflowActionProjection {
  const completed = { kind: 'terminal', outcome: 'completed' } as const;

  return {
    ...base,
    decisions: facts({ kind: 'none' }),
    ...(base.outline
      ? {
          outline: {
            stepCount: base.outline.stepCount,
            steps: base.outline.steps,
            current: { step: 'close', title: 'Close', position: 7 },
          },
        }
      : {}),
    position: {
      kind: 'active',
      step: {
        id: 'close',
        title: 'Close',
        kind: 'work',
        purpose: 'Confirmation that the delivered work does what the owner asked for.',
        executors: ['human'],
      },
      attempt: {
        number: 1,
        startedAt: '2026-12-14T09:00:00Z',
        actor: { class: 'human', details: { actorId: 'runtime:trusted-local', trust: 'local' } },
      },
      exits: [
        {
          id: 'accepted',
          label: 'Specification accepted',
          target: completed,
          feedback: 'optional',
          ...(gate ? { gates: [gate] } : {}),
        },
      ],
    },
    actions: {
      finish: {
        step: 'close',
        attempt: 1,
        transitions: [
          {
            id: 'accepted',
            label: 'Specification accepted',
            target: completed,
            feedback: 'optional',
            ...hold,
            ...(gate ? { gates: [gate] } : {}),
          },
        ],
      },
    },
  };
}

/** The Tasks behind the notes: open notes hold the completion only once no Task has work left. */
const tasksOf = (situation: Situation) =>
  notesOf[situation] === dueNotes ? 'completed' : 'waiting';

/** The workspace's decision row (one per Specification), as the Runtime maps the Engine's item. */
async function workspaceOf(situation: Situation): Promise<SpecificationWorkspaceResponse> {
  const base = await controlCenterWorkspace(tasksOf(situation));
  const open = notesOf[situation].filter((entry) => entry.state.status === 'open');
  const waiting = open.filter((entry) => entry.state.decision?.phase === 'awaiting-owner');
  const unexecuted =
    situation === 'no-executor' || situation === 'held-confirmation' || situation === 'held-person'
      ? open.filter((entry) => entry.state.decision)
      : [];
  const item =
    waiting.length > 0
      ? {
          code: 'decision-required',
          action: 'open-decision' as const,
          secondaryAction: 'return-to-step' as const,
          notes: waiting,
          reason: 'An agent asks for your decision.',
        }
      : unexecuted.length > 0
        ? {
            code: 'decision-unexecuted',
            action: 'carry-out-decision' as const,
            notes: unexecuted,
            reason: 'No step carries out your decision.',
          }
        : situation === 'open-notes'
          ? {
              code: 'notes-open',
              action: 'review-notes' as const,
              notes: open,
              reason: 'Open notes block completing the specification.',
            }
          : situation.startsWith('unreadable')
            ? {
                code: 'notes-unreadable',
                action: 'review-notes' as const,
                notes: [],
                noteFiles: unreadableNoteFiles,
                reason: 'Note files cannot be read.',
              }
            : undefined;
  const tasks = base.sections.tasks;
  if (!item || tasks.state !== 'available') {
    return base;
  }

  return {
    ...base,
    sections: {
      ...base.sections,
      tasks: {
        ...tasks,
        data: {
          ...tasks.data,
          attention: [
            {
              id: 'specification-decision',
              kind: 'specification',
              title: item.notes[0]?.note.title ?? 'Specification',
              priority: 'normal',
              reason: item.reason,
              code: item.code,
              actor: 'owner',
              action: item.action,
              ...('secondaryAction' in item ? { secondaryAction: item.secondaryAction } : {}),
              ...('noteFiles' in item && item.noteFiles
                ? { noteFiles: [...item.noteFiles] }
                : {
                    notes: item.notes.map((entry) => ({
                      noteId: entry.note.id,
                      title: entry.note.title,
                    })),
                  }),
            },
            ...tasks.data.attention,
          ],
        },
      },
    },
  };
}

const refusedOverNotes = () =>
  Promise.reject(
    new ApiError({
      kind: 'conflict',
      operation: 'workflow.finish',
      outcome: 'not-applied',
      retryable: false,
      status: 409,
      code: 'WORKFLOW_NOTES_OPEN',
      cause: new HttpClientError('WORKFLOW_NOTES_OPEN', { kind: 'http', status: 409 }),
    }),
  );

function DecisionStory({ situation, noteId, show, locale }: DecisionStoryArgs) {
  const source = useMemo(
    () => ({
      workspace: () => workspaceOf(situation),
      projection: () => projectionOf(situation),
      taskList: (query: Parameters<typeof controlCenterTaskList>[1]) =>
        controlCenterTaskList(tasksOf(situation), query),
      history: () => controlCenterHistory('waiting'),
      ...(situation === 'refused-finish' ? { finish: refusedOverNotes } : {}),
      notes: createFixtureAgentNotesApi(notesOf[situation], {
        stepTitles,
        ...(situation.startsWith('unreadable') ? { unreadable: unreadableNoteFiles } : {}),
      }),
    }),
    [situation],
  );
  const path =
    noteId !== undefined
      ? `/specs/sso/notes${noteId ? `/${noteId}` : ''}?collection=current${show ? `&show=${show}` : ''}`
      : undefined;

  return <RoutedSpecificationApp source={source} path={path} locale={locale} />;
}

const meta = {
  title: 'SpecFlow/Screens/Decision requests',
  component: DecisionStory,
  parameters: { layout: 'fullscreen' },
  args: { situation: 'awaiting' },
  argTypes: {
    situation: {
      control: 'select',
      options: [
        'awaiting',
        'decided',
        'given-back',
        'task-cancelled',
        'no-executor',
        'held-confirmation',
        'held-person',
        'acceptance',
        'open-notes',
        'open-notes-allowed',
        'refused-finish',
        'unreadable',
        'unreadable-acceptance',
        'busy',
        'confirmation',
        'settled',
      ],
    },
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
  },
} satisfies Meta<typeof DecisionStory>;
export default meta;
type Story = StoryObj<typeof meta>;

const wait = { timeout: 10_000 };

const nowBlock = async (canvasElement: HTMLElement): Promise<HTMLElement> => {
  await waitFor(
    () => expect(canvasElement.querySelector('[data-now-row^="attention:"]')).not.toBeNull(),
    wait,
  );

  return canvasElement.querySelector<HTMLElement>('[data-workflow-now]')!;
};

/** Opens the Decide dialog of the shown note. */
const openDecide = async (canvasElement: HTMLElement) => {
  const decide = await within(canvasElement).findByRole('button', { name: 'Decide' }, wait);
  await userEvent.click(decide);

  return within(await within(canvasElement.ownerDocument.body).findByRole('dialog'));
};

/** How often the Now block names a note. */
const timesNamed = (now: HTMLElement, { note }: AgentNoteEntry) =>
  now.innerText.split(note.title).length - 1;

/** Needs you: one decision row for the Specification, the oldest request named. */
export const NeedsYou: Story = {
  tags: ['contract'],
  play: async ({ canvasElement }) => {
    // The title shows in the Needs you row and again in the notes list; the Needs you row comes first.
    const [row] = await within(canvasElement).findAllByText(awaiting.note.title, {}, wait);
    await expect(row).toBeVisible();
  },
};
/** Nothing waits for the owner; a decision in place has no step to carry it out. */
export const NoExecutor: Story = { args: { situation: 'no-executor' } };
/** "Specification accepted" waits for the open decision requests. */
export const AcceptanceBlocked: Story = {
  tags: ['contract'],
  args: { situation: 'acceptance' },
  play: async ({ canvasElement }) => {
    const now = await nowBlock(canvasElement);
    await within(now).findByText(new RegExp(ownerDecisionNote.note.title), {}, wait);
    // One is in Needs you; the other waits for an agent, so only the line about
    // the finish can name it. The gate never counts decision requests.
    await expect(timesNamed(now, ownerDecisionNote)).toBe(1);
    await expect(timesNamed(now, decidedDecisionNote)).toBe(1);
    await expect(now.querySelector('[data-now-completion-held]')).toBeVisible();
  },
};

/**
 * Open notes hold the completion of the shipped workflow: one Needs you entry for all of them; its
 * gate does not list them again.
 */
export const CompletionHeldByOpenNotes: Story = {
  tags: ['contract'],
  args: { situation: 'open-notes' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const title = await canvas.findByText('2 unaccounted notes', {}, { timeout: 15000 });
    await expect(title).toBeVisible();
    await expect(canvas.getByText('They block completing the specification')).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Review' })).toBeVisible();
    const now = await nowBlock(canvasElement);
    await expect(now.querySelector('[data-now-completion-held]')).toBeNull();
    await expect(now.querySelector('[data-now-done-when]')).toBeNull();
    for (const entry of dueNotes) {
      await expect(timesNamed(now, entry)).toBe(0);
    }
  },
};

/** The workflow completes with open notes: the Finish dialog says how many stay open. */
export const CompletionLeavesNotesOpen: Story = { args: { situation: 'open-notes-allowed' } };

/** The Engine refuses the finish over notes added since the screen was read: Review opens them. */
export const FinishRefusedOverOpenNotes: Story = { args: { situation: 'refused-finish' } };

/** A note file that does not read back: its own Needs you entry, whatever step the run is at. */
export const NoteFileUnreadable: Story = {
  tags: ['contract'],
  args: { situation: 'unreadable' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const title = await canvas.findByText('1 note cannot be read', {}, { timeout: 15000 });
    await expect(title).toBeVisible();
    await expect(canvas.getByText('It blocks completing the specification')).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Review' })).toBeVisible();
  },
};
/** The same at the shipped workflow's acceptance: its gate does not repeat the entry. */
export const AcceptanceNoteFileUnreadable: Story = {
  tags: ['contract'],
  args: { situation: 'unreadable-acceptance' },
  play: async ({ canvasElement }) => {
    const now = await nowBlock(canvasElement);
    await expect(within(now).getByText('1 note cannot be read')).toBeVisible();
    await expect(now.querySelector('[data-now-done-when]')).toBeNull();
  },
};
/** Notes says what to do above the notes that can be read; the files and why are under Details. */
export const NotesWithUnreadableFile: Story = {
  tags: ['contract'],
  args: { situation: 'unreadable', noteId: '' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const [file] = unreadableNoteFiles;
    const details = await canvas.findByRole('button', { name: 'Details' }, wait);
    await expect(canvas.getByText(/^Restore the missing file from Git/)).toBeVisible();
    await expect(details).toHaveAttribute('aria-expanded', 'false');
    await expect(canvas.getByText(file!.path)).not.toBeVisible();
    await userEvent.click(details);
    await waitFor(() => expect(canvas.getByText(file!.path)).toBeVisible());
    await expect(canvas.getByText(file!.reason)).toBeVisible();
    await expect(canvas.getAllByRole('button', { name: 'Copy path' })[0]).toBeVisible();
    await expect(canvas.getAllByText(openNote.note.title)[0]).toBeVisible();
  },
};

/** No other note needs the owner: said without a mark that all is well. */
export const NotesOnlyUnreadableFile: Story = {
  tags: ['contract'],
  args: { situation: 'unreadable-acceptance', noteId: '' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('No other note needs you', {}, wait)).toBeVisible();
    await expect(canvas.queryByText('Nothing needs you')).toBeNull();
    await expect(canvas.getByRole('button', { name: 'Show planned' })).toBeVisible();
  },
};

/** The Notes page: the request waiting for the owner, decision requests first. */
export const NoteAwaiting: Story = { args: { noteId: awaiting.note.id } };
/** A decision with a return replaced the first decision (muted in History). */
export const NoteDecided: Story = {
  args: { situation: 'decided', noteId: replacedDecisionNote.note.id },
};
/** An agent gave the decision back: why, beside the question; the decision stays in History. */
export const NoteGivenBack: Story = {
  tags: ['contract'],
  args: { situation: 'given-back', noteId: givenBackDecisionNote.note.id },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText('An agent gave the decision back to you', {}, wait),
    ).toBeVisible();
    await expect(canvas.getByText(/An allowlist of issuers does not help/)).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Decide' })).toBeVisible();
  },
};
/** Given to a Task that was cancelled: why it waits for the owner again. */
export const NoteTaskCancelled: Story = {
  args: { situation: 'task-cancelled', noteId: reopenedDecisionNote.note.id },
};
/** Open notes hold the completion: Postpone offers only outside the Specification. */
export const NotePostponeAtCompletion: Story = {
  tags: ['contract'],
  args: { situation: 'open-notes', noteId: dueNotes[0]!.note.id },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await within(canvasElement).findByRole('button', { name: 'Give to Task' }, wait);
    const more = await within(canvasElement).findAllByRole('button', { name: 'More actions' });
    await userEvent.click(more.at(-1)!);
    await userEvent.click(await page.findByRole('menuitem', { name: 'Postpone' }));
    const dialog = within(await page.findByRole('dialog'));
    await expect(dialog.getByText(/would come back at once/)).toBeVisible();
    await expect(dialog.getByRole('radio', { name: /Later in this Specification/ })).toBeDisabled();
  },
};
/** Decided in place with no step to carry it out: the cause and Carry out in a session. */
export const NoteNoExecutor: Story = {
  args: { situation: 'no-executor', noteId: decidedDecisionNote.note.id },
};
/** Carried out and resolved by the Solution agent: listed under Done. */
/** Decided in place while the step's result waits for confirmation: no agent carries it out. */
export const NoteHeldConfirmation: Story = {
  args: { situation: 'held-confirmation', noteId: decidedDecisionNote.note.id },
};
/** Decided in place while a person works on the step: no agent carries it out. */
export const NoteHeldPerson: Story = {
  args: { situation: 'held-person', noteId: decidedDecisionNote.note.id },
};
export const NoteSettled: Story = {
  args: { situation: 'settled', noteId: settledDecisionNote.note.id, show: 'all' },
};
/** Created by the owner with "Needs my decision": one History entry. */
export const NoteOwnerCreated: Story = { args: { noteId: ownerDecisionNote.note.id } };
/** An agent Turn holds the checkout: every action waits; the Session is linked. */
export const NoteBusy: Story = { args: { situation: 'busy', noteId: awaiting.note.id } };
/** The Decide dialog starts on the step the agent recommends. */
export const DecideRecommendedReturn: Story = {
  args: { noteId: awaiting.note.id },
  play: async ({ canvasElement }) => {
    const dialog = await openDecide(canvasElement);
    await expect(dialog.getByRole('radio', { name: 'Go back to an earlier step' })).toBeChecked();
    await expect(dialog.getByRole('combobox', { name: 'Choose a step' })).toHaveTextContent(
      /^Solution/,
    );
  },
};
/** Nothing recommended: the Decide dialog starts without going back and shows no step list. */
export const DecideInPlace: Story = {
  args: { noteId: ownerDecisionNote.note.id },
  play: async ({ canvasElement }) => {
    const dialog = await openDecide(canvasElement);
    await expect(dialog.getByRole('radio', { name: 'Don’t go back' })).toBeChecked();
    await expect(dialog.queryByRole('combobox')).toBeNull();
  },
};
/** A result waits for confirmation: going back is disabled and says to settle the result first. */
export const DecideReturnBlocked: Story = {
  args: { situation: 'confirmation', noteId: awaiting.note.id },
  play: async ({ canvasElement }) => {
    const dialog = await openDecide(canvasElement);
    await expect(dialog.getByRole('radio', { name: 'Go back to an earlier step' })).toBeDisabled();
    await expect(dialog.getByText(/^First confirm or reject the result of/)).toBeVisible();
  },
};
/** A result waits for confirmation: the request can still be decided without going back. */
export const NoteAwaitingConfirmation: Story = {
  args: { situation: 'confirmation', noteId: awaiting.note.id },
};
/** An ordinary open note: Requires decision. */
export const NoteOrdinary: Story = { args: { noteId: openNote.note.id } };
/** The list alone (a phone opens the list first): decision requests first, New note. */
export const NotesList: Story = { args: { noteId: '' } };
