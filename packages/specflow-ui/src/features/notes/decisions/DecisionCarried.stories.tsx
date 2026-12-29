import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { DecisionCarried, carriedStates } from './decisionCarried.stories-support';

/** Who carries out a decision, on the Overview and on its note, and what the agent recommends. */
const meta = {
  title: 'SpecFlow/Screens/Decision carried out',
  component: DecisionCarried,
  parameters: { layout: 'fullscreen' },
  args: { state: 'next' },
  argTypes: {
    state: { control: 'select', options: carriedStates },
    screen: { control: 'inline-radio', options: ['overview', 'note'] },
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
  },
} satisfies Meta<typeof DecisionCarried>;
export default meta;
type Story = StoryObj<typeof meta>;

const wait = { timeout: 15_000 };
const question = 'Expired invitation: 404 or 410?';

const rowIn = async (canvasElement: HTMLElement, group: string) => {
  const selector = `[data-now-group="${group}"] [data-now-row^="decision:"]`;
  await waitFor(() => expect(canvasElement.querySelector(selector)).not.toBeNull(), wait);

  return within(canvasElement.querySelector<HTMLElement>(selector)!);
};

const openDecide = async (canvasElement: HTMLElement) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Decide' }, wait));

  return within(await within(canvasElement.ownerDocument.body).findByRole('dialog'));
};

/** Its note is under Planned, and the filter counts it there. */
const expectPlanned = async (canvasElement: HTMLElement) => {
  const page = within(canvasElement.ownerDocument.body);
  await userEvent.click(await page.findByRole('button', { name: /^Filter/ }, wait));
  await page.findByRole('menuitemradio', { name: 'Needs attention · 1' });
  await userEvent.click(await page.findByRole('menuitemradio', { name: 'Planned · 1' }));
  const group = '[data-note-group="executing"]';
  await waitFor(() => expect(canvasElement.querySelector(group)).toHaveTextContent(question));
};

/** Automation is on: the decision is the next work, and nothing asks the owner. */
export const Next: Story = {
  tags: ['contract'],
  play: async ({ canvasElement }) => {
    const row = await rowIn(canvasElement, 'next');
    await expect(row.getByText(/^Decided/)).toBeVisible();
    await expect(canvasElement.querySelector('[data-now-group="needs-you"]')).toBeNull();
  },
};
/** The workflow has a step ahead whose agent carries it out. */
export const NextStep: Story = { args: { state: 'step' } };
export const Working: Story = {
  tags: ['contract'],
  args: { state: 'working' },
  play: async ({ canvasElement }) => {
    const row = await rowIn(canvasElement, 'in-progress');
    await expect(row.getByRole('button', { name: /^Open session/ })).toBeVisible();
  },
};
/** The agent asks something: the row is in Needs you. */
export const Asks: Story = {
  tags: ['contract'],
  args: { state: 'asks' },
  play: async ({ canvasElement }) => {
    const row = await rowIn(canvasElement, 'needs-you');
    await expect(row.getByRole('button', { name: /^Open session/ })).toBeVisible();
    // Its Session's own question is not a second row.
    await expect(
      canvasElement.querySelectorAll('[data-now-group="needs-you"] [data-now-row]'),
    ).toHaveLength(1);
  },
};
/** Automation is off: the owner starts the agent. */
export const Start: Story = {
  tags: ['contract'],
  args: { state: 'start' },
  play: async ({ canvasElement }) => {
    const row = await rowIn(canvasElement, 'needs-you');
    await expect(row.getByRole('button', { name: /^Run with agent(?!…)/ })).toBeVisible();
    // The request has one row: the attention item about it is not a second one.
    const rows = [...canvasElement.querySelectorAll('[data-now-row]')];
    await expect(rows.filter((item) => item.textContent.includes(question))).toHaveLength(1);
  },
};
/** Just decided, and the workspace still asks for it: one row, and the other request keeps its own. */
export const JustDecided: Story = {
  tags: ['contract'],
  args: { state: 'just-decided' },
  play: async ({ canvasElement }) => {
    await rowIn(canvasElement, 'needs-you');
    const rows = [...canvasElement.querySelectorAll('[data-now-row]')];
    await expect(rows.filter((item) => item.textContent.includes(question))).toHaveLength(1);
    await expect(
      canvasElement.querySelector('[data-now-row="attention:decision-required"]'),
    ).toHaveTextContent(
      /^How many days is an invitation valid\?Decision request · Waits for your decision/,
    );
  },
};
/** No agent to start is known: the owner chooses one, as at any other start. */
export const ChooseAgent: Story = { args: { state: 'no-agent' } };
/** The started agent ended without closing the request. */
export const NotCarriedOut: Story = { args: { state: 'not-carried-out' } };
/** The owner starts the agent, but another one works in the checkout. */
export const Held: Story = { args: { state: 'held' } };
/** An agent works, but this decision can change now: it is in Needs you. */
export const ChangeWhileWorking: Story = {
  tags: ['contract'],
  args: { state: 'change-while-working' },
  play: async ({ canvasElement, args }) => {
    if (args.locale === 'pl') {
      return;
    }

    const row = await rowIn(canvasElement, 'needs-you');
    await expect(row.getByRole('button', { name: /^Change decision/ })).toBeEnabled();
  },
};
/** The owner confirms a result first: the decision waits in Next. */
export const AwaitingConfirmation: Story = {
  tags: ['contract'],
  args: { state: 'awaiting-confirmation' },
  play: async ({ canvasElement }) => {
    const row = await rowIn(canvasElement, 'next');
    await expect(row.getByText(/^Decided · after the result of .* is settled/)).toBeVisible();
    await expect(row.queryByRole('button', { name: /^Run with agent/ })).toBeNull();
    await expect(within(canvasElement).getByRole('button', { name: /^Confirm/ })).toBeVisible();
  },
};
/** The owner works on a step: the decision waits until it is finished. */
export const PersonWorking: Story = { args: { state: 'person-working' } };
/** No agent can carry it out: the owner decides again. */
export const NoStep: Story = {
  tags: ['contract'],
  args: { state: 'no-step' },
  play: async ({ canvasElement }) => {
    const row = await rowIn(canvasElement, 'needs-you');
    await expect(row.getByRole('button', { name: /^Change decision/ })).toBeVisible();
  },
};
/** An action of the row opens the note with its dialog, once. */
export const ChangeFromRow: Story = {
  tags: ['contract'],
  args: { state: 'no-step' },
  play: async ({ canvasElement }) => {
    const row = await rowIn(canvasElement, 'needs-you');
    await userEvent.click(row.getByRole('button', { name: /^Change decision/ }));
    const page = within(canvasElement.ownerDocument.body);
    const dialog = await page.findByRole('dialog', {}, wait);
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(page.queryByRole('dialog')).toBeNull());
    await expect(within(canvasElement).getByRole('heading', { name: question })).toBeVisible();
  },
};
/** The agent gave the decision back: its reason, shortened, in the row. */
export const GivenBack: Story = { args: { state: 'given-back' } };

