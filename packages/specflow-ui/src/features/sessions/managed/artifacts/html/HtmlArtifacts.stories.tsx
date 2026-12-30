import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test';
import { settleViewport } from '../../../../../test-support/viewportSettle.stories-support';
import { ManagedSession } from '../../ManagedSession';
import { fixtureSessionId } from '../../managedSession.stories-support';
import {
  Environment,
  NARROW_VIEWPORT,
  WIDE_VIEWPORT,
} from '../../managedSession.storyHelpers.stories-support';
import { FOLLOW_THRESHOLD_PX } from '../../conversation/scrollPosition';
import {
  distanceFromBottom,
  scrollOwnerSettled,
} from '../../managedSession.scrollPosition.stories-support';
import {
  answeringSessionApi,
  htmlFixtures,
  htmlReference,
  htmlSessionApi,
  htmlSnapshot,
} from './htmlArtifacts.stories-support';

/**
 * Interactive proposals of an agent: in an answer, beside the conversation, in the full preview and
 * at their own address. See `htmlArtifacts.stories-support.ts` for what these stories do not prove.
 */
const meta = {
  title: 'SpecFlow/Screens/Managed Session/HTML Artifacts',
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
    owner: 'html-artifacts-story',
    sessionContext: { scope: { kind: 'standalone' } },
    api: htmlSessionApi(htmlSnapshot([])),
  },
} satisfies Meta<typeof ManagedSession>;
export default meta;
type Story = StoryObj<typeof meta>;

const desktop = { globals: WIDE_VIEWPORT, tags: ['contract'] };
const phone = { globals: NARROW_VIEWPORT, tags: ['contract'] };
const { picker, rooms, broken, leaving, rules } = htmlFixtures;

const session = (owner: string, ...turns: Parameters<typeof htmlSnapshot>[0]) => ({
  owner: `html-${owner}`,
  api: htmlSessionApi(htmlSnapshot(turns)),
});
const versions = session(
  'versions',
  [
    'Zaproponuj wybór godziny.',
    [
      'Godziny stoją w siatce, a zajęte są przerywane:',
      htmlReference(picker, 1),
      'Wybrana godzina pojawia się pod siatką.',
    ],
  ],
  [
    'Dodaj potwierdzenie.',
    [
      'Wybór kończy przycisk obok podsumowania:',
      htmlReference(picker),
      'Reszta ekranu się nie zmieniła.',
    ],
  ],
);
const tall = session('tall', [
  'Pokaż całą listę sal.',
  [
    'Każda sala ma liczbę miejsc i piętro:',
    htmlReference(rooms),
    'Długą listę można zawęzić godziną.',
  ],
]);

const asked = htmlSnapshot([
  [
    'Jakie zasady przekładania trzeba jeszcze ustalić?',
    [
      'Trzy zasady trzeba jeszcze ustalić. W każdej zaznaczona jest odpowiedź, którą polecam.',
      htmlReference(rules),
      'Gdy wyślesz odpowiedź, dodam te zasady do ekranu.',
    ],
  ],
]);
const answering = answeringSessionApi(asked);
const answeringOnPhone = answeringSessionApi(asked);

const frameOf = (within: ParentNode, title: string) =>
  waitFor(async () => {
    const frame = within.querySelector<HTMLIFrameElement>(`iframe[title="${title}"]`);
    await expect(frame).not.toBeNull();
    await expect(frame).toBeVisible();
    await expect(frame!.parentElement!.offsetHeight).toBeGreaterThan(100);

    return frame!;
  });
/** A message as the browser delivers one; only a frame with an opaque origin sends as `'null'`. */
const deliver = (frame: HTMLIFrameElement, data: unknown, from: Partial<MessageEventInit> = {}) =>
  window.dispatchEvent(
    new MessageEvent('message', { data, origin: 'null', source: frame.contentWindow, ...from }),
  );
const twoPaints = () =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
/**
 * The frame in view has reported its own size for the last time. On a slow start that report would
 * otherwise come after an invented one, and take it back.
 */
