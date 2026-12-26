import { useMemo } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { ControlCenterApp } from '../../tasks/overview/ControlCenterApp.stories-support';
import type { ControlCenterScenario } from '../../tasks/overview/controlCenter.stories-support';
import type { AppLocale } from '../../../i18n';
import {
  allNoteEntries,
  closedNoteEntries,
  conflictNote,
  cookieNote,
  declinedNote,
  createFixtureAgentNotesApi,
  fallbackNote,
  type FixtureAgentNotesOptions,
  implementedNote,
  longNote,
  everyGroupEntries,
  manyNoteEntries,
  mixedNoteEntries,
  openNote,
  outboxNote,
  outsideNote,
  ownerDecisionNote,
  plannedNote,
  postponedNote,
  realisticNoteEntries,
  rejectedNote,
  reopenedNote,
  retryHeaderNote,
  taskCreatedNote,
  workingNote,
} from './noteEntries.stories-support';

/*
 * The Specification's Notes page and the Overview preview in the routed application (shell,
 * navigation, Overview) of the control center's "Single sign-on" Specification. Only the Runtime is
 * a fake: the notes' list read and the owner's changes answer from fixture entries in memory.
 */

const notesSets = {
  all: allNoteEntries,
  everyGroup: everyGroupEntries,
  planned: [plannedNote, postponedNote],
  mixed: mixedNoteEntries,
  closed: closedNoteEntries,
  long: [longNote, ...allNoteEntries],
  realistic: realisticNoteEntries,
  many: manyNoteEntries,
  fallback: [fallbackNote, ...allNoteEntries],
  none: [],
} satisfies Record<string, readonly AgentNoteEntry[]>;

interface NotesStoryArgs {
  readonly notes: keyof typeof notesSets;
  readonly path: string;
  readonly locale?: AppLocale;
  /** The Specification's state in the shell (`empty`: no Tasks; `completed`: ended). */
  readonly scenario?: ControlCenterScenario;
  /** Every list read fails. */
  readonly loadError?: boolean;
  /** Every change is refused with this code. */
  readonly refuseChange?: string;
  /** One change of several notes leaves these out. */
  readonly refuseNotes?: readonly string[];
  /** The owner's commit after a change fails. */
  readonly commitFailed?: boolean;
  /** The commit state of a change's document operation. */
  readonly operationCommit?: 'failed' | 'pending';
  /** Implementation attempt 2 of T-02, which resolved "Expired codes", ended interrupted (ADR 0036). */
  readonly interrupted?: 'committed' | 'failed';
}

/** The workflow history of T-02 with its attempt 2 interrupted, its work's commit as given. */
const interruptedHistory = (commit: 'committed' | 'failed') => () =>
  ({
    subject: { kind: 'task', specId: 'sso', taskId: 'T-02' },
    items: [
      {
        kind: 'attempt',
        sequence: 2,
        step: 'implementation',
        stepTitle: 'Implementation',
        attempt: 2,
        startedAt: '2026-12-09T13:00:00Z',
        endedAt: '2026-12-09T15:00:00Z',
        agent: {
          attemptId: 'a1b2c3d4-0000-4000-8000-000000000002',
          provider: 'claude',
          sessionId: 'session-2',
          turns: 3,
          ended: 'interrupted',
          events: [],
          work: {
            documents: [],
            mixed: [],
            tasks: [],
            declared: [],
            commit:
              commit === 'committed'
                ? {
                    state: 'committed',
                    sha: '3f9a1c7e'.padEnd(40, '0'),
                    interrupted: { work: 'commit' },
                  }
                : { state: 'failed', code: 'COMMIT_BLOCKED' },
          },
        },
      },
    ],
  }) as never;

const failedCommit = [
  {
    action: 'commit-execution-state',
    status: 'failed',
    code: 'GIT_COMMAND_FAILED',
    message: 'git commit failed (story).',
  },
] as const satisfies FixtureAgentNotesOptions['postActions'];

