import { useMemo } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, userEvent, within } from 'storybook/test';
import {
  draftsGate as scopeDraftsGate,
  lastDraftFails,
  specificationNotesGate,
  testPlanDraftsGate,
} from '../execution/projections.stories-support';
import { RoutedSpecificationApp, type ControlCenterPage } from './ControlCenterApp.stories-support';
import { settleViewport } from '../../../test-support/viewportSettle.stories-support';
import {
  earlyCatalogue,
  earlyDocumentApi,
  earlyDraftsGateProjection,
  earlyProjection,
  earlyTaskList,
  earlyWorkspace,
  type EarlyScenario,
} from './overviewEarly.stories-support';

/** The routed application in one early state of the Specification (faked Runtime ports only). */
function EarlyOverviewApp({
  scenario,
  page = 'overview',
  draftsGate,
  locale = 'en',
}: {
  readonly scenario: EarlyScenario;
  readonly page?: ControlCenterPage;
  /**
   * The breakdown's drafts gate (#361), at `tasks-created`: how many drafts the breakdown created
   * and how many of them still hold only their initial content.
   */
  readonly draftsGate?: {
    readonly drafts: number;
    readonly failing: number;
    /**
     * `test-plan`: the gate asks each draft for a Test plan document (another document type);
     * `last-fails`: only the last draft fails the Task scope gate (the others have their scope);
     * `notes`: every draft has its scope, and `failing` agent notes about the whole Specification
     * are open (the `notes` gate, #374).
     */
    readonly gate?: 'test-plan' | 'last-fails' | 'notes';
  };
  readonly locale?: 'en' | 'pl';
}) {
  const source = useMemo(
    () =>
      draftsGate
        ? {
            workspace: () => earlyWorkspace('tasks-created', draftsGate.drafts),
            projection: () =>
              earlyDraftsGateProjection(
                draftsGate.failing,
                draftsGate.drafts,
                draftsGate.gate === 'notes'
                  ? [scopeDraftsGate(0), specificationNotesGate(draftsGate.failing)]
                  : draftsGate.gate === 'test-plan'
                    ? testPlanDraftsGate(draftsGate.failing)
                    : draftsGate.gate === 'last-fails'
                      ? lastDraftFails(draftsGate.drafts)
                      : scopeDraftsGate(draftsGate.failing),
              ),
            taskList: () => earlyTaskList('tasks-created', draftsGate.drafts),
            documents: earlyDocumentApi,
            catalogue: earlyCatalogue,
          }
        : {
            workspace: () => earlyWorkspace(scenario),
            projection: () => earlyProjection(scenario),
            taskList: () => earlyTaskList(scenario),
            documents: earlyDocumentApi,
            catalogue: earlyCatalogue,
          },
    [scenario, draftsGate],
  );

  return <RoutedSpecificationApp source={source} page={page} locale={locale} />;
}

/**
 * The Specification Overview in its early states (accepted variant E): no Requires attention
 * without items; Tasks, Sessions and Documents always in their place, each with an inline empty
 * state while empty; Now with the step's purpose and its position in the workflow.
 */
/**
 * The Now's position: the phase bar replaces the step track (O4 = D), one image named by the step's
 * position and the current phase (specification-overview.md, Now).
 */
async function expectPhase(canvasElement: HTMLElement, name: string) {
  await expect(
    await within(canvasElement).findByRole('img', { name }, { timeout: 5000 }),
  ).toHaveAttribute('data-now-phase-bar');
}

const meta = {
  title: 'SpecFlow/Screens/Specification Overview early states',
  component: EarlyOverviewApp,
  parameters: { layout: 'fullscreen' },
  args: { scenario: 'write-spec', page: 'overview' },
  argTypes: {
    scenario: {
      control: 'select',
      options: [
        'not-started',
        'not-started-bare',
        'requirements',
        'write-spec',
        'write-spec-retry',
        'write-spec-gate',
        'write-spec-session',
        'breakdown',
        'tasks-created',
        'ready',
        'waiting',
        'completed',
        'abandoned',
      ],
    },
    page: { control: 'inline-radio', options: ['overview', 'tasks'] },
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
  },
} satisfies Meta<typeof EarlyOverviewApp>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Just created: Start workflow, "First step · â€¦", every section with its empty state. */
export const NotStarted: Story = {
  tags: ['contract'],
  args: { scenario: 'not-started' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole('button', { name: 'Run with agent' })).toBeVisible();
    await expect(canvas.getByText('First step · Gather requirements')).toBeVisible();
    await expect(canvas.queryByText('Requires attention')).toBeNull();
    // Without Tasks the section keeps the step line in place of a title.
    await expect(
      canvas.getByText('The "Break the solution down" step (4 of 7) creates the tasks.'),
    ).toBeVisible();
    await expect(canvas.getByText('This specification has no sessions yet.')).toBeVisible();
    // New session is the Sessions section's own action, never beside Start workflow.
    const newSession = canvas.getByRole('button', { name: 'New session' });
    await expect(newSession.closest('[data-workflow-now]')).toBeNull();
    // Every document is only its initial content: the header says it once, the rows say nothing.
    await expect(canvas.getByText('5 · initial content only')).toBeVisible();
    await expect(canvas.queryByText('Initial content only')).toBeNull();
  },
};

