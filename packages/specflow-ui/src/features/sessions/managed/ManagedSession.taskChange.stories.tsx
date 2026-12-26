import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { taskChangeStates, TaskChangeSession } from './managedSession.taskChange.stories-support';

/** The agent asks to change the text of its own Task: the owner's consent in its Session. */
const meta = {
  title: 'SpecFlow/Screens/Managed Session/Task change',
  component: TaskChangeSession,
  parameters: { layout: 'fullscreen' },
  args: { state: 'open' },
  argTypes: {
    state: { control: 'select', options: taskChangeStates },
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
  },
} satisfies Meta<typeof TaskChangeSession>;
export default meta;
type Story = StoryObj<typeof meta>;

const wait = { timeout: 15_000 };

const cardIn = async (canvasElement: HTMLElement) => {
  const heading = await within(canvasElement).findByRole(
    'heading',
    { name: 'Response required' },
    wait,
  );

  return within(heading.closest('section')!);
};

/** The agent's Turn ended and it waits: allowing leaves the answer in the conversation. */
export const Open: Story = {
  tags: ['contract'],
  play: async ({ canvasElement, args }) => {
    if (args.locale === 'pl') {
      return;
    }

    const card = await cardIn(canvasElement);
    await waitFor(() => expect(card.getByRole('button', { name: 'Allow' })).toBeEnabled(), wait);
    await expect(within(canvasElement).queryByRole('button', { name: 'Resume agent' })).toBeNull();
  },
};
/** The same while its Turn still runs. */
export const OpenWhileWorking: Story = { args: { state: 'working' } };
/** Allowing: the card goes, its answer stands where the message to the agent would, and it is resumed. */
export const Allow: Story = {
  tags: ['contract'],
  // The answer changes what the Runtime tells: a Runtime of its own for each run.
  render: function Render(args) {
    const [run] = useState(() => String(Math.random()));

    return <TaskChangeSession {...args} run={run} />;
  },
  play: async ({ canvasElement }) => {
    const card = await cardIn(canvasElement);
    const allow = card.getByRole('button', { name: 'Allow' });
    await waitFor(() => expect(allow).toBeEnabled(), wait);
    await userEvent.click(allow);
    await waitFor(
      () =>
        expect(
          canvasElement.querySelector('[data-task-change-answer="allowed"]'),
        ).toHaveTextContent('Allowed'),
      wait,
    );
    await expect(
      within(canvasElement).queryByRole('heading', { name: 'Response required' }),
    ).toBeNull();
    await expect(
      await within(canvasElement).findByRole('button', { name: 'Resume agent' }, wait),
    ).toBeEnabled();
  },
};
/** Someone who may only look at it: who can answer, and no buttons. */
export const Viewer: Story = {
  tags: ['contract'],
  args: { state: 'viewer' },
  play: async ({ canvasElement, args }) => {
    if (args.locale === 'pl') {
      return;
    }

    const card = await cardIn(canvasElement);
    await expect(card.queryByRole('button', { name: 'Allow' })).toBeNull();
  },
};
/** The difference is being read. */
export const Loading: Story = { args: { state: 'loading' } };
/** The difference could not be read: it can still be denied. */
export const Unread: Story = { args: { state: 'unread' } };
/** The answer was not saved. */
export const Failed: Story = { args: { state: 'failed' } };
export const Allowed: Story = { args: { state: 'allowed' } };
export const Denied: Story = { args: { state: 'denied' } };
/** The Task changed before the owner allowed it: the agent asks again. */
export const Outdated: Story = { args: { state: 'outdated' } };
/** A later attempt works in the Session: the answer to the earlier one stays. */
export const LaterAttempt: Story = {
  tags: ['contract'],
  args: { state: 'later-attempt' },
  play: async ({ canvasElement }) => {
    await waitFor(
      () => expect(canvasElement.querySelectorAll('[data-entry-origin]')).toHaveLength(2),
      wait,
    );
    await expect(
      canvasElement.querySelectorAll('[data-task-change-answer="allowed"]'),
    ).toHaveLength(1);
    await expect(within(canvasElement).queryByText(/The owner answered/)).toBeNull();
  },
};
/** The agent stopped before it heard the answer: the owner resumes it. */
export const OnContinue: Story = {
  tags: ['contract'],
  args: { state: 'on-continue' },
  play: async ({ canvasElement, args }) => {
    if (args.locale === 'pl') {
      return;
    }

    await expect(
      await within(canvasElement).findByRole('button', { name: 'Resume agent' }, wait),
    ).toBeEnabled();
    await expect(canvasElement.querySelector('[data-task-change-answer="allowed"]')).not.toBeNull();
  },
};
/** The step ended first: the note left in its place. */
export const Closed: Story = {
  tags: ['contract'],
  args: { state: 'closed' },
  play: async ({ canvasElement }) => {
    await waitFor(
      () =>
        expect(canvasElement.querySelector('[data-task-change-closed] a')).toHaveAttribute(
          'href',
          expect.stringContaining('/notes/'),
        ),
      wait,
    );
  },
};
