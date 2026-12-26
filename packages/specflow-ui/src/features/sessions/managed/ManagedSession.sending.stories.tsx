import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import type { StartTurnResult } from '@nevo/specflow-contracts/sessions';
import { ApiError } from '../../../api';
import { settleViewport } from '../../../test-support/viewportSettle.stories-support';
import { ManagedSession } from './ManagedSession';
import type { ManagedSessionsApi } from './api';
import { genericSpecLevelContext } from './context/sessionContextFixtures';
import { fixtureSessionId } from './managedSession.stories-support';
import {
  longConversationLastMessage,
  longConversationSnapshot,
} from './managedSession.fullSession.stories-support';
import { liveFixtureApi, nextAnswer } from './managedSession.liveFeed.stories-support';
import { Environment } from './managedSession.storyHelpers.stories-support';
import {
  distanceFromBottom,
  followingLongConversation,
  nextFrames,
  SPLIT,
  STACKED,
} from './managedSession.scrollPosition.stories-support';
import {
  attemptStoppedSnapshot,
  attemptWorkingSnapshot,
  continuedWith,
  transcriptApi,
} from './managedSession.transcript.stories-support';

/**
 * A message from the press of Send until the Runtime's own copy of it is in the conversation, or
 * until the Send fails (full-session.md "Composer"). Same title as the other Managed Session
 * groups; hidden `contract`.
 */
const meta = {
  title: 'SpecFlow/Screens/Managed Session',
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
    owner: 'sending-story',
    api: liveFixtureApi(longConversationSnapshot()).api,
    sessionContext: genericSpecLevelContext(),
  },
} satisfies Meta<typeof ManagedSession>;
export default meta;
type Story = StoryObj<typeof meta>;
type Scenario = Pick<Story, 'args' | 'play'>;

const FIRST_LINE = 'Zanim zmienisz migrację, sprawdź:';
const MESSAGE = `${FIRST_LINE}\n\n- stary indeks\n- test wycofania`;

/** `start` answers when the play says so. */
function heldStart() {
  let answer = Promise.withResolvers<StartTurnResult>();
  const start: ManagedSessionsApi['start'] = () => {
    answer = Promise.withResolvers<StartTurnResult>();

    return answer.promise;
  };

  return {
    start,
    accept: (result: StartTurnResult) => answer.resolve(result),
    fail: (error: ApiError) => answer.reject(error),
  };
}

const editorOf = (canvasElement: HTMLElement) =>
  within(canvasElement).getByLabelText<HTMLTextAreaElement>('Wiadomość');

async function write(canvasElement: HTMLElement, message: string) {
  const editor = editorOf(canvasElement);
  await userEvent.click(editor);
  await userEvent.paste(message);
  await userEvent.click(within(canvasElement).getByRole('button', { name: /^Wyślij/ }));
}

/** Where the sent message is, on every frame until `stop`: once, and always at one place. */
function watchMessage(canvasElement: HTMLElement) {
  const seen = new Set<string>();
  let running = true;
  const look = () => {
    const shown = within(canvasElement).queryAllByText(FIRST_LINE);
    seen.add(shown.map((node) => Math.round(node.getBoundingClientRect().top)).join(' and '));
    if (running) {
      requestAnimationFrame(look);
    }
  };

  look();

  return () => {
    running = false;

    return [...seen];
  };
}

/** The Runtime's copy takes the place of the shown message; the Composer stays in use. */
function sendArrives(viewport: { width: number; height: number }): Scenario {
  const snapshot = longConversationSnapshot();
  const held = heldStart();
  const live = liveFixtureApi(snapshot);

  return {
    args: { api: { ...live.api, start: held.start }, owner: `send-arrives-${viewport.width}` },
    play: async ({ canvasElement }) => {
      await settleViewport(viewport.width, viewport.height);
      const scroller = await followingLongConversation(canvasElement, longConversationLastMessage);
      await live.watched();
      await write(canvasElement, MESSAGE);
      const editor = editorOf(canvasElement);
      await expect(within(canvasElement).getByText(FIRST_LINE)).toBeVisible();
      await expect(editor).toHaveValue('');
      await nextFrames();
      await expect(distanceFromBottom(scroller), 'at the own message').toBeLessThanOrEqual(2);

      const stop = watchMessage(canvasElement);
      const copy = {
        ...nextAnswer(snapshot, 1, MESSAGE),
        kind: 'request' as const,
        turnId: 'next',
      };
      live.push(copy);
      await waitFor(() =>
        expect(canvasElement.querySelector(`[data-entry-id="${copy.id}"]`)).not.toBeNull(),
      );
      held.accept({ turnId: 'next' });
      await waitFor(() =>
        expect(within(canvasElement).queryByRole('status', { name: 'Wysyłanie…' })).toBeNull(),
      );
      await nextFrames();
      await expect(stop(), 'one message, which never moved').toHaveLength(1);
      await expect(within(canvasElement).getAllByText(FIRST_LINE)).toHaveLength(1);
      await expect(editor).toBeEnabled();
    },
  };
}

export const SendArrivesStacked: Story = { tags: ['contract'], ...sendArrives(STACKED) };
export const SendArrivesSplit: Story = { tags: ['contract'], ...sendArrives(SPLIT) };