/**
 * A real project just created, without a written goal and with Sessions turned off (audit finding
 * 14): no goal under the title, no New session.
 */
export const NotStartedBare: Story = {
  tags: ['contract'],
  args: { scenario: 'not-started-bare' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole('button', { name: 'Run with agent' })).toBeVisible();
    await expect(canvas.queryByRole('button', { name: 'New session' })).toBeNull();
    await expect(
      canvas.getByRole('img', { name: 'Not started, 7 steps. First step: Gather requirements' }),
    ).toBeVisible();
  },
};

/** Writing the Specification by hand: Step 2 of 7 in Preparation, two documents still templates. */
export const WriteSpec: Story = {
  tags: ['contract'],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole('button', { name: 'Finish step' })).toBeVisible();
    await expectPhase(canvasElement, 'Step 2 of 7: Write the Specification · Preparation');
    // A first attempt is not named; the step id and revision are in the Workflow inspector only.
    // With the phase bar the step's title is Now's heading.
    const now = canvasElement.querySelector<HTMLElement>('[data-workflow-now]')!;
    // The step's purpose is the Workflow panel's, never Now's (owner, 2026-12-11).
    await expect(
      within(now).queryByText('Documents that state what to build and how to tell it is done.'),
    ).toBeNull();
    await expect(now).not.toHaveTextContent(/Attempt|rev 1/);
    await expect(within(now).getByText(/^In progress since .+ · started by you$/)).toBeVisible();
    await expect(canvas.getAllByText('Initial content only')).toHaveLength(2);
    // No document gates on this step (the shipped workflows): no "Done when", no relation labels.
    await expect(now.querySelector('[data-now-done-when]')).toBeNull();
    await expect(within(now).queryByText(/Done (with .+ )?when/)).toBeNull();
    await expect(canvas.queryByText(/needed to (finish|start)|used in/i)).toBeNull();
  },
};

/** The second attempt of a step (after a return) names its attempt. */
export const WriteSpecRetry: Story = {
  tags: ['contract'],
  args: { scenario: 'write-spec-retry' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText(/^Attempt 2 · in progress since /)).toBeVisible();
  },
};

/**
 * An exit gate names a document: opening it is the main action, Finish step stays beside it, and
 * the line above says what is missing.
 */
export const WriteSpecGate: Story = {
  tags: ['contract'],
  args: { scenario: 'write-spec-gate' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const open = await canvas.findByRole('button', { name: 'Open behaviour.md' });
    const actions = open.closest<HTMLElement>('[data-slot="workflow-actions"]')!;
    await expect(
      within(actions)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Open behaviour.md', 'Finish step']);
    await expect(
      canvas.getByText('Add the Acceptance section to behaviour.md to finish.'),
    ).toBeVisible();
    // Documents: content state and relation are separate facts, named together when both apply.
    await expect(canvas.getByText('Needed to finish this step')).toBeInTheDocument();
    await expect(
      canvas.getByText('Initial content only · needed to start Design the solution'),
    ).toBeInTheDocument();
    await expect(canvas.getAllByText('Initial content only')).toHaveLength(1);
  },
};

/** Break the solution down before any Task exists: New task is the one secondary action. */
export const Breakdown: Story = {
  tags: ['contract'],
  args: { scenario: 'breakdown' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const finish = await canvas.findByRole('button', { name: 'Finish step' });
    const actions = finish.closest<HTMLElement>('[data-slot="workflow-actions"]')!;
    await expect(
      within(actions)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Finish step', 'New task']);
    await expectPhase(canvasElement, 'Step 4 of 7: Break the solution down · Preparation');
    await userEvent.click(within(actions).getByRole('button', { name: 'New task' }));
    // The dialog is portalled to the document body.
    await expect(
      await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: 'New task' }),
    ).toBeVisible();
  },
};