function NotesStory({
  notes,
  path,
  locale,
  scenario = 'waiting',
  loadError,
  refuseChange,
  refuseNotes,
  commitFailed,
  operationCommit,
  interrupted,
}: NotesStoryArgs) {
  const api = useMemo(
    () =>
      createFixtureAgentNotesApi(notesSets[notes], {
        failList: loadError,
        refuseChange,
        ...(refuseNotes ? { refuseNotes } : {}),
        postActions: commitFailed ? failedCommit : undefined,
        commit:
          operationCommit === 'failed'
            ? { state: 'failed', reason: 'index-locked' }
            : operationCommit === 'pending'
              ? { state: 'pending', reason: 'settling' }
              : undefined,
      }),
    [notes, loadError, refuseChange, refuseNotes, commitFailed, operationCommit],
  );

  const history = useMemo(
    () => (interrupted ? interruptedHistory(interrupted) : undefined),
    [interrupted],
  );

  return (
    <ControlCenterApp
      scenario={scenario}
      path={path}
      locale={locale}
      notes={api}
      {...(history ? { history } : {})}
    />
  );
}

const notesPath = (noteId?: string, show?: string) =>
  `/specs/sso/notes${noteId ? `/${noteId}` : ''}?collection=current${show ? `&show=${show}` : ''}`;

const meta = {
  title: 'SpecFlow/Screens/Specification Notes',
  component: NotesStory,
  parameters: { layout: 'fullscreen' },
  args: { notes: 'all', path: notesPath(openNote.note.id) },
  argTypes: {
    notes: { control: 'inline-radio', options: Object.keys(notesSets) },
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
    scenario: { control: 'select', options: ['waiting', 'empty', 'completed'] },
    path: { control: 'text' },
  },
} satisfies Meta<typeof NotesStory>;
export default meta;
type Story = StoryObj<typeof meta>;

const wait = { timeout: 10_000 };
const phone = { viewport: { value: 'mobile2', isRotated: false } };

/**
 * The page has rendered: its note when one is named (the split pane's h3, or the stacked screen's
 * h1, where the page's "Notes" h1 is not rendered), else the list's "Notes" h1.
 */
const pageReady = async (canvasElement: HTMLElement, noteTitle?: string) => {
  const canvas = within(canvasElement);
  await (noteTitle
    ? canvas.findByRole('heading', { name: noteTitle }, wait)
    : canvas.findByRole('heading', { name: 'Notes', level: 1 }, wait));
};

const openDialog = async (canvasElement: HTMLElement, action: string) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: action }, wait));

  return within(document.body).findByRole('dialog', {}, wait);
};

/** The note's own actions: the page header has a "More actions" too. */
const noteActions = (canvasElement: HTMLElement) =>
  within(canvasElement).findByRole('group', { name: 'Note actions' }, wait);

const openOverflowDialog = async (canvasElement: HTMLElement, action: string) => {
  await userEvent.click(
    within(await noteActions(canvasElement)).getByRole('button', { name: 'More actions' }),
  );
  await userEvent.click(await within(document.body).findByRole('menuitem', { name: action }, wait));

  return within(document.body).findByRole('dialog', {}, wait);
};

/** Needs attention with a note selected (desktop: the list and the note side by side). */
export const Default: Story = {};

/**
 * A note resolved by an attempt the owner then interrupted (Switch agent…, ADR 0036): its row and
 * its details never say Done alone, and the details say what backs the resolution.
 */
export const ResolvedByInterruptedAttempt: Story = {
  args: {
    notes: 'closed',
    interrupted: 'committed',
    path: notesPath(implementedNote.note.id, 'all'),
  },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, implementedNote.note.title);
    const details = canvasElement.querySelector<HTMLElement>(
      `[data-note-details="${implementedNote.note.id}"]`,
    )!;
    await expect(
      await within(details).findByText(
        /its fix is unfinished work in progress \(3f9a1c7\)/,
        {},
        wait,
      ),
    ).toBeVisible();
    const row = canvasElement.querySelector<HTMLElement>(
      `[data-agent-note="${implementedNote.note.id}"]`,
    )!;
    await expect(row).toHaveTextContent('Done · not verified');
  },
};

/** The same note while the interrupted attempt's commit failed: its work is not secured. */
export const ResolvedByInterruptedUnsecured: Story = {
  args: { notes: 'closed', interrupted: 'failed', path: notesPath(implementedNote.note.id, 'all') },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, implementedNote.note.title);
    const row = canvasElement.querySelector<HTMLElement>(
      `[data-agent-note="${implementedNote.note.id}"]`,
    )!;
    await waitFor(() => expect(row).toHaveTextContent('Work not secured'), wait);
    await expect(row).not.toHaveTextContent(/Done/);
    await expect(
      within(canvasElement).getByText(/whose work is not secured: its commit failed/),
    ).toBeVisible();
  },
};

