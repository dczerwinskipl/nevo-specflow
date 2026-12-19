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
 * `SpecFlow/Screens/Managed Session/Attempt messages`: the Composer of a Session an agent attempt
 * works in (full-session.md "Composer"). The owner writes to the agent at any time and the message
 * belongs to the same attempt. Each message says its state (Queued, Delivered, Not delivered) with
 * its meaning as a tooltip; the Composer stays where it is in every state, and only its action
 * changes (Stop while the agent works and nothing is typed, Send, Continue with the agent stopped).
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
 * While the agent works: the placeholder says the owner adds an instruction, the owner's earlier
 * hint reads as their own message between the agent's steps, marked Delivered; an empty Composer
 * keeps Stop and a typed message turns the same action into Send, for the same attempt.
 */
export const AgentWorking: Story = {
  args: { api: working },
  globals: WIDE_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const editor = await canvas.findByLabelText<HTMLTextAreaElement>('Wiadomość');
    await expect(editor).toBeEnabled();
    await expect(editor.placeholder).toBe('Dodaj instrukcję dla Claude…');
    await expect(canvas.getByText(midTurnHint)).toBeVisible();
    await expect(canvas.getByText('Dostarczono')).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Zatrzymaj' })).toBeVisible();

    await userEvent.type(editor, 'Keep the old index until the migration finishes.');
    await userEvent.click(canvas.getByRole('button', { name: 'Wyślij' }));

    await waitFor(() =>
      expect(working.sent.at(-1)).toEqual({
        requestId: expect.any(String) as unknown,
        message: 'Keep the old index until the migration finishes.',
        mode: 'workspace-write',
        agentAttempt: { attemptId: openAttemptId },
      }),
    );
    await expect(editor.value).toBe('');
  },
};

/** A message not delivered yet: the same bubble, Queued, after the conversation. */
export const MessageQueuedMobile: Story = {
  tags: ['contract'],
  args: {
    owner: 'attempt-messages-queued',
    api: deliveringApi(attemptWorkingSnapshot(true), 'queued'),
  },
  globals: NARROW_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText(waitingHint)).toBeVisible();
    await expect(canvas.getByText('W kolejce')).toBeVisible();
    const editor = canvas.getByLabelText<HTMLTextAreaElement>('Wiadomość');
    await expect(editor.placeholder).toBe('Dodaj instrukcję dla Claude…');
  },
};

/**
 * The agent stopped with a message still Queued, and the attempt could not continue with it by
 * itself: the reason and what to do, once, under it; the same action now continues the attempt.
 */
export const AgentStoppedContinueRefused: Story = {
  tags: ['contract'],
  args: {
    owner: 'attempt-messages-refused',
    api: deliveringApi(attemptStoppedSnapshot('refused'), 'continued'),
  },
  globals: WIDE_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const editor = await canvas.findByLabelText<HTMLTextAreaElement>('Wiadomość');
    await expect(editor.placeholder).toBe('Napisz do Claude…');
    await expect(canvas.getByText('W kolejce')).toBeVisible();
    await expect(canvas.getByText(/Claude nie kontynuuje: Files changed/)).toBeVisible();
    await userEvent.type(editor, 'Committed. Go on.');
    await expect(canvas.getByRole('button', { name: 'Wznów z wiadomością' })).toBeEnabled();
  },
};

/** The attempt ended before a message was delivered: Not delivered; the Composer is the Session's. */
export const AttemptEndedNotDeliveredMobile: Story = {
  tags: ['contract'],
  args: {
    owner: 'attempt-messages-ended',
    api: deliveringApi(attemptStoppedSnapshot('ended'), 'continued'),
  },
  globals: NARROW_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('Nie dostarczono')).toBeVisible();
    await expect(canvas.getByText(waitingHint)).toBeVisible();
    await expect(canvas.queryByText('W kolejce')).toBeNull();
  },
};