/** With the one Session working on the Specification. */
export const WithSession: Story = {
  tags: ['contract'],
  args: { scenario: 'write-spec-session' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole('button', { name: 'Write the cutoff Specification documents' }),
    ).toBeVisible();
    await expect(canvas.queryByText('This specification has no sessions yet.')).toBeNull();
  },
};

/** The breakdown created the first drafts: the Tasks section fills in its place. */
export const TasksCreated: Story = {
  tags: ['contract'],
  args: { scenario: 'tasks-created' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // The Tasks section lists the drafts as Task rows instead of its step line.
    await expect(await canvas.findByRole('list', { name: 'Needs approval' })).toBeVisible();
    await expect(canvas.queryByText(/creates the tasks\.$/)).toBeNull();
    await expectPhase(canvasElement, 'Step 4 of 7: Break the solution down · Preparation');
  },
};

/** The wait step: the phase bar is on Execution; the Task progress leads below it. */
export const Waiting: Story = {
  tags: ['contract'],
  args: { scenario: 'waiting' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expectPhase(canvasElement, 'Step 6 of 7: Implement · Execution');
    await expect(
      canvas.getByRole('img', { name: /^0 of 2 tasks done · 2 (running|started)/ }),
    ).toBeVisible();
    // Now offers no New task at the wait (the Tasks section keeps its own quiet one).
    const now = canvasElement.querySelector<HTMLElement>('[data-workflow-now]')!;
    await expect(within(now).queryByRole('button', { name: 'New task' })).toBeNull();
  },
};

/**
 * The phase bar spans the Now's content, and so does the Task progress line below it ("5 of 12 tasks
 * done · 1 running · 4 ready"), its label line as wide as its bar, at every pane width (owner visual
 * review, 2026-12-11). The workspace pane decides the layout, not the viewport: narrower than 48rem
 * at 375, 412 and 768 px, wider at 1024, 1280 and 1920 px.
 */
export const NowProgressWidth: Story = {
  tags: ['contract', '!autodocs'],
  args: { scenario: 'waiting' },
  play: async ({ canvasElement }) => {
    await expectPhase(canvasElement, 'Step 6 of 7: Implement · Execution');
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const now = () => canvasElement.querySelector<HTMLElement>('[data-workflow-now]')!;
    try {
      for (const width of [375, 412, 768, 1024, 1280, 1920]) {
        await settleViewport(width, 900);
        const pane = now()
          .closest<HTMLElement>('[class~="@container/app-content"]')!
          .getBoundingClientRect().width;
        await expect(pane < 48 * rem).toBe(width <= 768);
        if (width <= 768) {
          // Stacked, the pane follows the viewport less the sheet's edges (768 → 734 px), so each
          // width measures its own layout, not the previous one's.
          await expect(Math.abs(pane - (width - 34))).toBeLessThan(1);
        }

        // The Now's content: the phase bar spans it.
        const content = now()
          .querySelector<HTMLElement>('[data-now-phase-bar]')!
          .getBoundingClientRect().width;
        for (const block of now().querySelectorAll<HTMLElement>('[data-now-tasks-progress]')) {
          const blockWidth = block.getBoundingClientRect().width;
          const labels = block.firstElementChild!.getBoundingClientRect();
          const bar = block.querySelector<HTMLElement>('[role="img"]')!.getBoundingClientRect();
          await expect(Math.abs(labels.left - bar.left)).toBeLessThan(1);
          await expect(Math.abs(labels.right - bar.right)).toBeLessThan(1);
          await expect(Math.abs(blockWidth - content)).toBeLessThan(1);
        }
      }
    } finally {
      await settleViewport();
    }
  },
};

/** The workflow completed: every segment of the track is done. */
export const Completed: Story = {
  tags: ['contract'],
  args: { scenario: 'completed' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole('img', { name: 'All 7 steps · completed' })).toBeVisible();
    // The Tasks of a completed workflow are done, not drafts.
    await expect(canvas.queryByText(/0 of 2/)).toBeNull();
    // Once the run ended no gate relates a document: only the content state stays.
    await expect(canvas.getAllByText('Initial content only')).toHaveLength(2);
  },
};

/** Step 1 just started: the first segment is current, nothing before it. */
export const Requirements: Story = {
  tags: ['contract'],
  args: { scenario: 'requirements' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expectPhase(canvasElement, 'Step 1 of 7: Gather requirements · Preparation');
    await expect(canvas.getByRole('button', { name: 'Finish step' })).toBeVisible();
    // Now offers no New task before the breakdown (the Tasks section keeps its own quiet one).
    const now = canvasElement.querySelector<HTMLElement>('[data-workflow-now]')!;
    await expect(within(now).queryByRole('button', { name: 'New task' })).toBeNull();
  },
};