const groupLabels = (canvasElement: HTMLElement) =>
  [...canvasElement.querySelectorAll<HTMLElement>('[data-note-group]')].map(
    (group) => group.dataset.noteGroup,
  );

const chooseView = async (canvasElement: HTMLElement, name: RegExp) => {
  await userEvent.click(
    await within(canvasElement).findByRole('button', { name: /^Filter/ }, wait),
  );
  await userEvent.click(await within(document.body).findByRole('menuitemradio', { name }, wait));
};

/** The default: what waits for the owner's decision, then what to review. */
export const NeedsAttention: Story = {
  tags: ['contract'],
  args: { notes: 'everyGroup' },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    const canvas = within(canvasElement);
    await expect(groupLabels(canvasElement)).toEqual(['decide', 'came-back', 'new']);
    await expect(canvas.getByRole('button', { name: 'Create Task' })).toBeVisible();
    const cameBack = canvasElement.querySelector<HTMLElement>(
      `[data-agent-note="${reopenedNote.note.id}"]`,
    )!;
    await expect(cameBack).toHaveTextContent('Came back: its Task was cancelled');
    const declined = canvasElement.querySelector<HTMLElement>(
      `[data-agent-note="${declinedNote.note.id}"]`,
    )!;
    await expect(declined).toHaveTextContent('Task did not resolve');
    // The reason the agent gave is in the details only.
    await expect(declined).not.toHaveTextContent('The check is in the shared');
  },
};

/** Planned: what an agent works on, apart from what still waits in its Task, with a link to it. */
export const Planned: Story = {
  tags: ['contract'],
  args: { notes: 'everyGroup', path: notesPath(plannedNote.note.id, 'planned') },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, plannedNote.note.title);
    await expect(groupLabels(canvasElement)).toEqual(['working', 'waiting', 'postponed']);
    const row = canvasElement.querySelector<HTMLElement>(
      `[data-agent-note="${plannedNote.note.id}"]`,
    )!;
    await expect(row).toHaveTextContent(/Given to Audit log of sign-in events · not started on/);
    await expect(
      canvasElement.querySelector(`[data-agent-note="${workingNote.note.id}"]`),
    ).toHaveTextContent('In the work of Token exchange endpoint and session cookie');
    await expect(
      within(row).getByRole('link', { name: /Audit log of sign-in events/ }),
    ).toHaveAttribute('href', expect.stringContaining('/specs/sso/tasks/T-05'));
  },
};

/** All: every group, reached with the one filter button; its chip returns to the default. */
export const AllNotes: Story = {
  tags: ['contract'],
  args: { notes: 'everyGroup' },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    await chooseView(canvasElement, /All · 15/);
    await waitFor(
      () =>
        expect(groupLabels(canvasElement)).toEqual([
          'attention',
          'planned',
          'done',
          'outside',
          'rejected',
        ]),
      wait,
    );
    await expect(
      within(canvasElement).getByRole('button', { name: 'Show what needs attention' }),
    ).toBeVisible();
  },
};

/** The search looks through every note, whatever the view. */
export const Search: Story = {
  tags: ['contract'],
  args: { notes: 'everyGroup' },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    const field = within(canvasElement).getByRole('searchbox', { name: 'Search all notes' });
    await userEvent.type(field, 'tenants');
    await waitFor(() => expect(groupLabels(canvasElement)).toEqual(['outside']), wait);
    await userEvent.type(field, 'x');
    await within(canvasElement).findByText('No matching notes', {}, wait);
  },
};

/** Nothing waits for the owner: the list says so and leads to what is planned. */
export const NothingNeeded: Story = {
  tags: ['contract'],
  args: { notes: 'planned', path: notesPath() },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement);
    const canvas = within(canvasElement);
    await canvas.findByText('Nothing needs you', {}, wait);
    await userEvent.click(canvas.getByRole('button', { name: 'Show planned' }));
    await waitFor(() => expect(groupLabels(canvasElement)).toEqual(['waiting', 'postponed']), wait);
  },
};

/** Ticks every note of the list, group by group. */
const tickAll = async (canvasElement: HTMLElement) => {
  for (const box of within(canvasElement).getAllByRole('checkbox', { name: /^Select the group/ })) {
    await userEvent.click(box);
  }
};

