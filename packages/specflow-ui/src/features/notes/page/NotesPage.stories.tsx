import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { ControlCenterApp } from '../../tasks/overview/ControlCenterApp.stories-support';
import type { ControlCenterScenario } from '../../tasks/overview/controlCenter.stories-support';
import type { AppLocale } from '../../../i18n';
import { AgentNotesMockProvider } from './NotesSource';
import type { NoteActionRequest } from './NoteDetails';
import type { AgentNoteEntry } from './noteEntries';
import {
  allNoteEntries,
  closedNoteEntries,
  conflictNote,
  mixedNoteEntries,
  openNote,
  rejectedNote,
  reopenedNote,
  taskCreatedNote,
  implementedNote,
  longNote,
} from './noteEntries.stories-support';

/*
 * MOCK (#350 S2, owner acceptance): the Specification's Notes page and the Overview preview in the
 * routed application (shell, navigation, Overview) of the control center's "Single sign-on"
 * Specification. Notes and their states are fixtures (no S1 backend yet).
 */

const notesSets = {
  all: allNoteEntries,
  mixed: mixedNoteEntries,
  closed: closedNoteEntries,
  noRejected: [openNote, taskCreatedNote, implementedNote],
  long: [longNote, ...allNoteEntries],
  none: [],
} satisfies Record<string, readonly AgentNoteEntry[]>;

interface NotesMockArgs {
  readonly notes: keyof typeof notesSets;
  readonly path: string;
  readonly locale?: AppLocale;
  readonly action?: NoteActionRequest;
  readonly showValidation?: boolean;
  /** The Specification's state in the shell (`empty`: no Tasks; `completed`: ended). */
  readonly scenario?: ControlCenterScenario;
  readonly specEnded?: boolean;
  readonly loadError?: boolean;
}

function NotesMock({
  notes,
  path,
  locale,
  action,
  showValidation,
  scenario = 'waiting',
  specEnded,
  loadError,
}: NotesMockArgs) {
  return (
    <AgentNotesMockProvider
      entries={notesSets[notes]}
      initialAction={action}
      showValidation={showValidation}
      specEnded={specEnded}
      loadError={loadError}
    >
      <ControlCenterApp scenario={scenario} path={path} locale={locale} />
    </AgentNotesMockProvider>
  );
}

const notesPath = (noteId?: string, status?: string) =>
  `/specs/sso/notes${noteId ? `/${noteId}` : ''}?collection=current${status ? `&status=${status}` : ''}`;

const meta = {
  title: 'SpecFlow/Screens/Specification Notes (mock)',
  component: NotesMock,
  parameters: { layout: 'fullscreen' },
  args: { notes: 'all', path: notesPath(openNote.note.id) },
  argTypes: {
    notes: { control: 'inline-radio', options: Object.keys(notesSets) },
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
    path: { control: 'text' },
  },
} satisfies Meta<typeof NotesMock>;
export default meta;
type Story = StoryObj<typeof meta>;

const wait = { timeout: 10_000 };

const pageReady = async (canvasElement: HTMLElement, noteTitle?: string) => {
  const canvas = within(canvasElement);
  await canvas.findByRole('heading', { name: 'Notes', level: 1 }, wait);
  if (noteTitle) {
    await canvas.findByRole('heading', { name: noteTitle }, wait);
  }
};

/** Open filter, the newest open note's neighbour selected (desktop: list and details side by side). */
export const Default: Story = {};

export const OpenSelected: Story = {
  tags: ['contract'],
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('radio', { name: /Open\s*5/ })).toBeChecked();
    await expect(canvas.getByRole('button', { name: 'Resolve' })).toBeVisible();
  },
};

/** Done filter: resolved as Task created, with the Task, reason, who and the commit. */
export const DoneTaskCreated: Story = {
  tags: ['contract'],
  args: { path: notesPath(taskCreatedNote.note.id, 'done') },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, taskCreatedNote.note.title);
    await expect(within(canvasElement).getByRole('button', { name: 'Reopen' })).toBeVisible();
  },
};

export const Rejected: Story = {
  tags: ['contract'],
  args: { path: notesPath(rejectedNote.note.id, 'rejected') },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, rejectedNote.note.title);
  },
};

/** Effective status (P2): resolved by a Task that was cancelled since, so open again, with why. */
export const OpenAgain: Story = {
  tags: ['contract'],
  args: { path: notesPath(reopenedNote.note.id) },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, reopenedNote.note.title);
    await within(canvasElement).findByText('Needs handling again');
  },
};

