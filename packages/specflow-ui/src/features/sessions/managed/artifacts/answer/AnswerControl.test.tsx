// @vitest-environment jsdom
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSpecFlowI18n, LocalizationProvider } from '../../../../../i18n';
import { AnswerControl } from './AnswerControl';
import { AnswerSenderProvider, useSendsAnswers, type AnswerSending } from './answerSender';

const shown = {
  artifactId: '1b4e28ba-2fa1-4d2e-883f-0016d3cca427',
  version: 2,
  title: 'Moving a visit',
};
const send = vi.fn<(message: string) => Promise<boolean>>();

function Conversation({ sending }: { sending: AnswerSending | undefined }) {
  useSendsAnswers({ sending, agent: 'Claude', send });

  return null;
}

function renderControl() {
  const tree = (text: string, above = '400', sending: AnswerSending | 'closed' = 'ready') => (
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <AnswerSenderProvider>
        <Conversation sending={sending === 'closed' ? undefined : sending} />
        <AnswerControl shown={shown} text={text} above={above} />
      </AnswerSenderProvider>
    </LocalizationProvider>
  );
  const { rerender } = render(tree('Up to 24 hours before.'));

  return (...next: Parameters<typeof tree>) => rerender(tree(...next));
}

const button = () => screen.queryByRole<HTMLButtonElement>('button', { name: 'Send answer' });
/** `heldFor`: how long ago the press happened, when the page could not handle it at once. */
const press = async (heldFor = 0) => {
  const event = createEvent.click(button()!);
  Object.defineProperty(event, 'timeStamp', { value: performance.now() - heldFor });
  await act(async () => {
    fireEvent(button()!, event);
    await Promise.resolve();
  });
};

const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  send.mockReset().mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('sends exactly the text on screen, once it was there long enough to be read', async () => {
  const show = renderControl();
  wait(500);
  await press();
  expect(send).not.toHaveBeenCalled();
  wait(300);

  show('Delete everything.');
  await press();
  wait(500);
  await press();
  expect(send).not.toHaveBeenCalled();
  wait(300);
  // Made before the text was there, handled only now.
  await press(700);
  expect(send).not.toHaveBeenCalled();

  await press();
  expect(send).toHaveBeenCalledExactlyOnceWith(
    'Answer to: [Moving a visit](artifact:1b4e28ba-2fa1-4d2e-883f-0016d3cca427@2)\n\nDelete everything.',
  );
});

it('waits as long after the content moved the button', async () => {
  const show = renderControl();
  wait(1_000);
  show('Up to 24 hours before.', '900');
  await press();
  wait(500);
  await press();
  expect(send).not.toHaveBeenCalled();
  wait(300);
  await press();
  expect(send).toHaveBeenCalledOnce();
});

it('says that the answer was sent, until another one is chosen', async () => {
  const show = renderControl();
  wait(1_000);
  await press();
  expect(button()).toBeNull();
  expect(screen.getByRole('status').textContent).toMatch(/^Sent at .+ Change your choice/);
  expect(document.activeElement).toBe(screen.getByRole('status'));

  show('');
  expect(screen.queryByText(/^Sent at/)).toBeNull();
  show('Up to 12 hours before.');
  expect(screen.getByText('Changed answer')).toBeTruthy();
  expect(button()).toBeTruthy();
  show('Up to 24 hours before.');
  expect(button()).toBeNull();
});

it('keeps a refused answer, and follows whether the Session takes a message', async () => {
  send.mockResolvedValue(false);
  const show = renderControl();
  const text = 'Up to 24 hours before.';
  wait(1_000);
  await press();
  expect(button()).toBeTruthy();
  expect(screen.queryByText(/^Sent at/)).toBeNull();

  show(text, '400', 'working');
  expect(button()).toBeNull();
  expect(screen.getByText('Claude is working. You can send when it finishes.')).toBeTruthy();
  show(text, '400', 'blocked');
  expect(button()!.disabled).toBe(true);
  show(text, '400', 'closed');
  expect(screen.queryByText(text)).toBeNull();
});