/** One note ticked at once: its group is partly ticked, and what can be done is under the list. */
export const Selecting: Story = {
  tags: ['contract'],
  args: { notes: 'everyGroup' },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('checkbox', { name: `Select: ${openNote.note.title}` }));
    const bar = await canvas.findByRole('group', { name: 'Selected notes' }, wait);
    await expect(within(bar).getByText('1 of 7 selected')).toBeVisible();
    await expect(within(bar).getByRole('button', { name: 'Create Task' })).toBeVisible();
    await userEvent.click(within(bar).getByRole('button', { name: 'Clear all' }));
    await expect(canvas.queryByRole('group', { name: 'Selected notes' })).toBeNull();
  },
};

/** Every note ticked by the groups' checkboxes. */
export const SelectingGroups: Story = {
  tags: ['contract'],
  args: { notes: 'everyGroup' },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    await tickAll(canvasElement);
    await within(canvasElement).findByText('7 of 7 selected', {}, wait);
  },
};

/** Create Tasks: says where the Specification goes, and that an agent works there. */
export const CreateTasks: Story = {
  tags: ['contract'],
  args: { notes: 'everyGroup' },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    await tickAll(canvasElement);
    const dialog = await openDialog(canvasElement, 'Create Tasks');
    await within(dialog).findByRole('heading', { name: 'Create Tasks from 6 notes' });
    await expect(within(dialog).getByText(/goes back to “Break the solution down”/)).toBeVisible();
  },
};

const postponeSelected = async (canvasElement: HTMLElement) => {
  const canvas = within(canvasElement);
  await tickAll(canvasElement);
  const bar = await canvas.findByRole('group', { name: 'Selected notes' }, wait);
  await userEvent.click(within(bar).getByRole('button', { name: 'More' }));
  await userEvent.click(
    await within(document.body).findByRole('menuitem', { name: 'Postpone' }, wait),
  );
  const dialog = await within(document.body).findByRole('dialog', {}, wait);
  await within(dialog).findByText(/1 selected note waits for your decision and is left out/);

  return dialog;
};

/** Postpone for the ticked notes: the decision request is left out, the rest move to Planned. */
export const PostponeSeveral: Story = {
  tags: ['contract'],
  args: { notes: 'everyGroup' },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    const dialog = await postponeSelected(canvasElement);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Postpone 6 notes' }));
    await waitFor(() => expect(groupLabels(canvasElement)).toEqual(['decide']), wait);
    await expect(within(canvasElement).queryByRole('group', { name: 'Selected notes' })).toBeNull();
  },
};

/** One of the notes changed meanwhile: it alone stays ticked and says why. */
export const PostponePartlyRefused: Story = {
  tags: ['contract'],
  args: { notes: 'everyGroup', refuseNotes: [conflictNote.note.id] },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    const dialog = await postponeSelected(canvasElement);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Postpone 6 notes' }));
    const canvas = within(canvasElement);
    await canvas.findByText('1 of 6 notes was not changed.', {}, wait);
    const row = canvasElement.querySelector<HTMLElement>(
      `[data-agent-note="${conflictNote.note.id}"]`,
    )!;
    await expect(row).toHaveTextContent('the note changed in the meantime');
    await expect(within(row).getByRole('checkbox')).toBeChecked();
    await canvas.findByText('1 of 2 selected', {}, wait);
  },
};

/** Give to Task: only Tasks that still work are offered. */
export const GiveToTask: Story = {
  tags: ['contract'],
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    const dialog = await openOverflowDialog(canvasElement, 'Give to Task');
    await userEvent.click(within(dialog).getByRole('combobox'));
    const options = await within(document.body).findAllByRole('option', {}, wait);
    await expect(options.map((option) => option.textContent)).not.toContain(
      'SAML fallback for legacy tenants',
    );
    await userEvent.click(options[0]!);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Give to Task' }));
    await within(canvasElement).findByRole('heading', { name: 'Given to a Task' }, wait);
  },
};

/** Postponed for later: brought back at once, no reason asked. */
export const BringBack: Story = {
  tags: ['contract'],
  args: { notes: 'everyGroup', path: notesPath(postponedNote.note.id, 'planned') },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, postponedNote.note.title);
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: 'Bring back' }));
    await canvas.findByRole('button', { name: 'Create Task' }, wait);
  },
};

