// @vitest-environment jsdom
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSpecFlowI18n, LocalizationProvider } from '../../../../../i18n';
import { artifactAddress } from '@nevo/specflow-contracts/sessions';
import type { SendOutcome, SentAnswer } from '../../feed';
import { AnswerControl } from './AnswerControl';
import { AnswerSenderProvider, useSendsAnswers, type AnswerSending } from './answerSender';

const shown = {
  artifactId: '1b4e28ba-2fa1-4d2e-883f-0016d3cca427',
  version: 2,
  title: 'Moving a visit',
};
const send = vi.fn<(message: string) => Promise<SendOutcome>>();
let answers: Record<string, SentAnswer>;

function Conversation({ sending }: { sending: AnswerSending | undefined }) {
  useSendsAnswers({ sending, agent: 'Claude', answers, send });

  return null;
}

const short = 'Up to 24 hours before.';

function renderControl(docked = false, first = short) {
  const tree = (text: string, sending: AnswerSending | 'closed' = 'ready') => (
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <AnswerSenderProvider>
        <Conversation sending={sending === 'closed' ? undefined : sending} />
        <AnswerControl shown={shown} text={text} docked={docked} />
      </AnswerSenderProvider>
    </LocalizationProvider>
  );
  const { rerender } = render(tree(first));

  return (...next: Parameters<typeof tree>) => rerender(tree(...next));
}

const button = (name = 'Send answer') => screen.queryByRole<HTMLButtonElement>('button', { name });
/** `heldFor`: how long ago the press happened, when the page could not handle it at once. */
const press = async (heldFor = 0, name?: string) => {
  const event = createEvent.click(button(name)!);
  Object.defineProperty(event, 'timeStamp', { value: performance.now() - heldFor });
  await act(async () => {
    fireEvent(button(name)!, event);
    await Promise.resolve();
  });
};

const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
let top: number;

beforeEach(() => {
  vi.useFakeTimers();
  top = 400;
  answers = {};
  vi.spyOn(HTMLButtonElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(20, top, 140, 36),
  );
  send.mockReset().mockResolvedValue('sent');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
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

it('says that a press was too early, and sends only the next one', async () => {
  const show = renderControl();
  const line = () => screen.queryByText('Press again to send.');
  const status = screen.getByRole('status');
  wait(300);
  expect(line()).toBeNull();
  await press();
  expect(line()).toBe(status);
  // Not later by itself.
  wait(5_000);
  expect(send).not.toHaveBeenCalled();

  show('Up to 12 hours before.');
  expect(line()).toBeNull();
  show(short);
  expect(line()).toBeNull();
  wait(300);
  await press();
  expect(line()).toBeTruthy();
  // The line does not start the time again.
  wait(400);
  await press();
  expect(send).toHaveBeenCalledOnce();
  expect(line()).toBeNull();
});

it.each([
  ['a scroll', () => window.dispatchEvent(new Event('scroll'))],
  // Nothing says so: another proposal above, a notice, the layout.
  ['anything else', () => undefined],
])('waits as long after %s moved the button', async (_what, notify) => {
  renderControl();
  wait(2_000);
  top = 160;
  notify();
  await press();
  wait(550);
  await press();
  expect(send).not.toHaveBeenCalled();
  wait(200);
  await press();
  expect(send).toHaveBeenCalledOnce();
});

it('shows a long text page by page before it can be sent', async () => {
  const box = { scrollHeight: 900, clientHeight: 250 };
  for (const [name, value] of Object.entries(box)) {
    vi.spyOn(HTMLElement.prototype, name as keyof typeof box, 'get').mockReturnValue(value);
  }

  renderControl(true, 'Long');
  const text = screen.getByText('Long');
  text.style.lineHeight = '20px';
  const more = () => press(0, 'Show more');

  expect(button()).toBeNull();
  for (const scrolled of [230, 460]) {
    wait(800);
    await more();
    expect(text.scrollTop).toBe(scrolled);
    // The other press of a double one.
    await more();
    expect(text.scrollTop).toBe(scrolled);
    expect(screen.queryByText('Press again to send.')).toBeNull();
  }

  wait(800);
  await more();
  expect(button('Show more')).toBeNull();
  await press();
  expect(send).not.toHaveBeenCalled();
  wait(800);
  await press();
  expect(send).toHaveBeenCalledOnce();
});

it('follows what the conversation knows was sent, until another answer is chosen', () => {
  const show = renderControl();
  expect(button()!.getAttribute('aria-describedby')).toBe(screen.getByText(short).id);
  // Whoever sent it: this control, the preview, or a retry above the message box.
  answers = { [artifactAddress(shown.artifactId, 2)]: { text: short, at: '2026-12-26T10:00:00Z' } };
  show(short);
  expect(button()).toBeNull();
  expect(screen.getByRole('status').textContent).toMatch(/^Sent at .+ Change your choice/);

  show('');
  expect(screen.queryByText(/^Sent at/)).toBeNull();
  show('Up to 12 hours before.');
  expect(screen.getByText('Changed answer')).toBeTruthy();
  expect(button()).toBeTruthy();
  show(short);
  expect(button()).toBeNull();
});

it('says in the preview why nothing was sent, or that nobody knows', async () => {
  const show = renderControl(true);
  show(short, 'working');
  expect(button()).toBeNull();
  expect(screen.getByText('Claude is working. You can send when it finishes.')).toBeTruthy();
  show(short, 'blocked');
  expect(button()!.disabled).toBe(true);
  expect(screen.getByText(/^You cannot send now/)).toBeTruthy();

  show(short);
  wait(1_000);
  send.mockResolvedValue('refused');
  await press();
  expect(button()!.disabled).toBe(false);
  expect(screen.getByText(/^Not sent/)).toBeTruthy();

  wait(1_000);
  send.mockResolvedValue('unconfirmed');
  await press();
  // The request is kept, so nothing else can be sent.
  show(short, 'blocked');
  expect(screen.queryByText(/^Not sent/)).toBeNull();
  expect(screen.getByText(/^It is not known whether the answer arrived/)).toBeTruthy();

  show(short, 'closed');
  expect(screen.queryByText(short)).toBeNull();
});
