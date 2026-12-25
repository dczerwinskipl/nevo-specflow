import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import type { ConversationEntry } from '@nevo/specflow-contracts/sessions';
import { settleViewport } from '../../../test-support/viewportSettle.stories-support';
import { ManagedSession } from './ManagedSession';
import {
  artifactFixtures,
  artifactsApi,
  reference,
} from './artifacts/sessionArtifacts.stories-support';
import { fixtureApi, fixtureSessionId } from './managedSession.stories-support';
import { longConversationSnapshot } from './managedSession.fullSession.stories-support';
import { liveFixtureApi } from './managedSession.liveFeed.stories-support';
import { genericSpecLevelContext } from './context/sessionContextFixtures';
import { Environment } from './managedSession.storyHelpers.stories-support';
import {
  awaySettled,
  distanceFromBottom,
  followingLongConversation,
  latestPill,
  nextFrames,
  readerScrollsTo,
  SPLIT,
  STACKED,
} from './managedSession.scrollPosition.stories-support';

/**
 * Where the conversation stays when content grows on its own, after it was rendered: a block of an
 * answer (a diagram drawn late, a code block) gets taller with no new message, no re-render of the
 * screen and no resize of the scroller (`conversation/useConversationScroll.ts` observes the
 * content itself). Following keeps the latest message pinned; a reader above it keeps the entry, or
 * the paragraph of a long answer, they were reading.
 * Same title as the other Managed Session groups; hidden `contract`.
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
    owner: 'scroll-async-content-story',
    api: liveFixtureApi(longConversationSnapshot()).api,
    sessionContext: genericSpecLevelContext(),
  },
} satisfies Meta<typeof ManagedSession>;
export default meta;
type Story = StoryObj<typeof meta>;
type Scenario = Pick<Story, 'args' | 'play'>;

const GROWING_ANSWER_TEXT = 'Poniżej schemat przepływu, o który pytałeś.';
const GROWN_BY_PX = 400;
const READ = 'This is the text being read';

function growingAnswer(id: string, after: ConversationEntry): ConversationEntry {
  return {
    id,
    turnId: after.turnId,
    ordinal: after.ordinal + 0.5,
    revision: 1,
    kind: 'answer',
    createdAt: after.createdAt,
    text: {
      text: `${GROWING_ANSWER_TEXT}\n\n\`\`\`text\nadmission -> turn\n\`\`\``,
      complete: true,
    },
  };
}

function entryOf(scroller: HTMLElement, entryId: string) {
  return scroller.querySelector<HTMLElement>(`[data-entry-id="${CSS.escape(entryId)}"]`)!;
}

/**
 * The code block of `entryId` gets taller, with nothing on the React side changing. With
 * `scrollEventInFlight`, a `scroll` event the browser queued earlier (for a position the screen
 * itself had just written) is delivered in the same task, before anything re-applied the position:
 * it reports no movement of the view, only the content that moved under it.
 */
async function blockGrows(scroller: HTMLElement, entryId: string, scrollEventInFlight = false) {
  const block = entryOf(scroller, entryId).querySelector('pre')!;
  const before = block.getBoundingClientRect().height;
  block.style.height = `${before + GROWN_BY_PX}px`;
  await expect(block.getBoundingClientRect().height, 'the answer grew').toBeGreaterThan(
    before + GROWN_BY_PX - 2,
  );
  if (scrollEventInFlight) {
    scroller.dispatchEvent(new Event('scroll'));
  }
}