/** Outside this Specification: closed here with the owner's reason. */
export const Outside: Story = {
  tags: ['contract'],
  args: { notes: 'everyGroup', path: notesPath(outsideNote.note.id, 'all') },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, outsideNote.note.title);
    const dialog = await openDialog(canvasElement, 'Bring back');
    await within(dialog).findByRole('heading', { name: 'Reopen note' });
  },
};

/** A decision request waits for the owner among the notes. */
export const DecisionInList: Story = {
  args: { notes: 'everyGroup', path: notesPath(ownerDecisionNote.note.id) },
};

/** Done: Resolution (Task created, its Task, reason, who) before the observation. */
export const DoneTaskCreated: Story = {
  tags: ['contract'],
  args: { path: notesPath(taskCreatedNote.note.id, 'all') },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, taskCreatedNote.note.title);
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('button', { name: 'Reopen' })).toBeVisible();
    const resolution = canvas.getByRole('heading', { name: 'Resolution' });
    const observation = canvas.getByRole('heading', { name: 'Observation' });
    await expect(
      resolution.compareDocumentPosition(observation) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  },
};

export const Rejected: Story = {
  tags: ['contract'],
  args: { path: notesPath(rejectedNote.note.id, 'all') },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, rejectedNote.note.title);
  },
};

/** Came back: its Task was cancelled. The banner says why; no dated history line. */
export const OpenAgain: Story = {
  tags: ['contract'],
  args: { path: notesPath(reopenedNote.note.id) },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, reopenedNote.note.title);
    const canvas = within(canvasElement);
    await canvas.findByText('Its Task was cancelled');
  },
};

/** Came back: recorded about a Task that has finished since, so no agent of it will handle it. */
export const CameBackFromFinishedTask: Story = {
  tags: ['contract'],
  args: { notes: 'fallback', path: notesPath(fallbackNote.note.id) },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, fallbackNote.note.title);
    await within(canvasElement).findByText('Its Task ended without saying what happened to it');
  },
};

/** Came back: the agent of its Task said it did not do it, and why. */
export const DeclinedByItsTask: Story = {
  tags: ['contract'],
  args: { notes: 'everyGroup', path: notesPath(declinedNote.note.id) },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, declinedNote.note.title);
    const details = canvasElement.querySelector<HTMLElement>('[data-note-details]')!;
    await within(details).findByText('Its Task did not do it');
    await expect(within(details).getAllByText(/must not change/)[0]).toBeVisible();
  },
};

/** P5: changed in two places with outcomes that disagree; open, with both changes shown. */
export const Conflict: Story = {
  tags: ['contract'],
  args: { path: notesPath(conflictNote.note.id) },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, conflictNote.note.title);
    await within(canvasElement.querySelector<HTMLElement>('[data-note-details]')!).findByText(
      'Changed in two places',
    );
  },
};

export const NoNotes: Story = {
  tags: ['contract'],
  args: { notes: 'none', path: notesPath() },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement);
    await within(canvasElement).findByText('No agent notes yet', {}, wait);
  },
};

/**
 * Resolving the selected note under Needs attention: the note stays shown with its new status (the
 * address names it), and the list lets it go.
 */
export const ResolveKeepsSelection: Story = {
  tags: ['contract'],
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    const dialog = await openOverflowDialog(canvasElement, 'Resolve');
    await userEvent.click(within(dialog).getByRole('radio', { name: /Implemented/ }));
    await userEvent.type(within(dialog).getByRole('textbox'), 'Refresh is limited to 10 a minute.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Resolve' }));
    const canvas = within(canvasElement);
    await canvas.findByRole('button', { name: 'Reopen' }, wait);
    await expect(canvas.getByRole('heading', { name: openNote.note.title })).toBeVisible();
    await expect(canvasElement.querySelector(`[data-agent-note="${openNote.note.id}"]`)).toBeNull();
  },
};

/** Resolve: how (with what each kind means), then the Task for task-created, and a reason. */
export const ResolveTaskPicker: Story = {
  tags: ['contract'],
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    const dialog = await openOverflowDialog(canvasElement, 'Resolve');
    await userEvent.click(within(dialog).getByRole('radio', { name: /Task created/ }));
    await within(dialog).findByText(/The Task created to address this note\./);
    await within(dialog).findByText(/Cancelled and finished Tasks cannot be chosen\./);
  },
};