/** P5: changed in two places; neither change wins, the note is open with both shown. */
export const Conflict: Story = {
  tags: ['contract'],
  args: { path: notesPath(conflictNote.note.id) },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, conflictNote.note.title);
    await within(canvasElement).findByText('Changed in two places');
  },
};

export const NoNotes: Story = {
  tags: ['contract'],
  args: { notes: 'none', path: notesPath() },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement);
    await within(canvasElement).findByText('No agent notes yet');
  },
};

export const EmptyFilter: Story = {
  tags: ['contract'],
  args: { notes: 'noRejected', path: notesPath(undefined, 'rejected') },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement);
    await within(canvasElement).findByText('No rejected notes.');
  },
};

export const PhoneList: Story = {
  tags: ['contract'],
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  args: { path: notesPath() },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement);
    await within(canvasElement).findByRole('button', { name: openNote.note.title }, wait);
  },
};

export const PhoneDetails: Story = {
  tags: ['contract'],
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  args: { path: notesPath(reopenedNote.note.id) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('heading', { name: reopenedNote.note.title, level: 1 }, wait);
    await expect(canvas.getAllByRole('button', { name: 'Back to Notes' }).length).toBeGreaterThan(
      0,
    );
  },
};

/** Resolve: how (with what each kind means), the Task for task-created/updated, a reason. */
export const ResolveDialog: Story = {
  tags: ['contract'],
  args: { action: { kind: 'resolve', noteId: openNote.note.id } },
  play: async () => {
    const dialog = await within(document.body).findByRole('dialog', {}, wait);
    await within(dialog).findByText('How was it handled?');
  },
};

/** The same dialog after Resolve with nothing filled in: each missing field says what it needs. */
export const ResolveDialogValidation: Story = {
  tags: ['contract'],
  args: { action: { kind: 'resolve', noteId: openNote.note.id }, showValidation: true },
  play: async () => {
    const dialog = await within(document.body).findByRole('dialog', {}, wait);
    await within(dialog).findByText('Enter a reason.');
  },
};

/** Resolve as Task created: the Task picker appears, with what the Task is for. */
export const ResolveTaskCreatedDialog: Story = {
  tags: ['contract'],
  args: { action: { kind: 'resolve', noteId: openNote.note.id, resolution: 'task-created' } },
  play: async () => {
    const dialog = await within(document.body).findByRole('dialog', {}, wait);
    await within(dialog).findByText('The Task created to address this note.');
  },
};

/** Change target on an open note: it stays open; agents working on the new target see it. */
export const RetargetDialog: Story = {
  tags: ['contract'],
  args: { action: { kind: 'retarget', noteId: openNote.note.id } },
  play: async () => {
    const dialog = await within(document.body).findByRole('dialog', {}, wait);
    await within(dialog).findByText(/It stays open/);
  },
};

/** Change target on a done note: it stays done; only what it is about changes. */
export const RetargetDoneDialog: Story = {
  tags: ['contract'],
  args: {
    path: notesPath(taskCreatedNote.note.id, 'done'),
    action: { kind: 'retarget', noteId: taskCreatedNote.note.id },
  },
  play: async () => {
    const dialog = await within(document.body).findByRole('dialog', {}, wait);
    await within(dialog).findByText('The note stays done. Only what it is about changes.');
  },
};

export const RejectDialog: Story = {
  tags: ['contract'],
  args: { action: { kind: 'reject', noteId: openNote.note.id } },
  play: async () => {
    const dialog = await within(document.body).findByRole('dialog', {}, wait);
    await within(dialog).findByRole('heading', { name: 'Reject note' });
  },
};

/** Reopen asks for a reason (D7). */
export const ReopenDialog: Story = {
  tags: ['contract'],
  args: {
    path: notesPath(rejectedNote.note.id, 'rejected'),
    action: { kind: 'reopen', noteId: rejectedNote.note.id },
  },
  play: async () => {
    const dialog = await within(document.body).findByRole('dialog', {}, wait);
    await within(dialog).findByRole('heading', { name: 'Reopen note' });
  },
};

/** No Task that is not cancelled: the Task kinds are offered disabled, saying why. */
export const ResolveTasksUnavailable: Story = {
  tags: ['contract'],
  args: { scenario: 'empty', action: { kind: 'resolve', noteId: openNote.note.id } },
  play: async () => {
    const dialog = await within(document.body).findByRole('dialog', {}, wait);
    await expect(within(dialog).getByRole('radio', { name: /Task created/ })).toBeDisabled();
  },
};

