import type { Meta, StoryObj } from '@storybook/react-vite';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SessionOptions, SessionReuseOption } from '@nevo/specflow-contracts/workflow';
import { TestServicesRouterContext } from '../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowAppServices } from '../../services';
import { withLocale } from '../../i18n/StoryLocalization';
import { SessionChoiceMock } from './SessionChoiceMock.stories-support';

/**
 * "Review the breakdown" after the Specification went back to add Tasks: the reviewer worked in
 * other steps too, so its Sessions of the solution reviews can be continued as well.
 */
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function session(
  sessionId: string,
  [step, stepTitle, attempt]: readonly [string, string, number],
  minutes: number,
  agent: 'opus' | 'astra',
  extra: Partial<SessionReuseOption> = {},
): SessionReuseOption {
  return {
    sessionId,
    source: 'earlier',
    origin: { step, stepTitle, attempt, at: minutesAgo(minutes) },
    available: true,
    launch:
      agent === 'opus'
        ? { archetype: 'reviewer', provider: 'claude', model: 'opus', effort: 'high' }
        : { archetype: 'reviewer', provider: 'codex', model: 'gpt-6.3-astra', effort: 'xhigh' },
    ...extra,
  };
}

const solution = (attempt: number) => ['solution-review', 'Review the solution', attempt] as const;
const breakdown = (attempt: number) =>
  ['breakdown-review', 'Review the breakdown', attempt] as const;
// Only Codex reports how full its context is today.
const context = (occupiedTokens: number) => ({
  context: { occupiedTokens, capacityTokens: 272_000 },
});

const newest = session('s-1', solution(3), 25, 'opus');
const several: SessionOptions = {
  preferred: { kind: 'reuse', sessionId: 's-1' },
  canStartFresh: true,
  canReuseCurrent: false,
  reuse: [
    newest,
    session('s-2', solution(1), 60 * 5, 'astra', context(168_000)),
    session('s-3', breakdown(1), 60 * 26, 'astra', context(84_000)),
  ],
};

const meta = {
  title: 'SpecFlow/Mocks/Session choice',
  component: SessionChoiceMock,
  decorators: [
    (Story) => (
      <QueryClientProvider client={new QueryClient()}>
        <TestServicesRouterContext services={createSpecFlowAppServices()}>
          <Story />
        </TestServicesRouterContext>
      </QueryClientProvider>
    ),
  ],
  parameters: { layout: 'fullscreen' },
  args: { step: 'Review the breakdown', options: several },
} satisfies Meta<typeof SessionChoiceMock>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The reviewer's newest Session is preselected although it worked in another step. */
export const DefaultPreselected: Story = { decorators: [withLocale('en')] };

export const DefaultPreselectedPolish: Story = { decorators: [withLocale('pl')] };

/** The other choice: a new Session with its agent, as today. */
export const NewSessionChosen: Story = {
  decorators: [withLocale('en')],
  args: { options: { ...several, preferred: { kind: 'fresh' } } },
};

/** One Session is busy and may be chosen to wait for; an archived one may not. */
export const OneCannotContinue: Story = {
  decorators: [withLocale('en')],
  args: {
    options: {
      ...several,
      reuse: [
        several.reuse[0]!,
        { ...several.reuse[1]!, available: false, reason: 'session-busy' },
        { ...several.reuse[2]!, available: false, reason: 'session-archived' },
      ],
    },
  },
};

/** The default is busy: it stays selected with its context, and the owner may wait or choose another. */
export const DefaultBusy: Story = {
  decorators: [withLocale('en')],
  args: {
    options: {
      ...several,
      reuse: [{ ...newest, available: false, reason: 'session-busy' }, ...several.reuse.slice(1)],
    },
  },
};

export const DefaultBusyPolish: Story = { ...DefaultBusy, decorators: [withLocale('pl')] };

/** The role has no Session in the run yet: no choice is shown, as today. */
export const OnlyNewSession: Story = {
  decorators: [withLocale('en')],
  args: {
    options: {
      preferred: { kind: 'fresh' },
      canStartFresh: true,
      canReuseCurrent: false,
      reuse: [],
    },
  },
};

/** A long run: the five newest, the rest on request, and how many the Engine left out. */
export const LongList: Story = {
  decorators: [withLocale('en')],
  args: {
    options: {
      ...several,
      omitted: 3,
      reuse: Array.from({ length: 20 }, (_, index) =>
        session(
          `s-${String(index + 1)}`,
          index % 3 === 2
            ? breakdown(8 - Math.floor(index / 3))
            : solution(15 - index + Math.floor((index + 1) / 3)),
          25 + index * index * 40,
          index % 4 === 1 ? 'astra' : 'opus',
          index % 4 === 1 ? context(40_000 + index * 9_000) : {},
        ),
      ),
    },
  },
};
