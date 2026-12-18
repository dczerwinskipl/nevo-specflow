import type { Meta, StoryObj } from '@storybook/react-vite';
import { RepositoryPageMock } from './RepositoryPageMock.stories-support';

/*
 * PRESENTATION MOCK ONLY (owner review of #428: the Repository page on wide screens, and B4
 * (#428b): branch comparison in the Changes viewer). Not production code: the page frame, the
 * history panel, Branch status and the Changes viewer are the production components on in-memory
 * data; the sections' arrangement (variants Today, A, B), B4's entry points and the range identity
 * are mock code. Interactive: the history control, Update branch's dialogs and the two compare
 * actions work. Every story is tagged `capture` (no tests, no Chromatic snapshots).
 */
const meta = {
  title: 'SpecFlow/Screens/Repository layout and compare (mock)',
  component: RepositoryPageMock,
  tags: ['capture'],
  parameters: { layout: 'fullscreen', chromatic: { disableSnapshot: true }, a11y: { test: 'off' } },
  args: { layout: 'a', scenario: 'behind', locale: 'pl', history: 'closed', compare: true },
  argTypes: {
    layout: { control: 'inline-radio', options: ['today', 'a', 'b'] },
    scenario: {
      control: 'select',
      options: [
        'behind',
        'up-to-date',
        'dirty-blocked',
        'conflicts',
        'long-names',
        'start-point',
        'read-only',
      ],
    },
    locale: { control: 'inline-radio', options: ['pl', 'en'] },
    theme: { control: 'inline-radio', options: [undefined, 'dark', 'light'] },
    history: { control: 'inline-radio', options: ['closed', 'open'] },
    openRange: {
      control: 'inline-radio',
      options: [undefined, 'branch', 'incoming', 'start-point'],
    },
  },
} satisfies Meta<typeof RepositoryPageMock>;
export default meta;
type Story = StoryObj<typeof meta>;

/* #428: the page as it is, then the two proposals. */
export const Today: Story = { args: { layout: 'today', compare: false } };
export const TodayHistoryOpen: Story = {
  args: { layout: 'today', compare: false, history: 'open' },
};
export const VariantA: Story = { args: { layout: 'a' } };
export const VariantAHistoryOpen: Story = { args: { layout: 'a', history: 'open' } };
export const VariantB: Story = { args: { layout: 'b' } };
export const VariantBHistoryOpen: Story = { args: { layout: 'b', history: 'open' } };

/* Edge states. */
export const TodayDirtyNoPullRequest: Story = {
  args: { layout: 'today', compare: false, scenario: 'dirty-blocked', noPullRequest: true },
};
export const VariantADirtyNoPullRequest: Story = {
  args: { layout: 'a', scenario: 'dirty-blocked', noPullRequest: true },
};
export const VariantALongNames: Story = { args: { layout: 'a', scenario: 'long-names' } };
export const VariantAConflicts: Story = { args: { layout: 'a', scenario: 'conflicts' } };
export const VariantBDirtyNoPullRequest: Story = {
  args: { layout: 'b', scenario: 'dirty-blocked', noPullRequest: true },
};
export const VariantBLongNames: Story = { args: { layout: 'b', scenario: 'long-names' } };
export const VariantBConflicts: Story = { args: { layout: 'b', scenario: 'conflicts' } };

/* B4: the two entry points and the range viewer. */
export const CompareUpToDate: Story = { args: { scenario: 'up-to-date' } };
export const BranchChangesViewer: Story = { args: { openRange: 'branch' } };
export const IncomingChangesViewer: Story = { args: { openRange: 'incoming' } };
export const StartPointFilesViewer: Story = {
  args: { scenario: 'start-point', openRange: 'start-point' },
};