const reported = async (frame: HTMLIFrameElement) => {
  await new Promise<void>((resolve) => {
    const listen = (event: MessageEvent<unknown>) => {
      if (
        event.source === frame.contentWindow &&
        (event.data as { type?: unknown }).type === 'told'
      ) {
        window.removeEventListener('message', listen);
        resolve();
      }
    };

    window.addEventListener('message', listen);
    frame.contentWindow!.postMessage({ type: 'ask' }, '*');
  });
  await twoPaints();
};

const preview = () => document.querySelector<HTMLElement>('[data-artifact-preview]');
const scrollerOf = (canvasElement: HTMLElement) =>
  canvasElement.querySelector<HTMLElement>('[data-session-scroller]')!;

/** The proposal is as tall as its content, and only its own isolated frame can say so. */
export const InAnAnswer: Story = {
  ...desktop,
  args: versions,
  play: async ({ canvasElement }) => {
    await settleViewport();
    const frame = await frameOf(canvasElement, 'Wybór godziny');
    await expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
    await reported(frame);
    const box = () => frame.parentElement!.getBoundingClientRect().height;
    const before = box();
    const size = { type: 'size', height: 900, width: 100 };
    deliver(frame, size, { source: window });
    deliver(frame, size, { origin: window.location.origin });
    deliver(frame, { ...size, height: '900' });
    deliver(frame, { ...size, type: 'navigate' });
    await twoPaints();
    await expect(box()).toBe(before);

    deliver(frame, { ...size, height: 1e9 });
    await waitFor(() => expect(frame.getBoundingClientRect().height).toBe(8000));
    // Nobody acted in it, so growing far past the window cuts it; there is nothing to fold after.
    const canvas = within(canvasElement);
    await expect(box()).toBe(Math.round(window.innerHeight * 0.72));
    await expect(canvas.getByRole('button', { name: 'Pokaż całość' })).toBeVisible();
    deliver(frame, { ...size, height: window.innerHeight * 1.2 });
    await waitFor(() => expect(box()).toBe(window.innerHeight * 1.2));
    await expect(canvas.queryByRole('button', { name: 'Pokaż całość' })).toBeNull();
    deliver(frame, { ...size, height: before });
    await waitFor(() => expect(box()).toBe(before));
    // Escape means something in the full preview only.
    frame.focus();
    deliver(frame, { type: 'escape' });
    await twoPaints();
    await expect(frame).toBeVisible();
  },
};

export const InAnAnswerPhone: Story = {
  ...phone,
  args: versions,
  play: async ({ canvasElement }) => {
    await settleViewport(390, 844);
    await frameOf(canvasElement, 'Wybór godziny');
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    // No panel on a phone: the name opens the full preview.
    await userEvent.click(
      within(canvasElement).getAllByRole('button', { name: 'Otwórz podgląd: Wybór godziny' })[0]!,
    );
    await frameOf(preview()!, 'Wybór godziny');
    await expect(preview()!.getBoundingClientRect().width).toBe(390);
  },
};

/** A proposal clearly taller than the window is cut, and opens where the person looks or acts. */
export const TallProposal: Story = {
  ...desktop,
  args: tall,
  play: async ({ canvasElement }) => {
    await settleViewport();
    const frame = await frameOf(canvasElement, 'Lista sal');
    const box = frame.parentElement!;
    await expect(box.offsetHeight).toBe(Math.round(window.innerHeight * 0.72));
    await scrollOwnerSettled(scrollerOf(canvasElement));
    const top = () => box.getBoundingClientRect().top;
    const canvas = within(canvasElement);

    const cutTop = top();
    await userEvent.click(canvas.getByRole('button', { name: 'Pokaż całość' }));
    await expect(box.offsetHeight).toBeGreaterThan(window.innerHeight);
    await twoPaints();
    await expect(Math.abs(top() - cutTop)).toBeLessThan(1);

    const close = canvas.getByRole('button', { name: 'Zwiń' });
    close.scrollIntoView({ block: 'center' });
    await scrollOwnerSettled(scrollerOf(canvasElement));
    const pressed = close.getBoundingClientRect().top;
    await userEvent.click(close);
    await twoPaints();
    await expect(box.offsetHeight).toBe(Math.round(window.innerHeight * 0.72));
    await expect(Math.abs(close.getBoundingClientRect().top - pressed)).toBeLessThan(1);

    const foldedTop = top();
    frame.focus();
    await canvas.findByRole('button', { name: 'Zwiń' });
    await twoPaints();
    await expect(box.offsetHeight).toBeGreaterThan(window.innerHeight);
    await expect(Math.abs(top() - foldedTop)).toBeLessThan(1);
    deliver(frame, { type: 'size', height: 300, width: 100 });
    await waitFor(() => expect(canvas.queryByRole('button', { name: 'Zwiń' })).toBeNull());
  },
};