/** Resolve submitted empty: each missing field says what it needs; focus goes to the first. */
export const ResolveValidation: Story = {
  tags: ['contract'],
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    const dialog = await openOverflowDialog(canvasElement, 'Resolve');
    const title = within(dialog).getByRole('heading', { name: 'Resolve note' });
    await waitFor(() => expect(title).toHaveFocus());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Resolve' }));
    await within(dialog).findByText('Enter a reason.');
    await waitFor(() =>
      expect(within(dialog).getByRole('radio', { name: /Implemented/ })).toHaveFocus(),
    );
  },
};

/** No Task that is not cancelled: the Task kinds are offered disabled, saying why. */
export const ResolveTasksUnavailable: Story = {
  tags: ['contract'],
  args: { scenario: 'empty' },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    const dialog = await openOverflowDialog(canvasElement, 'Resolve');
    await expect(within(dialog).getByRole('radio', { name: /Task created/ })).toBeDisabled();
  },
};

/** Two- and three-digit counts, and more notes than one change takes. */
export const LargeCounts: Story = {
  tags: ['contract'],
  args: { notes: 'many', path: notesPath(undefined, 'all') },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement);
    await userEvent.click(
      await within(canvasElement).findByRole('button', { name: /^Filter/ }, wait),
    );
    await within(document.body).findByRole('menuitemradio', { name: /All · 128/ }, wait);
  },
};

/** Reject asks for a reason; the note closes without action. */
export const RejectDialog: Story = {
  tags: ['contract'],
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    const dialog = await openOverflowDialog(canvasElement, 'Reject');
    await within(dialog).findByText(/closed without action/);
  },
};

const fillResolve = async (canvasElement: HTMLElement) => {
  const dialog = await openOverflowDialog(canvasElement, 'Resolve');
  await userEvent.click(within(dialog).getByRole('radio', { name: /Implemented/ }));
  await userEvent.type(within(dialog).getByRole('textbox'), 'Refresh is limited to 10 a minute.');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Resolve' }));

  return dialog;
};

/**
 * The Specification ended after the page was read: the Runtime refuses, the dialog says why and
 * keeps what was entered.
 */
export const RefusedSpecificationEnded: Story = {
  tags: ['contract'],
  args: { refuseChange: 'WORKFLOW_SPECIFICATION_ENDED' },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    const dialog = await fillResolve(canvasElement);
    await within(dialog).findByText(
      'The specification has ended; its notes can no longer be changed.',
      {},
      wait,
    );
    await expect(within(dialog).getByRole('textbox')).toHaveValue(
      'Refresh is limited to 10 a minute.',
    );
  },
};

/** An agent works on the Specification: the shared refusal sentence, not a generic conflict. */
export const RefusedBusy: Story = {
  tags: ['contract'],
  args: { refuseChange: 'WORKFLOW_SPECIFICATION_BUSY' },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    const dialog = await fillResolve(canvasElement);
    await within(dialog).findByText(/busy with another change/, {}, wait);
  },
};

/** The owner's commit after a change failed: said by the note's actions, not silent. */
export const CommitFailed: Story = {
  tags: ['contract'],
  args: { commitFailed: true },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    await fillResolve(canvasElement);
    await within(canvasElement).findByText(/The note is resolved\. .*stays uncommitted/, {}, wait);
  },
};

/**
 * The change's own document operation commit failed: said by the note's actions, with its reason and
 * the CLI retry of that operation (the note event's id).
 */
export const OperationCommitFailed: Story = {
  tags: ['contract'],
  args: { operationCommit: 'failed' },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    await fillResolve(canvasElement);
    await within(canvasElement).findByText(
      /The note is resolved\. Its commit failed \(index-locked\).*cannot be closed until it is\. Retry the commit with “nevo-specflow specs documents retry [^”]+”/,
      {},
      wait,
    );
  },
};

/**
 * The change's document operation commit is still pending: the Engine settles it in the background,
 * as after a document's Save, so nothing is said.
 */
export const OperationCommitPending: Story = {
  tags: ['contract'],
  args: { operationCommit: 'pending' },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    await fillResolve(canvasElement);
    await waitFor(() =>
      expect(within(document.body).queryByRole('dialog')).not.toBeInTheDocument(),
    );
    await expect(within(canvasElement).queryByText(/Its commit failed/)).not.toBeInTheDocument();
  },
};

