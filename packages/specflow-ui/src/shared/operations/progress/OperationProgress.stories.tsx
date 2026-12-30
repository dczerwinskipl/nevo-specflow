import type { Meta, StoryObj } from '@storybook/react-vite';
import { StatusFact } from '../../dialog-status';
import { expect, userEvent, within } from 'storybook/test';

import { withLocale } from '../../../i18n/StoryLocalization';
import { message } from '../../../i18n/message';
import { OperationProgress, type OperationProgressStep } from './OperationProgress';

const label = message('create.progress.label');

const ids = ['reserving', 'preparing-workspace', 'writing-specification', 'registering'] as const;

/** The steps of Create specification, `done` of them finished and the next one with `at`. */
const stepsAt = (
  done: number,
  at: OperationProgressStep['status'] = 'running',
): OperationProgressStep[] =>
  ids.map((id, index) => {
    const status = index < done ? 'done' : index === done ? at : 'pending';

    return {
      id,
      status,
      label: message(`create.progress.steps.${id}.title`),
      ...(status === 'done'
        ? { description: message(`create.progress.steps.${id}.done`) }
        : status === 'running'
          ? { description: message(`create.progress.steps.${id}.running`) }
          : {}),
    };
  });

const meta = {
  decorators: [withLocale('pl')],
  title: 'SpecFlow/Components/Operation Progress',
  component: OperationProgress,
  parameters: { layout: 'padded' },
  args: { label, steps: stepsAt(1) },
} satisfies Meta<typeof OperationProgress>;
export default meta;
type Story = StoryObj<typeof meta>;

const neutral = {
  label: message('create.progress.neutral.title'),
  description: message('create.progress.neutral.description'),
};

const group = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('group', { name: 'Postęp tworzenia specyfikacji' });

/** Pick the state: the height of the bar with its line is the same in each of them. */
export const Default: Story = {
  args: { neutral },
  argTypes: {
    steps: {
      name: 'state',
      control: 'select',
      options: ['first', 'running', 'last', 'finished', 'not done', 'one step', 'unknown'],
      mapping: {
        first: stepsAt(0),
        running: stepsAt(1),
        last: stepsAt(3),
        finished: stepsAt(4),
        'not done': stepsAt(3, 'not-done'),
        'one step': stepsAt(0).slice(0, 1),
        unknown: [],
      },
    },
    children: { control: false },
  },
};

export const Running: Story = {
  tags: ['contract'],
  play: async ({ canvas, canvasElement }) => {
    await expect(group(canvasElement)).not.toHaveAttribute('aria-live');
    await expect(
      canvas.getByRole('img', { name: 'Krok 2 z 4: Przygotowanie środowiska pracy' }),
    ).toBeVisible();
    await expect(canvas.queryByRole('button')).not.toBeInTheDocument();
    await expect(canvas.queryAllByRole('listitem')).toHaveLength(0);
  },
};

export const Finished: Story = {
  tags: ['contract'],
  args: { steps: stepsAt(4) },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('img', { name: 'Gotowe, 4 z 4' })).toBeVisible();
  },
};

/** The operation concluded without one of its parts (Create done, its agent not started). */
export const EndedWithStepNotDone: Story = {
  tags: ['contract'],
  args: {
    list: true,
    steps: [
      ...stepsAt(4),
      {
        id: 'starting-agent',
        status: 'not-done',
        label: message('create.progress.steps.starting-agent.notStarted', {
          step: 'Zbieranie wymagań',
        }),
        short: message('create.progress.steps.starting-agent.notStartedShort'),
      },
    ],
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole('img', { name: 'Krok 5 z 5: Agent nie wystartował' }),
    ).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Pokaż' }));
    const notDone = canvas.getAllByRole('listitem').at(-1)!;
    await expect(notDone).not.toHaveAttribute('aria-current');
    await expect(notDone).toHaveTextContent('nie wykonano');
  },
};

/** The operation stopped at a step: its owner says why in the place of the line. */
export const Failed: Story = {
  tags: ['contract'],
  args: {
    steps: stepsAt(2, 'failed'),
    children: (
      <StatusFact
        tone="danger"
        title="Specyfikacja nie powstała"
        detail="Runtime nie mógł zapisać plików."
      />
    ),
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole('img', { name: 'Krok 3 z 4: Tworzenie specyfikacji' }),
    ).toBeVisible();
    await expect(canvas.getByText('Specyfikacja nie powstała')).toBeVisible();
  },
};

/** One step has nothing to divide: only the line. */
export const OneStep: Story = {
  tags: ['contract'],
  args: { steps: stepsAt(0).slice(0, 1) },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole('img')).not.toBeInTheDocument();
    await expect(canvas.getByText('Rezerwowanie nazwy')).toBeVisible();
  },
};

/** No step is known (before the first snapshot, no live stream): one row and no invented steps. */
export const UnknownStep: Story = {
  tags: ['contract'],
  args: { steps: [], neutral },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole('img')).not.toBeInTheDocument();
    await expect(canvas.getByText('Tworzenie specyfikacji')).toBeVisible();
  },
};

/** An operation of minutes offers every step with what it did, closed at first. */
export const WithList: Story = {
  tags: ['contract'],
  args: { list: true },
  play: async ({ canvas }) => {
    await expect(canvas.queryAllByRole('listitem')).toHaveLength(0);
    await userEvent.click(canvas.getByRole('button', { name: 'Pokaż' }));
    const rows = canvas.getAllByRole('listitem');
    await expect(rows).toHaveLength(4);
    await expect(rows[0]).toHaveTextContent(/Nazwa i .* zarezerwowane/);
    await expect(rows[1]).toHaveAttribute('aria-current', 'step');
    await expect(canvas.getByRole('button', { name: 'Ukryj' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  },
};

/** 320 px: the line stays one line, a long name is cut and its whole text is the title. */
export const Narrow320: Story = {
  tags: ['contract'],
  args: {
    list: true,
    steps: [
      ...stepsAt(4),
      {
        id: 'starting-agent',
        status: 'running',
        label: message('create.progress.steps.starting-agent.titleNamed', {
          step: 'Przegląd zmian w architekturze płatności',
        }),
      },
    ],
  },
  decorators: [
    (Story) => (
      <div style={{ width: 320 }} data-testid="frame">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvas, canvasElement }) => {
    const frame = canvas.getByTestId('frame');
    await expect(frame.scrollWidth).toBeLessThanOrEqual(frame.clientWidth);
    const line = canvasElement.querySelector('[data-operation-progress="current"]')!;
    await expect(line).toHaveAttribute('title', line.textContent);
    await expect(line.getBoundingClientRect().height).toBeLessThan(28);
  },
};

/** In a dialog at 320 px: the line has the short name of a step whose label does not fit. */
export const SwitchingAgentOnNarrowPhone: Story = {
  tags: ['contract'],
  args: {
    label: message('switchAgent.dialog.progressLabel'),
    steps: [
      {
        id: 'securing',
        status: 'done',
        label: message('switchAgent.dialog.progress.securing', { attempt: 12 }),
      },
      {
        id: 'starting',
        status: 'running',
        label: message('switchAgent.dialog.progress.starting', { agent: 'Claude Code' }),
        short: message('switchAgent.dialog.progress.startingShort', { agent: 'Claude Code' }),
      },
    ],
  },
  decorators: [
    (Story) => (
      <div className="w-62">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvas }) => {
    const line = canvas.getByText('Uruchamianie: Claude Code');
    await expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
  },
};