/** The content may grow long after the person read on, with the focus still in it. */
export const GrowsAwayFromTheReader: Story = {
  ...desktop,
  args: session(
    'grows',
    ['Zaproponuj wybór godziny.', ['Godziny stoją w siatce:', htmlReference(picker)]],
    [
      'Opisz sale.',
      Array.from({ length: 40 }, (_, index) => `Sala ${index + 1} ma okna na dziedziniec.`),
    ],
  ),
  play: async ({ canvasElement }) => {
    await settleViewport();
    const read = await within(canvasElement).findByText('Sala 20 ma okna na dziedziniec.');
    const scroller = scrollerOf(canvasElement);
    await scrollOwnerSettled(scroller);
    void fireEvent.wheel(scroller, { deltaY: -100 });
    scroller.scrollTop = 0;
    const frame = await frameOf(canvasElement, 'Wybór godziny');
    await reported(frame);
    const box = frame.parentElement!;
    frame.focus();
    const grow = async (height: number) => {
      deliver(frame, { type: 'size', height, width: 100 });
      // A busy machine was measured to hold the page itself for over a second.
      await waitFor(() => expect(box.offsetHeight).toBe(height), { timeout: 5_000 });
      await twoPaints();
    };

    void fireEvent.wheel(scroller);
    read.scrollIntoView({ block: 'center' });
    // The scroll is handled before the frame grows.
    await twoPaints();
    await scrollOwnerSettled(scroller);
    await expect(box.getBoundingClientRect().bottom).toBeLessThan(0);
    const before = read.getBoundingClientRect().top;
    await grow(box.offsetHeight + 300);
    await expect(Math.abs(read.getBoundingClientRect().top - before)).toBeLessThan(1);

    void fireEvent.wheel(scroller);
    scroller.scrollTop = scroller.scrollHeight;
    await twoPaints();
    await scrollOwnerSettled(scroller);
    await grow(box.offsetHeight + 300);
    await expect(
      scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop,
    ).toBeLessThanOrEqual(1);
    await expect(canvasElement.querySelector('[data-return-to-latest]')).toBeNull();
  },
};

export const TallProposalPhone: Story = {
  ...phone,
  // The cut is a share of the window at the first height, so the window has its size from the start:
  // cut for a lower one, the proposal leaves nothing to scroll here.
  parameters: {
    viewport: {
      options: {
        phone390: { name: '390 px', styles: { width: '390px', height: '844px' }, type: 'mobile' },
      },
    },
  },
  globals: { viewport: { value: 'phone390', isRotated: false } },
  args: tall,
  play: async ({ canvasElement }) => {
    await settleViewport(390, 844);
    await frameOf(canvasElement, 'Lista sal');
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    // The arrow to the end takes a press only on itself: "Show all" may stand level with it.
    const scroller = scrollerOf(canvasElement);
    await scrollOwnerSettled(scroller);
    // There is no arrow this close to the end, and none where the end is not followed yet.
    await waitFor(async () => {
      await expect(scroller.scrollTop).toBeGreaterThan(FOLLOW_THRESHOLD_PX);
      await expect(distanceFromBottom(scroller)).toBeLessThanOrEqual(1);
    });
    void fireEvent.wheel(scroller, { deltaY: -100 });
    scroller.scrollTop = 0;
    const arrow = await waitFor(() => {
      const button = canvasElement.querySelector('[data-return-to-latest]');
      if (!button) {
        throw new Error('No arrow yet');
      }

      return button;
    });
    const { left, top, width, height } = arrow.getBoundingClientRect();
    const pressed = (x: number) => document.elementFromPoint(x, top + height / 2);
    await expect(arrow.contains(pressed(left + width / 2))).toBe(true);
    await expect(arrow.parentElement!.contains(pressed(left - 40))).toBe(false);
  },
};

