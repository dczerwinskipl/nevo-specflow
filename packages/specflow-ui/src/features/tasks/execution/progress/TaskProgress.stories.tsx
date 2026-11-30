import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import { withLocale } from '../../../../i18n/StoryLocalization';
import { TaskProgress } from './TaskProgress';

/** 0, 1, 11 and 30 Tasks: the states a Specification's Task bar meets, in the Now and a list row. */
const cases = [
  { name: 'none', progress: { completed: 0, total: 0 } },
  { name: 'one', progress: { completed: 0, total: 1 }, inProgress: 1 },
  {
    name: 'eleven',
    progress: { completed: 1, total: 11, cancelled: 1, ended: 0, onHold: 0 },
    inProgress: 1,
    ready: 2,
  },
  { name: 'thirty', progress: { completed: 12, total: 30 }, inProgress: 3, ready: 5 },
] as const;

function TaskBars() {
  return (
    <div className="grid gap-8">
      {cases.map((item) => (
        <div key={item.name} className="grid gap-4" data-case={item.name}>
          <TaskProgress
            progress={item.progress}
            {...('ready' in item ? { ready: item.ready } : {})}
            {...('inProgress' in item ? { inProgress: item.inProgress } : {})}
          />
          <div className="max-w-[22rem] text-body-sm" data-variant="compact">
            <TaskProgress
              variant="compact"
              label="Payment limits"
              progress={item.progress}
              {...('ready' in item ? { ready: item.ready } : {})}
              {...('inProgress' in item ? { inProgress: item.inProgress } : {})}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

const meta = {
  title: 'SpecFlow/Workflow/Task progress',
  component: TaskBars,
  decorators: [
    withLocale('en'),
    (Story) => (
      <div className="max-w-content-standard p-4">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof TaskBars>;
export default meta;
type Story = StoryObj<typeof meta>;

/**
 * One segment per Task by state, done first (owner, 2026-11-30): done green, in progress blue,
 * ready the lighter neutral, waiting the track, cancelled muted; above 24 Tasks one stacked bar of
 * the same colours. No Tasks: no bar. The bar is one image named by its summary.
 */
export const States: Story = {
  tags: ['contract'],
  play: async ({ canvasElement }) => {
    const bar = (name: string) =>
      canvasElement.querySelector<HTMLElement>(
        `[data-case="${name}"] [data-now-tasks-progress] [role="img"]`,
      );
    await expect(bar('none')).toBeNull();
    await expect(bar('one')!.querySelectorAll('[data-progress-segment="info"]')).toHaveLength(1);
    const eleven = bar('eleven')!;
    await expect(
      [...eleven.querySelectorAll<HTMLElement>('[data-progress-segment]')].map(
        (segment) => segment.dataset.progressSegment,
      ),
    ).toEqual([
      'success',
      'info',
      'neutral',
      'neutral',
      ...Array.from({ length: 7 }, () => 'track'),
      'muted',
    ]);
    await expect(eleven).toHaveAccessibleName(
      '1 of 11 tasks done: 1 in progress, 2 ready to start, 7 waiting, 1 cancelled',
    );
    const thirty = bar('thirty')!;
    await expect(thirty).toHaveAttribute('data-progress-representation', 'distribution-stacked');
    await expect(thirty.querySelector('[data-progress-segment]')).toBeNull();
    await expect(
      within(
        canvasElement.querySelector<HTMLElement>('[data-case="eleven"] [data-variant]')!,
      ).getByRole('img', { name: /^Payment limits\. 1 of 11 tasks done/ }),
    ).toBeVisible();
  },
};