function contentGrowsAboveWhileReading(
  viewport: { width: number; height: number },
  scrollEventInFlight = false,
  pastTheAnswer = 40,
): Scenario {
  const snapshot = longConversationSnapshot();
  const middle = snapshot.entries[Math.floor(snapshot.entries.length / 2)]!;
  const growing = growingAnswer('growing-answer', middle);
  snapshot.entries = [
    ...snapshot.entries.filter((entry) => entry.ordinal <= middle.ordinal),
    growing,
    ...snapshot.entries.filter((entry) => entry.ordinal > middle.ordinal),
  ];
  const live = liveFixtureApi(snapshot);

  return {
    args: { api: live.api },
    play: async ({ canvasElement }) => {
      await settleViewport(viewport.width, viewport.height);
      const lastText = snapshot.entries.at(-1)!.text.text;
      const scroller = await followingLongConversation(canvasElement, lastText);

      // The reader reads just below the growing answer: it is above their first line.
      readerScrollsTo(
        scroller,
        scroller.scrollTop +
          entryOf(scroller, growing.id).getBoundingClientRect().bottom -
          scroller.getBoundingClientRect().top +
          pastTheAnswer,
      );
      await awaySettled(canvasElement);
      const next = entryOf(scroller, snapshot.entries[snapshot.entries.indexOf(growing) + 1]!.id);
      const offset = () => next.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      const before = offset();

      await blockGrows(scroller, growing.id, scrollEventInFlight);
      await nextFrames();
      await expect(
        Math.abs(offset() - before),
        'the entry being read stays where it was',
      ).toBeLessThanOrEqual(2);
      await expect(latestPill(canvasElement), 'still reading: the pill stays').not.toBeNull();
      // No button is left half covered by the header for the accessibility check.
      readerScrollsTo(scroller, scroller.scrollTop + Math.max(0, offset()) + 5);
    },
  };
}

export const ScrollPositionContentGrowsAboveWhileReadingStacked: Story = {
  tags: ['contract'],
  ...contentGrowsAboveWhileReading(STACKED),
};
export const ScrollPositionContentGrowsAboveWhileReadingSplit: Story = {
  tags: ['contract'],
  ...contentGrowsAboveWhileReading(SPLIT),
};
export const ScrollPositionContentGrowsAboveWithScrollEventInFlightStacked: Story = {
  tags: ['contract'],
  ...contentGrowsAboveWhileReading(STACKED, true),
};
export const ScrollPositionContentGrowsAboveWithScrollEventInFlightSplit: Story = {
  tags: ['contract'],
  ...contentGrowsAboveWhileReading(SPLIT, true),
};

/**
 * The reader's top edge is on the row of actions under an answer: its text is above, so the entry
 * below is the one being read.
 */
export const ScrollPositionContentGrowsAboveTheActionsRow: Story = {
  tags: ['contract'],
  ...contentGrowsAboveWhileReading(SPLIT, false, -10),
};

const BLOCK = ['```text', 'admission -> turn', '```'];
const REST = Array.from({ length: 30 }, (_, index) => `Part ${index + 2} of the same answer.`);

/** Where the text being read stands in the answer, below the block that grows. */
const sameAnswer = {
  paragraph: [...BLOCK, '', READ, '', ...REST.flatMap((text) => [text, ''])],
  /** An item with blank lines holds paragraphs. */
  item: [
    '1. Step',
    '',
    ...BLOCK.map((line) => `   ${line}`),
    '',
    `   ${READ}`,
    '',
    ...REST.flatMap((text, index) => [`${index + 2}. ${text}`, '']),
  ],
  /** An item without them holds bare text. */
  tightItem: [
    '1. Step',
    ...BLOCK.map((line) => `   ${line}`),
    `   ${READ}`,
    ...REST.map((text, index) => `${index + 2}. ${text}`),
  ],
  quote: [
    ...['Step', '', ...BLOCK, '', READ].map((line) => `> ${line}`),
    '',
    ...REST.flatMap((text) => [text, '']),
  ],
};

/** The top of the text being read, from the scroller's top edge. */
function readTextOffset(scroller: HTMLElement, entryId: string) {
  const texts = document.createTreeWalker(
    entryOf(scroller, entryId),
    NodeFilter.SHOW_TEXT,
    (text) =>
      text.textContent?.includes(READ) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
  );
  const read = document.createRange();
  read.selectNode(texts.nextNode()!);

  return read.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
}