/** Change target on a closed note: its outcome stays. */
export const RetargetDialog: Story = {
  tags: ['contract'],
  args: { path: notesPath(implementedNote.note.id, 'all') },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, implementedNote.note.title);
    const dialog = await openDialog(canvasElement, 'Change target');
    await within(dialog).findByText(/The note stays done/);
  },
};

/** Reopen asks for a reason (D7). */
export const ReopenDialog: Story = {
  tags: ['contract'],
  args: { path: notesPath(rejectedNote.note.id, 'all') },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, rejectedNote.note.title);
    const dialog = await openDialog(canvasElement, 'Reopen');
    await within(dialog).findByRole('heading', { name: 'Reopen note' });
  },
};

/** A long title and body with a code block wrap; nothing is cut off. */
export const LongBody: Story = {
  tags: ['contract'],
  args: { notes: 'long', path: notesPath(longNote.note.id) },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, longNote.note.title);
  },
};

/*
 * Notes shaped like real ones (several paragraphs, inline code, a long hash, bullets, places): the
 * details' hierarchy and rhythm with realistic content.
 */

/**
 * A new note: recorded by an Implementation attempt, never changed. Its context (what it is about,
 * the Session it was recorded in, when) comes before the actions; its places have their own
 * section; Recorded alone is no History.
 */
export const RealisticNew: Story = {
  tags: ['contract'],
  args: { notes: 'realistic', path: notesPath(outboxNote.note.id) },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, outboxNote.note.title);
    const canvas = within(canvasElement);
    const session = canvas.getByRole('link', { name: 'Implement token exchange' });
    await expect(session).toHaveAttribute(
      'href',
      expect.stringContaining('/sessions/session-impl'),
    );
    await expect(
      session.compareDocumentPosition(canvas.getByRole('button', { name: 'Change plan' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await expect(canvas.getByText(/Implementation · attempt 1$/)).toBeVisible();
    const files = canvas.getByRole('list', { name: 'Source files' });
    await expect(within(files).getAllByRole('listitem')).toHaveLength(3);
    await expect(canvas.queryByRole('heading', { name: 'History' })).toBeNull();
  },
};

/** Moved to its Task by the owner, then resolved by the Task's Implementation. */
export const RealisticResolved: Story = {
  tags: ['contract'],
  args: { notes: 'realistic', path: notesPath(cookieNote.note.id, 'all') },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, cookieNote.note.title);
    const canvas = within(canvasElement);
    const history = canvas.getByRole('heading', { name: 'History' });
    await expect(
      canvas.getByRole('heading', { name: 'Source files' }).compareDocumentPosition(history) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  },
};

/** Open again: its resolving Task was cancelled. */
export const RealisticOpenAgain: Story = {
  tags: ['contract'],
  args: { notes: 'realistic', path: notesPath(reopenedNote.note.id) },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, reopenedNote.note.title);
  },
};

/** About a Task, recorded in an ad-hoc conversation (a Session source). */
export const RealisticSessionSource: Story = {
  tags: ['contract'],
  args: { notes: 'realistic', path: notesPath(retryHeaderNote.note.id) },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, retryHeaderNote.note.title);
    const canvas = within(canvasElement);
    await expect(
      canvas.getAllByRole('link', { name: 'Rate-limit session refresh' })[0]!,
    ).toBeVisible();
    await expect(canvas.getByRole('link', { name: 'Review security scenarios' })).toBeVisible();
    await expect(canvas.getByText('Agent conversation')).toBeVisible();
  },
};

const ended = 'The specification has ended; its notes can no longer be changed.';

/** An ended Specification: no actions, one line saying why. */
export const EndedSpecification: Story = {
  tags: ['contract'],
  args: { scenario: 'completed' },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    const canvas = within(canvasElement);
    await canvas.findByText(ended, {}, wait);
    await expect(canvas.queryByRole('group', { name: 'Note actions' })).toBeNull();
    await expect(canvas.queryByRole('checkbox')).toBeNull();
  },
};

/** The notes could not be read: the Sessions list's Alert with Retry. */
export const LoadError: Story = {
  tags: ['contract'],
  args: { loadError: true, path: notesPath() },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement);
    const alert = await within(canvasElement).findByRole('alert', {}, wait);
    await within(alert).findByRole('button', { name: 'Retry' });
  },
};