/** The dialog opens on its title (no option looks chosen); a failed submit focuses the first error. */
export const ResolveDialogFocus: Story = {
  tags: ['contract'],
  args: { action: { kind: 'resolve', noteId: openNote.note.id } },
  play: async () => {
    const dialog = await within(document.body).findByRole('dialog', {}, wait);
    const title = within(dialog).getByRole('heading', { name: 'Resolve note' });
    await waitFor(() => expect(title).toHaveFocus());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Resolve' }));
    await waitFor(() =>
      expect(within(dialog).getByRole('radio', { name: /Implemented/ })).toHaveFocus(),
    );
  },
};

/** A long title and body wrap; nothing is cut off. */
export const LongBody: Story = {
  tags: ['contract'],
  args: { notes: 'long', path: notesPath(longNote.note.id) },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, longNote.note.title);
  },
};

export const LongBodyPhone: Story = {
  tags: ['contract'],
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  args: { notes: 'long', path: notesPath(longNote.note.id) },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole(
      'heading',
      { name: longNote.note.title, level: 1 },
      wait,
    );
  },
};

const ended = 'The specification has ended; its notes can no longer be changed.';

/** An ended Specification: no actions, one line saying why. */
export const EndedSpecification: Story = {
  tags: ['contract'],
  args: { scenario: 'completed', specEnded: true },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement, openNote.note.title);
    const canvas = within(canvasElement);
    await canvas.findByText(ended);
    await expect(canvas.queryByRole('button', { name: 'Resolve' })).toBeNull();
  },
};

export const EndedSpecificationPhone: Story = {
  tags: ['contract'],
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  args: { scenario: 'completed', specEnded: true },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText(ended, {}, wait);
  },
};

/** A dialog reached on an ended Specification says why instead of offering the form. */
export const EndedSpecificationDialog: Story = {
  tags: ['contract'],
  args: {
    scenario: 'completed',
    specEnded: true,
    action: { kind: 'resolve', noteId: openNote.note.id },
  },
  play: async () => {
    const dialog = await within(document.body).findByRole('dialog', {}, wait);
    await within(dialog).findByText(ended);
    await expect(within(dialog).queryByRole('textbox')).toBeNull();
  },
};

/** The notes could not be read: the Sessions list's Alert with Retry. */
export const LoadError: Story = {
  tags: ['contract'],
  args: { loadError: true, path: notesPath() },
  play: async ({ canvasElement }) => {
    await pageReady(canvasElement);
    const alert = await within(canvasElement).findByRole('alert');
    await within(alert).findByRole('button', { name: 'Retry' });
  },
};

export const LoadErrorPhone: Story = {
  tags: ['contract'],
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  args: { loadError: true, path: notesPath() },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText('The notes could not be loaded.', {}, wait);
  },
};

const overviewReady = async (canvasElement: HTMLElement) => {
  await within(canvasElement).findByRole('heading', { name: 'Single sign-on', level: 1 }, wait);
};

/** Overview: one open note first, then the two latest closed; counts and All notes in the header. */
export const OverviewMixed: Story = {
  tags: ['contract'],
  args: { notes: 'mixed', path: '/specs/sso?collection=current' },
  play: async ({ canvasElement }) => {
    await overviewReady(canvasElement);
    const section = await within(canvasElement).findByRole('region', { name: 'Agent notes' }, wait);
    await waitFor(() => expect(within(section).getAllByRole('listitem')).toHaveLength(3));
  },
};

/** Overview with no open note: the three most recently closed. */
export const OverviewOnlyClosed: Story = {
  tags: ['contract'],
  args: { notes: 'closed', path: '/specs/sso?collection=current' },
  play: async ({ canvasElement }) => {
    await overviewReady(canvasElement);
    await within(canvasElement).findByText('0 open · 3 total', {}, wait);
  },
};

/** Overview with many open notes: the three newest open ones. */
export const OverviewManyOpen: Story = {
  tags: ['contract'],
  args: { notes: 'all', path: '/specs/sso?collection=current' },
  play: async ({ canvasElement }) => {
    await overviewReady(canvasElement);
    await within(canvasElement).findByText('5 open · 8 total', {}, wait);
  },
};

/** No notes: no section, as today. */
export const OverviewNone: Story = {
  tags: ['contract'],
  args: { notes: 'none', path: '/specs/sso?collection=current' },
  play: async ({ canvasElement }) => {
    await overviewReady(canvasElement);
    await expect(within(canvasElement).queryByRole('region', { name: 'Agent notes' })).toBeNull();
  },
};