/** One answer longer than the screen: the block that grows is above the text being read. */
function contentGrowsAboveInTheSameAnswer(
  viewport: { width: number; height: number },
  place: keyof typeof sameAnswer,
): Scenario {
  const snapshot = longConversationSnapshot();
  const growing = growingAnswer('growing-answer', snapshot.entries.at(-1)!);
  growing.text.text = [GROWING_ANSWER_TEXT, '', ...sameAnswer[place]].join('\n');
  snapshot.entries.push(growing);
  const live = liveFixtureApi(snapshot);

  return {
    args: { api: live.api },
    play: async ({ canvasElement }) => {
      await settleViewport(viewport.width, viewport.height);
      const scroller = await followingLongConversation(canvasElement, GROWING_ANSWER_TEXT);
      const offset = () => readTextOffset(scroller, growing.id);
      readerScrollsTo(scroller, scroller.scrollTop + offset() - 5);
      await awaySettled(canvasElement);
      const before = offset();
      await expect(Math.abs(before - 5), 'the reader is at the text').toBeLessThanOrEqual(2);

      await blockGrows(scroller, growing.id);
      await nextFrames();
      await expect(
        Math.abs(offset() - before),
        'the text being read stays where it was',
      ).toBeLessThanOrEqual(2);
    },
  };
}

export const ScrollPositionContentGrowsAboveInTheSameAnswerStacked: Story = {
  tags: ['contract'],
  ...contentGrowsAboveInTheSameAnswer(STACKED, 'paragraph'),
};
export const ScrollPositionContentGrowsAboveInTheSameAnswerSplit: Story = {
  tags: ['contract'],
  ...contentGrowsAboveInTheSameAnswer(SPLIT, 'paragraph'),
};
export const ScrollPositionContentGrowsAboveInTheSameItem: Story = {
  tags: ['contract'],
  ...contentGrowsAboveInTheSameAnswer(SPLIT, 'item'),
};
export const ScrollPositionContentGrowsAboveInTheSameTightItem: Story = {
  tags: ['contract'],
  ...contentGrowsAboveInTheSameAnswer(STACKED, 'tightItem'),
};
export const ScrollPositionContentGrowsAboveInTheSameQuote: Story = {
  tags: ['contract'],
  ...contentGrowsAboveInTheSameAnswer(SPLIT, 'quote'),
};

/**
 * An artifact of an answer takes its height only when it was read and drawn, while the reader is
 * already below it.
 */
function artifactArrivesAboveWhileReading(viewport: { width: number; height: number }): Scenario {
  const snapshot = longConversationSnapshot();
  const middle = snapshot.entries[Math.floor(snapshot.entries.length / 2)]!;
  const answer = growingAnswer('artifact-answer', middle);
  answer.text.text = [GROWING_ANSWER_TEXT, reference(0), READ].join('\n\n');
  snapshot.entries = [
    ...snapshot.entries.filter((entry) => entry.ordinal <= middle.ordinal),
    answer,
    ...snapshot.entries.filter((entry) => entry.ordinal > middle.ordinal),
  ];
  const served = artifactsApi(artifactFixtures);
  let arrive: () => void = () => undefined;
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  const { api } = liveFixtureApi(snapshot, {
    base: {
      ...fixtureApi(snapshot),
      artifacts: {
        ...served,
        version: async (...args) => {
          await arrived;

          return served.version(...args);
        },
      },
    },
  });

  return {
    args: { api },
    play: async ({ canvasElement }) => {
      await settleViewport(viewport.width, viewport.height);
      const lastText = snapshot.entries.at(-1)!.text.text;
      const scroller = await followingLongConversation(canvasElement, lastText);
      const offset = () => readTextOffset(scroller, answer.id);
      readerScrollsTo(scroller, scroller.scrollTop + offset() - 5);
      await awaySettled(canvasElement);
      const before = offset();

      arrive();
      const image = await within(entryOf(scroller, answer.id)).findByRole('img');
      await waitFor(() => expect(image.getBoundingClientRect().height).toBeGreaterThan(100));
      await nextFrames();
      await expect(
        Math.abs(offset() - before),
        'the text being read stays where it was',
      ).toBeLessThanOrEqual(2);
    },
  };
}

