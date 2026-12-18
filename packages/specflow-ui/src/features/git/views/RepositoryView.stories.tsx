import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import {
  RepositoryPageFixture,
  branchUpdateScenarios,
} from '../branch-update/BranchUpdate.stories-support';

/*
 * The Repository page (#428 B4) in the app's workspace: Repository & checkout across the page,
 * Branch status in Main and Working tree with Pull requests in a 320 px Secondary column from
 * 1 040 px of content width; one column below it and on a phone, in the same order.
 */
const meta = {
  title: 'SpecFlow/Git/Repository page',
  component: RepositoryPageFixture,
  parameters: { layout: 'fullscreen' },
  args: { scenario: 'behind', locale: 'en' },
  argTypes: {
    scenario: { control: 'select', options: Object.keys(branchUpdateScenarios) },
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
    historyOpen: { control: 'boolean' },
  },
  globals: { viewport: { value: 'desktop1440', isRotated: false } },
} satisfies Meta<typeof RepositoryPageFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

const columns = (canvasElement: HTMLElement) =>
  waitFor(() => {
    const panel = canvasElement.querySelector<HTMLElement>('[data-repository-columns]');
    if (!canvasElement.querySelector('[data-branch-comparisons]')) {
      throw new Error('Branch status not read yet');
    }

    return panel?.dataset.repositoryColumns;
  });

/**
 * Wide: two columns from 1 040 px of content width (RepositoryView.test.tsx checks the switch; the
 * test runner's own viewport may be narrower), the comparisons under the counts.
 */
export const Wide: Story = {
  tags: ['contract'],
  play: async ({ canvasElement }) => {
    await columns(canvasElement);
    const status = within(canvasElement.querySelector<HTMLElement>('[data-branch-status]')!);
    await expect(status.getByRole('button', { name: 'View branch changes' })).toBeVisible();
    await expect(status.getByRole('button', { name: 'View incoming changes' })).toBeVisible();
    await expect(status.getByRole('button', { name: 'Update branch' })).toBeVisible();
  },
};

export const WideWithHistory: Story = {
  tags: ['visual'],
  args: { historyOpen: true, locale: 'pl' },
};

/** A phone: one column, the order of the wide page. */
export const Narrow: Story = {
  tags: ['contract'],
  args: { locale: 'pl' },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ canvasElement }) => {
    await expect(await columns(canvasElement)).toBe('1');
  },
};