export const PhoneList: Story = {
  tags: ['contract'],
  globals: phone,
  args: { path: notesPath() },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement);
    await within(canvasElement).findByRole('button', { name: openNote.note.title }, wait);
  },
};

/** A note as a stacked screen; Back returns to the list with its view and its scroll. */
export const PhoneDetailsBack: Story = {
  tags: ['contract'],
  globals: phone,
  args: { notes: 'long', path: notesPath(undefined, 'all') },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const last = await canvas.findByRole('button', { name: rejectedNote.note.title }, wait);
    const viewport = last
      .closest<HTMLElement>('[data-tree-pane]')!
      .querySelector<HTMLElement>(
        '[data-slot="scroll-area-viewport"], [data-radix-scroll-area-viewport]',
      );
    last.scrollIntoView();
    const top = viewport?.scrollTop ?? 0;
    await userEvent.click(last);
    await canvas.findByRole('heading', { name: rejectedNote.note.title, level: 1 }, wait);
    // The header names the screen by its type; the title is the body's heading only.
    const identity = canvasElement.querySelector('[data-narrow-identity]');
    await expect(identity?.textContent).toContain('Note');
    await expect(identity?.textContent).not.toContain(rejectedNote.note.title);
    await userEvent.click(canvas.getAllByRole('button', { name: 'Back to Notes' })[0]!);
    const back = await canvas.findByRole('button', { name: rejectedNote.note.title }, wait);
    await expect(canvas.getByRole('button', { name: 'Filter: All' })).toBeVisible();
    const restored = back
      .closest<HTMLElement>('[data-tree-pane]')!
      .querySelector<HTMLElement>(
        '[data-slot="scroll-area-viewport"], [data-radix-scroll-area-viewport]',
      );
    await expect(restored?.scrollTop ?? 0).toBe(top);
  },
};

/** Resolve on the stacked screen: the dialog with its Task picker at phone width. */
export const PhoneResolveDialog: Story = {
  tags: ['contract'],
  globals: phone,
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    const dialog = await openOverflowDialog(canvasElement, 'Resolve');
    await userEvent.click(within(dialog).getByRole('radio', { name: /Task created/ }));
    await within(dialog).findByText(/The Task created to address this note\./);
  },
};

export const PhoneLongBody: Story = {
  tags: ['contract'],
  globals: phone,
  args: { notes: 'long', path: notesPath(longNote.note.id) },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole(
      'heading',
      { name: longNote.note.title, level: 1 },
      wait,
    );
    // The code block scrolls inside itself; the page never scrolls sideways.
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
      document.documentElement.clientWidth,
    );
  },
};

const overviewReady = async (canvasElement: HTMLElement) => {
  await within(canvasElement).findByRole('heading', { name: 'Single sign-on', level: 1 }, wait);
};

/** Overview: the note that needs attention first, then closed ones; counts and All notes. */
export const OverviewMixed: Story = {
  tags: ['contract'],
  args: { notes: 'mixed', path: '/specs/sso?collection=current' },
  play: async ({ canvasElement }) => {
    await overviewReady(canvasElement);
    const section = await within(canvasElement).findByRole('region', { name: 'Agent notes' }, wait);
    await waitFor(() => expect(within(section).getAllByRole('listitem')).toHaveLength(3));
    await expect(within(section).getByText('1 of 4 needs attention')).toBeVisible();
  },
};

/** Overview with closed notes only. */
export const OverviewOnlyClosed: Story = {
  tags: ['contract'],
  args: { notes: 'closed', path: '/specs/sso?collection=current' },
  play: async ({ canvasElement }) => {
    await overviewReady(canvasElement);
    const section = await within(canvasElement).findByRole('region', { name: 'Agent notes' }, wait);
    await expect(within(section).getByText('3')).toBeVisible();
  },
};

/** No notes: no section, as before. */
export const OverviewNone: Story = {
  tags: ['contract'],
  args: { notes: 'none', path: '/specs/sso?collection=current' },
  play: async ({ canvasElement }) => {
    await overviewReady(canvasElement);
    await expect(within(canvasElement).queryByRole('region', { name: 'Agent notes' })).toBeNull();
  },
};