/** The agent hears about a broken proposal only from the person: the message is prepared, not sent. */
export const ScriptError: Story = {
  ...desktop,
  args: session('broken', [
    'Pokaż, które godziny są zajęte.',
    ['Zajętość widać przy każdej godzinie:', htmlReference(broken)],
  ]),
  play: async ({ canvasElement }) => {
    await settleViewport();
    await frameOf(canvasElement, 'Wybór godziny z zajętością');
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole('button', { name: 'Napisz o tym do agenta' }));
    const editor = canvasElement.querySelector<HTMLTextAreaElement>('#managed-message')!;
    await expect(editor).toHaveFocus();
    await expect(editor.value).toMatch(
      /^W podglądzie „Wybór godziny z zajętością”, wersja 1, jest błąd skryptu: .*showOccupancy/,
    );
  },
};

/** Content that left for another page is gone; a new start brings it back. */
export const LeftForAnotherPage: Story = {
  ...desktop,
  args: session('leaving', [
    'Dodaj przejście do szczegółów.',
    ['Szczegóły otwiera przycisk:', htmlReference(leaving)],
  ]),
  play: async ({ canvasElement }) => {
    await settleViewport();
    const frame = await frameOf(canvasElement, 'Szczegóły sali');
    void fireEvent.load(frame);
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('Nie udało się pokazać podglądu.')).toBeVisible();
    await expect(canvasElement.querySelector('iframe')).toBeNull();
    await userEvent.click(canvas.getByRole('button', { name: 'Spróbuj ponownie' }));
    await frameOf(canvasElement, 'Szczegóły sali');
    await expect(canvas.queryByText('Nie udało się pokazać podglądu.')).toBeNull();
  },
};

/** The last start of this proposal froze the page, so it waits for the person. */
export const FrozeThePage: Story = {
  ...desktop,
  args: session('froze', [
    'Pokaż, które godziny są zajęte.',
    ['Zajętość widać przy każdej godzinie:', htmlReference(picker, 1)],
  ]),
  beforeEach: () => {
    const key = `nevo-specflow.preview-starting.artifact:${picker.artifact.artifactId}@1`;
    localStorage.setItem(key, String(Date.now() - 60_000));

    return () => localStorage.removeItem(key);
  },
  play: async ({ canvasElement }) => {
    await settleViewport();
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText('Strona przestała odpowiadać, gdy ten podgląd się uruchamiał.'),
    ).toBeVisible();
    await expect(canvasElement.querySelector('iframe')).toBeNull();
    // Which proposal waits, and the download, which starts nothing.
    await expect(
      await canvas.findByRole('button', { name: 'Więcej działań: Wybór godziny' }),
    ).toBeVisible();
  },
};

/** Beside the conversation, then in the full preview, which leaves the panel at the version chosen. */
export const BesideAndFullPreview: Story = {
  ...desktop,
  args: versions,
  play: async ({ canvasElement }) => {
    await settleViewport();
    await frameOf(canvasElement, 'Wybór godziny');
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getAllByRole('button', { name: 'Otwórz obok rozmowy: Wybór godziny' })[0]!,
    );
    const stage = () => canvasElement.querySelector<HTMLElement>('[data-html-stage]');
    await waitFor(() => expect(stage()).not.toBeNull());
    await frameOf(stage()!, 'Wybór godziny');

    const opener = canvas.getByRole('button', { name: 'Otwórz podgląd' });
    await userEvent.click(opener);
    await frameOf(preview()!, 'Wybór godziny');
    const dialog = within(preview()!);
    await userEvent.click(dialog.getByRole('radio', { name: 'Telefon' }));
    await waitFor(() =>
      expect(preview()!.querySelector('iframe')!.getBoundingClientRect().width).toBe(390),
    );
    await userEvent.click(dialog.getByRole('button', { name: 'Pokaż wersję 2' }));
    const frame = await frameOf(preview()!, 'Wybór godziny');
    // Without the focus the content cannot close anything.
    deliver(frame, { type: 'escape' });
    await twoPaints();
    await expect(preview()).not.toBeNull();
    frame.focus();
    deliver(frame, { type: 'escape' });
    await waitFor(() => expect(preview()).toBeNull());
    await waitFor(() => expect(document.activeElement).toHaveAccessibleName('Otwórz podgląd'));
    await expect(
      within(stage()!.closest('[data-workspace-surface]')!).getByText('Wersja 2'),
    ).toBeVisible();
  },
};