/** A step finished; the next one is ready: Start is the only action, the track is on that step. */
export const Ready: Story = {
  tags: ['contract'],
  args: { scenario: 'ready' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole('button', { name: 'Start Design the solution' }),
    ).toBeVisible();
    await expect(canvas.getByText('Ready to start')).toBeVisible();
    await expectPhase(canvasElement, 'Step 3 of 7: Design the solution · Preparation');
  },
};

/**
 * An abandoned workflow: its reason under the title and no step track. The Engine's outline names
 * no step once the run ended, so "Ended at step N of M" cannot be shown without a new fact.
 */
export const Abandoned: Story = {
  tags: ['contract'],
  args: { scenario: 'abandoned' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText('The relevance cutoff moved to the search ranking rework.'),
    ).toBeVisible();
    const now = canvas.getByRole('region', { name: 'Now' });
    await expect(within(now).queryByRole('img')).toBeNull();
  },
};

/** The overview document open beside the Overview. */
export const DocumentOpen: Story = {
  tags: ['contract'],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole('button', { name: /^overview\.md/ }));
    await expect(await canvas.findByText('Source: GitHub issue #156.')).toBeInTheDocument();
  },
};

/** The empty Tasks page names the same step as the Overview, and keeps the New task hint. */
export const TasksPageEmpty: Story = {
  tags: ['contract'],
  args: { scenario: 'not-started', page: 'tasks' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText(
        'The "Break the solution down" step (4 of 7) creates the tasks. You can also create them now with New task.',
      ),
    ).toBeVisible();
  },
};

/** The empty Tasks page of an ended workflow: like the Overview, nothing more is promised. */
export const TasksPageEmptyEnded: Story = {
  tags: ['contract'],
  args: { scenario: 'abandoned', page: 'tasks' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('No tasks were created')).toBeVisible();
    await expect(canvas.queryByText(/yet|appear here once|creates the tasks/)).toBeNull();
  },
};

/** The action row of Now, each button with its DS variant (from its recipe's fill). */
function nowActionRow(canvasElement: HTMLElement) {
  const actions = canvasElement.querySelector<HTMLElement>('[data-slot="workflow-actions"]')!;

  return within(actions)
    .getAllByRole('button')
    .map((button) => [
      button.textContent,
      button.classList.contains('bg-action-primary')
        ? 'primary'
        : button.classList.contains('bg-action-secondary')
          ? 'secondary'
          : 'ghost',
    ]);
}

/**
 * The breakdown's drafts gate is unmet (#361): "Done when" lists the two drafts that hold only
 * their initial content as links; opening the first is the main action, Finish step stays beside it
 * and New task is a quiet button, never the primary. ⋯ keeps its place in the card header.
 */
export const DraftsGate: Story = {
  tags: ['contract'],
  args: { scenario: 'tasks-created', draftsGate: { drafts: 2, failing: 2 } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('button', { name: 'Prepare scope' });
    await expect(nowActionRow(canvasElement)).toEqual([
      ['Prepare scope', 'primary'],
      ['Finish step', 'secondary'],
      ['New task', 'ghost'],
    ]);
    const drafts = canvasElement.querySelector<HTMLElement>('[data-gate-drafts]')!;
    await expect(drafts.closest('li')).toHaveTextContent(
      'not yet · 2 tasks have initial content only:',
    );
    await expect(
      within(drafts)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Calibrate and document the cutoff', 'Drop vector-only hits below minSimilarity']);
    await expect(
      canvasElement.querySelector(
        '[data-slot="workflow-actions"] [aria-label="Workflow operations"]',
      ),
    ).toBeNull();
  },
};

/** Five drafts fail it: the first three, then "Show 2 more". */
export const DraftsGateMany: Story = {
  tags: ['capture'],
  args: { scenario: 'tasks-created', draftsGate: { drafts: 5, failing: 5 } },
};

/** Five drafts fail it, the list expanded. */
export const DraftsGateManyExpanded: Story = {
  tags: ['capture'],
  args: { scenario: 'tasks-created', draftsGate: { drafts: 5, failing: 5 } },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByRole('button', { name: 'Show 2 more' }, { timeout: 10000 }),
    );
  },
};

/** The Finish dialog lists the same drafts under the gate of the chosen result. */
export const DraftsGateFinish: Story = {
  tags: ['capture'],
  args: { scenario: 'tasks-created', draftsGate: { drafts: 2, failing: 2 } },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByRole('button', { name: 'Finish step' }, { timeout: 10000 }),
    );
  },
};

