import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import type { SessionSnapshot, StartTurnResult } from '@nevo/specflow-contracts/sessions';
import { ManagedSession } from './ManagedSession';
import type { ManagedSessionsApi } from './api';
import { fixtureSessionId } from './managedSession.stories-support';
import { genericSpecLevelContext } from './context/sessionContextFixtures';
import {
  Environment,
  NARROW_VIEWPORT,
  WIDE_VIEWPORT,
} from './managedSession.storyHelpers.stories-support';
import {
  attemptStoppedSnapshot,
  attemptWorkingSnapshot,
  midTurnHint,
  openAttemptId,
  transcriptApi,
  waitingHint,
} from './managedSession.transcript.stories-support';

/**
 * `SpecFlow/Screens/Managed Session/Attempt messages`: the Composer of a Session an open agent
 * attempt works in (full-session.md "Composer"). The owner writes to the agent at any time, and
 * the message belongs to the same attempt: while the agent works it reads it at its next step
 * (or after the current step, said honestly), and with the agent stopped the message continues
 * the attempt. Messages the agent has not read yet are listed above the Composer.
 */
const meta = {
  title: 'SpecFlow/Screens/Managed Session/Attempt messages',
  component: ManagedSession,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <Environment>
        <Story />
      </Environment>
    ),
  ],
  args: {
    sessionId: fixtureSessionId,
    owner: 'attempt-messages-story',
    api: transcriptApi(attemptWorkingSnapshot()),
    sessionContext: genericSpecLevelContext(),
    onOpenSpecification: fn(),
    onOpenDocuments: fn(),
    onReviewChanges: fn(),
  },
} satisfies Meta<typeof ManagedSession>;
export default meta;
type Story = StoryObj<typeof meta>;

/** The transcript API whose Start a Turn answers with `delivery`, recording what was sent. */
function deliveringApi(
  served: SessionSnapshot,
  delivery: NonNullable<StartTurnResult['delivery']>,
): ManagedSessionsApi & { readonly sent: unknown[] } {
  const sent: unknown[] = [];

  return {
    ...transcriptApi(served),
    sent,
    start(_sessionId, input) {
      sent.push(input);

      return Promise.resolve({ turnId: served.entries[0]!.turnId, delivery });
    },
  };
}

const working = deliveringApi(attemptWorkingSnapshot(), 'delivered');

/**
 * While the agent works: no disabled notice, the placeholder says the owner adds an instruction,
 * the owner's earlier hint reads as their own message between the agent's steps, an empty Composer
 * keeps Stop, and a typed message turns it into Send; the result says it reaches the agent at its
 * next step, sent for the same attempt with no override.
 */
const workingPlay: Story['play'] = async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  const editor = await canvas.findByLabelText<HTMLTextAreaElement>('Wiadomość');
  await expect(editor).toBeEnabled();
  await expect(editor.placeholder).toBe('Dodaj instrukcję dla Claude…');
  await expect(canvas.getByText(midTurnHint)).toBeVisible();
  await expect(canvas.queryByText(/poza tą próbą/)).toBeNull();
  await expect(canvas.getByRole('button', { name: 'Zatrzymaj' })).toBeVisible();

  await userEvent.type(editor, 'Keep the old index until the migration finishes.');
  await userEvent.click(canvas.getByRole('button', { name: 'Wyślij' }));

  await expect(
    await canvas.findByText(/przeczyta to w następnym kroku i będzie kontynuować/),
  ).toBeVisible();
  await waitFor(() =>
    expect(working.sent.at(-1)).toEqual({
      requestId: expect.any(String) as unknown,
      message: 'Keep the old index until the migration finishes.',
      agentAttempt: { attemptId: openAttemptId },
    }),
  );
  await expect(editor.value).toBe('');
};

export const AgentWorking: Story = {
  args: { api: working },
  globals: WIDE_VIEWPORT,
  play: workingPlay,
};

export const AgentWorkingMobile: Story = {
  tags: ['contract'],
  args: {
    owner: 'attempt-messages-mobile',
    api: deliveringApi(attemptWorkingSnapshot(), 'delivered'),
  },
  globals: NARROW_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const editor = await canvas.findByLabelText<HTMLTextAreaElement>('Wiadomość');
    await expect(editor.placeholder).toBe('Dodaj instrukcję dla Claude…');
    await expect(canvas.getByText(midTurnHint)).toBeVisible();
  },
};

/** A message waiting for the current step: said, and listed above the Composer, in order. */
export const MessageWaitingForStep: Story = {
  tags: ['contract'],
  args: {
    owner: 'attempt-messages-queued',
    api: deliveringApi(attemptWorkingSnapshot(true), 'queued'),
  },
  globals: NARROW_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText(/Czeka, aż Claude skończy bieżący krok/)).toBeVisible();
    await expect(canvas.getByText(waitingHint)).toBeVisible();
  },
};

/**
 * The owner stopped the agent with a message still waiting: it stays listed, and the next message
 * continues the attempt (the placeholder is the ordinary one).
 */
export const AgentStoppedWithWaitingMessage: Story = {
  tags: ['contract'],
  args: {
    owner: 'attempt-messages-stopped',
    api: deliveringApi(attemptStoppedSnapshot(), 'continued'),
  },
  globals: WIDE_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const editor = await canvas.findByLabelText<HTMLTextAreaElement>('Wiadomość');
    await expect(editor.placeholder).toBe('Napisz do Claude…');
    await expect(
      await canvas.findByText(/Claude przeczyta to, gdy próba będzie kontynuowana/),
    ).toBeVisible();
    await expect(canvas.getByText(waitingHint)).toBeVisible();
    await userEvent.type(editor, 'Go on.');
    await userEvent.click(canvas.getByRole('button', { name: 'Wyślij' }));
    await expect(
      await canvas.findByText(/Claude kontynuuje próbę z Twoją wiadomością/),
    ).toBeVisible();
  },
};