const answerIn = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-artifact-answer]')!;
/** Presses the button once the answer was there long enough to be read. */
const sendAnswer = async (root: HTMLElement) => {
  await new Promise((resolve) => setTimeout(resolve, 700));
  await userEvent.click(within(answerIn(root)).getByRole('button', { name: 'Wyślij odpowiedź' }));
};

const recommended =
  'Wizytę można przełożyć do 24 godzin przed terminem, najwyżej 2 razy. Gdy lekarz nie ma wolnych terminów, pokaż terminy innych lekarzy tej specjalności.';

/** What the person chooses in a proposal stands under it, and is sent as their message from there. */
export const Answer: Story = {
  ...desktop,
  args: { owner: 'html-answer', api: answering.api },
  play: async ({ canvasElement }) => {
    await settleViewport();
    const frame = await frameOf(canvasElement, 'Zasady przekładania wizyty');
    const canvas = within(canvasElement);
    await expect(await canvas.findByText(recommended)).toBeVisible();
    const editor = canvasElement.querySelector<HTMLTextAreaElement>('#managed-message')!;
    await userEvent.type(editor, 'Mam jeszcze pytanie');

    // Withdrawn, and chosen again: several in one paint count as the last one. What the person
    // presses in the proposal stays under the pointer.
    deliver(frame, { type: 'answer', text: '' });
    await waitFor(() => expect(answerIn(canvasElement)).toBeNull());
    await scrollOwnerSettled(scrollerOf(canvasElement));
    frame.focus();
    const top = frame.getBoundingClientRect().top;
    deliver(frame, { type: 'answer', text: 'Pierwsza.' });
    deliver(frame, { type: 'answer', text: 'Najwyżej raz.\n\nBez wyjątków.' });
    await twoPaints();
    await expect(answerIn(canvasElement)).toHaveTextContent('Najwyżej raz. Bez wyjątków.');
    await expect(Math.abs(frame.getBoundingClientRect().top - top)).toBeLessThan(1);

    await sendAnswer(canvasElement);
    await expect(answering.sent).toEqual([
      `Odpowiedź na: ${htmlReference(rules).slice(1)}\n\nNajwyżej raz.\n\nBez wyjątków.`,
    ]);
    await waitFor(() =>
      expect(answerIn(canvasElement)).toHaveTextContent(
        /^Wysłano o .+ Zmień wybór, aby wysłać ponownie\.$/,
      ),
    );
    await expect(editor.value).toBe('Mam jeszcze pytanie');
    await expect(
      await canvas.findByRole('button', { name: 'Odpowiedź na: Zasady przekładania wizyty' }),
    ).toBeVisible();
  },
};

/** The full preview holds what was chosen in it; sending from there leads to the message. */
export const AnswerInTheFullPreviewPhone: Story = {
  ...phone,
  args: { owner: 'html-answer-phone', api: answeringOnPhone.api },
  play: async ({ canvasElement }) => {
    await settleViewport(390, 844);
    await frameOf(canvasElement, 'Zasady przekładania wizyty');
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole('button', { name: 'Otwórz podgląd: Zasady przekładania wizyty' }),
    );
    await frameOf(preview()!, 'Zasady przekładania wizyty');
    await within(preview()!).findByText(recommended);
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    await sendAnswer(preview()!);
    await waitFor(() => expect(preview()).toBeNull());
    await expect(answeringOnPhone.sent).toHaveLength(1);
    const link = await canvas.findByRole('button', {
      name: 'Odpowiedź na: Zasady przekładania wizyty',
    });
    await waitFor(() => expect(link.getBoundingClientRect().bottom).toBeLessThan(844));
    await expect(link.getBoundingClientRect().top).toBeGreaterThan(0);
  },
};