export const NoteNext: Story = { args: { state: 'next', screen: 'note' } };
export const NoteWorking: Story = { args: { state: 'working', screen: 'note' } };
export const NoteAsks: Story = { args: { state: 'asks', screen: 'note' } };
export const NoteStart: Story = { args: { state: 'start', screen: 'note' } };
export const NoteChooseAgent: Story = { args: { state: 'no-agent', screen: 'note' } };
export const NoteNotCarriedOut: Story = { args: { state: 'not-carried-out', screen: 'note' } };
/** Another agent works in the checkout: the owner can do nothing about it yet. */
export const NoteHeld: Story = {
  tags: ['contract'],
  args: { state: 'held', screen: 'note' },
  play: async ({ canvasElement, args }) => {
    if (args.locale !== 'pl') {
      await expectPlanned(canvasElement);
    }
  },
};
/** An agent works: the owner may decide in place, and a return waits for the agent. */
export const NoteDecideWhileWorking: Story = {
  tags: ['contract'],
  args: { state: 'decide-while-working', screen: 'note' },
  play: async ({ canvasElement, args }) => {
    if (args.locale === 'pl') {
      return;
    }

    const dialog = await openDecide(canvasElement);
    await expect(dialog.getByRole('radio', { name: /^Don’t go back/ })).toBeChecked();
    await expect(dialog.getAllByRole('radio').at(-1)).toBeDisabled();
  },
};
export const NoteChangeWhileWorking: Story = {
  args: { state: 'change-while-working', screen: 'note' },
};
/** The step asks for the confirmation, not the decision: its note is under Planned. */
export const NoteAwaitingConfirmation: Story = {
  tags: ['contract'],
  args: { state: 'awaiting-confirmation', screen: 'note' },
  play: async ({ canvasElement, args }) => {
    if (args.locale === 'pl') {
      return;
    }

    await expectPlanned(canvasElement);
  },
};
export const NotePersonWorking: Story = { args: { state: 'person-working', screen: 'note' } };
export const NoteNoStep: Story = { args: { state: 'no-step', screen: 'note' } };
export const NoteGivenBack: Story = { args: { state: 'given-back', screen: 'note' } };

/** The agent recommends an answer without going back: Insert puts it in the field. */
export const DecideStay: Story = {
  tags: ['contract'],
  args: { state: 'recommends-stay', screen: 'note' },
  play: async ({ canvasElement, args }) => {
    if (args.locale === 'pl') {
      return;
    }

    const dialog = await openDecide(canvasElement);
    await expect(dialog.getByRole('radio', { name: /^Don’t go back/ })).toBeChecked();
    await userEvent.click(
      dialog.getByRole('button', { name: 'Insert the agent’s recommendation' }),
    );
    await expect(dialog.getByRole('textbox')).toHaveValue(
      'Add a separate task for the 410 response.',
    );
  },
};
/** The longest recommendation an agent may write, with its reason. */
export const DecideLong: Story = { args: { state: 'recommends-long', screen: 'note' } };
/** The agent recommends a return: its step is chosen, and leads the list. */
export const DecideStep: Story = { args: { state: 'recommends-step', screen: 'note' } };
/** The agent recommends nothing. */
export const DecideNothing: Story = { args: { state: 'recommends-nothing', screen: 'note' } };