/** Every draft has its scope: the gate is a met check and Finish step leads again. */
export const DraftsGateMet: Story = {
  tags: ['contract'],
  args: { scenario: 'tasks-created', draftsGate: { drafts: 2, failing: 0 } },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('button', { name: 'Finish step' }, { timeout: 10000 });
    await expect(nowActionRow(canvasElement)).toEqual([
      ['Finish step', 'primary'],
      ['New task', 'secondary'],
    ]);
    await expect(canvasElement.querySelector('[data-gate-drafts]')).toBeNull();
  },
};

/**
 * A drafts gate on another document type (#361 review): each draft needs a Test plan document with
 * a Verification section, past its initial content. "Open task" opens the first failing draft.
 */
export const DraftsGateTestPlan: Story = {
  tags: ['capture'],
  args: { scenario: 'tasks-created', draftsGate: { drafts: 3, failing: 2, gate: 'test-plan' } },
};

/**
 * Three drafts, only the last at its initial content; the owner unticks it in the Finish dialog:
 * the finish cancels it, so the gate is met and Finish step is available (#361 review).
 */
export const DraftsGateFinishUnticked: Story = {
  tags: ['capture'],
  args: { scenario: 'tasks-created', draftsGate: { drafts: 3, failing: 1, gate: 'last-fails' } },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByRole('button', { name: 'Finish step' }, { timeout: 10000 }),
    );
    const dialog = within(await screen.findByRole('dialog'));
    await userEvent.click(dialog.getByRole('checkbox', { name: /^nonsense-queries · / }));
  },
};

/** The unmet drafts gate in Polish (Task titles are Runtime data and stay as they are). */
export const DraftsGatePolish: Story = {
  tags: ['capture'],
  args: { scenario: 'tasks-created', draftsGate: { drafts: 5, failing: 2 }, locale: 'pl' },
};

/**
 * The breakdown's `notes` gate is unmet (#374): every draft has its scope, but agent notes about the
 * whole Specification are open (the first was about a Task that was cancelled). "Done when" names
 * them, each a link to its note; Open notes (the Notes page, where each is resolved, rejected or moved to a Task) is the
 * main action.
 */
export const NotesGate: Story = {
  tags: ['contract'],
  args: { scenario: 'tasks-created', draftsGate: { drafts: 2, failing: 2, gate: 'notes' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('button', { name: 'Open notes' }, { timeout: 10000 });
    const notes = canvasElement.querySelector<HTMLElement>('[data-gate-drafts]')!;
    await expect(notes.closest('li')).toHaveTextContent(
      'No agent note about the whole specification is open · not yet · 2 notes are open:',
    );
    await expect(
      within(notes)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([
      'SAML metadata is fetched over plain HTTP',
      'Show the identity provider’s name on the sign-in button',
    ]);
  },
};

/** The Finish dialog with the unmet `notes` gate under the chosen result. */
export const NotesGateFinish: Story = {
  tags: ['capture'],
  args: { scenario: 'tasks-created', draftsGate: { drafts: 2, failing: 2, gate: 'notes' } },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByRole('button', { name: 'Finish step' }, { timeout: 10000 }),
    );
  },
};

/**
 * New task with the optional Task scope (#361): a few lines of markdown after Summary, sent as the
 * Task's first task.md; empty, the Task starts from its title and summary.
 */
export const NewTaskWithScope: Story = {
  tags: ['capture'],
  args: { scenario: 'tasks-created' },
  play: async ({ canvasElement }) => {
    // Now's New task (the Tasks section header has one too).
    const [newTask] = await within(canvasElement).findAllByRole(
      'button',
      { name: 'New task' },
      { timeout: 10000 },
    );
    await userEvent.click(newTask!);
    const dialog = within(
      await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: 'New task' }),
    );
    await userEvent.type(dialog.getByRole('textbox', { name: 'Task id' }), 'fusion-cutoff-docs');
    await userEvent.type(
      dialog.getByRole('textbox', { name: 'Title' }),
      'Document the minSimilarity cutoff',
    );
    await userEvent.type(
      dialog.getByRole('textbox', { name: 'Summary' }),
      'Say where the cutoff lives and how it was calibrated.',
    );
    await userEvent.type(
      dialog.getByRole('textbox', { name: 'Task scope (optional)' }),
      '## What{enter}{enter}Document `minSimilarity` in the search reference.{enter}{enter}## Done when{enter}{enter}- the reference names the value and its calibration run.',
    );
  },
};
