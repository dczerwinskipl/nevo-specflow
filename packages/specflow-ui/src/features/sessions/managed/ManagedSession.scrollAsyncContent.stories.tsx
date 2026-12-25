import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';
import type { ConversationEntry } from '@nevo/specflow-contracts/sessions';
import { settleViewport } from '../../../test-support/viewportSettle.stories-support';
import { ManagedSession } from './ManagedSession';
import { fixtureSessionId } from './managedSession.stories-support';
import { longConversationSnapshot } from './managedSession.fullSession.stories-support';
import { liveFixtureApi } from './managedSession.liveFeed.stories-support';
import { genericSpecLevelContext } from './context/sessionContextFixtures';
import { Environment } from './managedSession.storyHelpers.stories-support';
import {
  awaySettled,
  distanceFromBottom,
  expectReadingPosition,
  firstVisibleEntry,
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

function growingAnswer(id: string, after: ConversationEntry, below = ''): ConversationEntry {
  return {
    id,
    turnId: after.turnId,
    ordinal: after.ordinal + 0.5,
    revision: 1,
    kind: 'answer',
    createdAt: after.createdAt,
    text: {
      text: `${GROWING_ANSWER_TEXT}\n\n\`\`\`text\nadmission -> turn\n\`\`\`${below}`,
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
          40,
      );
      await awaySettled(canvasElement);
      const anchor = firstVisibleEntry(scroller);

      await blockGrows(scroller, growing.id, scrollEventInFlight);
      await nextFrames();
      await expectReadingPosition(scroller, anchor, 'after the answer above grew');
      await expect(latestPill(canvasElement), 'still reading: the pill stays').not.toBeNull();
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

/** One answer longer than the screen: the block that grows is above the paragraph being read. */
function contentGrowsAboveInTheSameAnswer(viewport: { width: number; height: number }): Scenario {
  const paragraphs = Array.from(
    { length: 30 },
    (_, index) => `Paragraph ${index + 1} of the same answer, below the block that grows.`,
  );
  const snapshot = longConversationSnapshot();
  const growing = growingAnswer(
    'growing-answer',
    snapshot.entries.at(-1)!,
    `\n\n${paragraphs.join('\n\n')}`,
  );
  snapshot.entries.push(growing);
  const live = liveFixtureApi(snapshot);

  return {
    args: { api: live.api },
    play: async ({ canvasElement }) => {
      await settleViewport(viewport.width, viewport.height);
      const scroller = await followingLongConversation(canvasElement, GROWING_ANSWER_TEXT);
      const read = [...entryOf(scroller, growing.id).querySelectorAll('p')].find((paragraph) =>
        paragraph.textContent.startsWith('Paragraph 5 '),
      )!;
      const offset = () => read.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      readerScrollsTo(scroller, scroller.scrollTop + offset() - 5);
      await awaySettled(canvasElement);
      const before = offset();

      await blockGrows(scroller, growing.id);
      await nextFrames();
      await expect(
        Math.abs(offset() - before),
        'the paragraph being read stays where it was',
      ).toBeLessThanOrEqual(2);
    },
  };
}

export const ScrollPositionContentGrowsAboveInTheSameAnswerStacked: Story = {
  tags: ['contract'],
  ...contentGrowsAboveInTheSameAnswer(STACKED),
};
export const ScrollPositionContentGrowsAboveInTheSameAnswerSplit: Story = {
  tags: ['contract'],
  ...contentGrowsAboveInTheSameAnswer(SPLIT),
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