/** A Send that fails takes its message out of the conversation, back in front of what was typed. */
function sendFails(name: string, error: ApiError, notice: RegExp, editable: boolean): Scenario {
  const held = heldStart();

  return {
    args: {
      api: { ...liveFixtureApi(longConversationSnapshot()).api, start: held.start },
      owner: `send-fails-${name}`,
    },
    play: async ({ canvasElement }) => {
      await settleViewport(SPLIT.width, SPLIT.height);
      await followingLongConversation(canvasElement, longConversationLastMessage);
      await write(canvasElement, MESSAGE);
      const editor = editorOf(canvasElement);
      await userEvent.type(editor, 'I uruchom testy.');
      held.fail(error);
      await expect(await within(canvasElement).findByText(notice)).toBeVisible();
      await expect(editor).toHaveValue(`${MESSAGE}\n\nI uruchom testy.`);
      await expect(editor.disabled).toBe(!editable);
      await expect(
        within(canvasElement).queryByText(FIRST_LINE, { ignore: 'textarea' }),
      ).toBeNull();
    },
  };
}

export const SendRefusedWhileTyping: Story = {
  tags: ['contract'],
  ...sendFails(
    'refused',
    new ApiError({
      kind: 'conflict',
      operation: 'sessions.start',
      outcome: 'not-applied',
      retryable: false,
      status: 409,
      code: 'TURN_CONFLICT',
    }),
    /zapisuje teraz/,
    true,
  ),
};

export const SendOutcomeUnknownWhileTyping: Story = {
  tags: ['contract'],
  ...sendFails(
    'unknown',
    new ApiError({
      kind: 'timeout',
      operation: 'sessions.start',
      outcome: 'unknown',
      retryable: true,
    }),
    /nie wie, czy wiadomość dotarła/,
    false,
  ),
};

const attemptSend = heldStart();
let attemptServed = attemptWorkingSnapshot(true);

/** A message to the agent's attempt waits for the agent from the press on, under one Queued. */
export const AttemptMessageSent: Story = {
  tags: ['contract'],
  args: {
    owner: 'send-to-attempt',
    api: {
      ...transcriptApi(attemptServed),
      snapshot: () => transcriptApi(attemptServed).snapshot(fixtureSessionId),
      start: attemptSend.start,
    },
  },
  play: async ({ canvasElement }) => {
    attemptServed = attemptWorkingSnapshot(true);
    await settleViewport(SPLIT.width, SPLIT.height);
    const canvas = within(canvasElement);
    await expect(await canvas.findAllByText('W kolejce')).toHaveLength(1);
    await write(canvasElement, FIRST_LINE);
    await expect(canvas.getByText(FIRST_LINE)).toBeVisible();
    await expect(canvas.getAllByText('W kolejce')).toHaveLength(2);
    await nextFrames();

    const stop = watchMessage(canvasElement);
    const attempt = attemptServed.session.agentAttempt!;
    const messageId = '00000000-0000-4000-8000-00000000f001';
    attemptServed = {
      ...attemptServed,
      session: {
        ...attemptServed.session,
        agentAttempt: {
          ...attempt,
          messages: [
            ...attempt.messages,
            { ...attempt.messages[0]!, messageId, text: FIRST_LINE, state: 'queued' },
          ],
        },
      },
    };
    attemptSend.accept({ turnId: attemptServed.activeTurn!.turnId, delivery: 'queued' });
    await waitFor(() =>
      expect(canvasElement.querySelector(`[data-entry-id="${messageId}"]`)).not.toBeNull(),
    );
    await nextFrames();
    await expect(stop(), 'one message, which never moved').toHaveLength(1);
    await expect(canvas.getAllByText('W kolejce')).toHaveLength(2);
  },
};

/**
 * A message that makes the stopped agent continue is not Queued: it starts the agent. The brief of
 * the new Turn brings it as the owner's note, in its place, before the message that waited.
 */
function resumeArrives(viewport: { width: number; height: number }): Scenario {
  const stopped = attemptStoppedSnapshot();
  const held = heldStart();
  const live = liveFixtureApi(stopped, { base: transcriptApi(stopped) });

  return {
    args: { api: { ...live.api, start: held.start }, owner: `resume-arrives-${viewport.width}` },
    play: async ({ canvasElement }) => {
      await settleViewport(viewport.width, viewport.height);
      const canvas = within(canvasElement);
      await expect(await canvas.findAllByText('W kolejce')).toHaveLength(1);
      await live.watched();
      await userEvent.click(editorOf(canvasElement));
      await userEvent.paste(FIRST_LINE);
      await userEvent.click(canvas.getByRole('button', { name: 'Wznów z wiadomością' }));
      await expect(canvas.getByText(FIRST_LINE)).toBeVisible();
      await expect(canvas.getAllByText('W kolejce'), 'the earlier message').toHaveLength(1);
      await nextFrames();

      const stop = watchMessage(canvasElement);
      const { turnId, entries } = continuedWith(FIRST_LINE);
      held.accept({ turnId, delivery: 'continued' });
      await waitFor(() => expect(canvas.queryByRole('status', { name: 'Wysyłanie…' })).toBeNull());
      await expect(canvas.getAllByText('W kolejce')).toHaveLength(1);
      live.push(...entries);
      await waitFor(() =>
        expect(canvasElement.querySelector('[data-brief-owner-note]')).not.toBeNull(),
      );
      await nextFrames();
      await expect(
        stop().filter((tops) => tops === '' || tops.includes('and')),
        'one message on every frame',
      ).toEqual([]);
      await expect(canvas.getByText(FIRST_LINE).closest('[data-brief-owner-note]')).not.toBeNull();
      await expect(canvas.queryByText('W kolejce')).toBeNull();
      await expect(canvas.getByText('Dostarczono')).toBeVisible();
    },
  };
}

export const ResumeArrivesStacked: Story = { tags: ['contract'], ...resumeArrives(STACKED) };
export const ResumeArrivesSplit: Story = { tags: ['contract'], ...resumeArrives(SPLIT) };