export const ScrollPositionArtifactArrivesAboveWhileReadingStacked: Story = {
  tags: ['contract'],
  ...artifactArrivesAboveWhileReading(STACKED),
};
export const ScrollPositionArtifactArrivesAboveWhileReadingSplit: Story = {
  tags: ['contract'],
  ...artifactArrivesAboveWhileReading(SPLIT),
};

/**
 * An answer is still written while its list is read. A blank line before the next item turns the
 * bare text of the items into paragraphs: the reader stays at the same text.
 */
export const ScrollPositionListTurnsLooseWhileReading: Story = {
  tags: ['contract'],
  ...(() => {
    const snapshot = longConversationSnapshot();
    const answer = growingAnswer('growing-answer', snapshot.entries.at(-1)!);
    const text = [
      GROWING_ANSWER_TEXT,
      '',
      `1. **Step** ${READ}, ${'several lines long, '.repeat(20)}and its details:`,
      ...REST.map((part) => `   - ${part}`),
    ].join('\n');
    answer.text.text = text;
    snapshot.entries.push(answer);
    const live = liveFixtureApi(snapshot);

    return {
      args: { api: live.api },
      play: async ({ canvasElement }) => {
        await settleViewport(SPLIT.width, SPLIT.height);
        const scroller = await followingLongConversation(canvasElement, GROWING_ANSWER_TEXT);
        const offset = () => readTextOffset(scroller, answer.id);
        // Past the first line, so the bold start of the item is no longer the text in view.
        readerScrollsTo(scroller, scroller.scrollTop + offset() + 40);
        await awaySettled(canvasElement);
        const before = offset();

        live.push({
          ...answer,
          revision: 2,
          text: { text: `${text}\n\n2. The next step`, complete: true },
        });
        await waitFor(() =>
          expect(entryOf(scroller, answer.id).textContent).toContain('The next step'),
        );
        await nextFrames();
        await expect(
          Math.abs(offset() - before),
          'the text being read stays where it was',
        ).toBeLessThanOrEqual(4);
      },
    } satisfies Scenario;
  })(),
};

function contentGrowsWhileFollowing(
  viewport: { width: number; height: number },
  scrollEventInFlight = false,
): Scenario {
  const snapshot = longConversationSnapshot();
  const growing = growingAnswer('growing-answer', snapshot.entries.at(-1)!);
  snapshot.entries.push(growing);
  const live = liveFixtureApi(snapshot);

  return {
    args: { api: live.api },
    play: async ({ canvasElement }) => {
      await settleViewport(viewport.width, viewport.height);
      const scroller = await followingLongConversation(canvasElement, GROWING_ANSWER_TEXT);

      await blockGrows(scroller, growing.id, scrollEventInFlight);
      await nextFrames();
      await expect(
        distanceFromBottom(scroller),
        'following: the grown latest message stays pinned to the bottom',
      ).toBeLessThanOrEqual(2);
      await expect(latestPill(canvasElement), 'still following: no pill').toBeNull();
    },
  };
}

export const ScrollPositionContentGrowsWhileFollowingStacked: Story = {
  tags: ['contract'],
  ...contentGrowsWhileFollowing(STACKED),
};
export const ScrollPositionContentGrowsWhileFollowingSplit: Story = {
  tags: ['contract'],
  ...contentGrowsWhileFollowing(SPLIT),
};
export const ScrollPositionContentGrowsWhileFollowingWithScrollEventInFlightStacked: Story = {
  tags: ['contract'],
  ...contentGrowsWhileFollowing(STACKED, true),
};
export const ScrollPositionContentGrowsWhileFollowingWithScrollEventInFlightSplit: Story = {
  tags: ['contract'],
  ...contentGrowsWhileFollowing(SPLIT, true),
};
