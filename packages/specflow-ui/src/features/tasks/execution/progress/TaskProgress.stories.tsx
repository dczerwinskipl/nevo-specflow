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

/** The Now's Task bar in a workspace pane of the given width (`@container/app-content`). */
function PaneBars() {
  return (
    <div className="grid gap-8">
      {(['36rem', '47.5rem', '64rem'] as const).map((width) => (
        <div
          key={width}
          className="@container/app-content shrink-0 border border-dashed border-border-default p-4"
          style={{ width }}
          data-pane={width}
        >
          <TaskProgress
            progress={{ completed: 4, total: 11, cancelled: 0, ended: 0, onHold: 0 }}
            inProgress={2}
            ready={3}
          />
        </div>
      ))}
    </div>
  );
}

/**
 * The workspace pane decides the bar's width, not the viewport (owner, 2026-12-02): on a wide
 * screen a pane narrower than 48rem (the navigation and a detail panel open) is laid out like a
 * tablet, the labels and the bar across its full width; a wider pane caps both at 22rem. The
 * labels and the bar share one width.
 */
export const PaneWidth: Story = {
  tags: ['contract', '!autodocs'],
  render: () => <PaneBars />,
  play: async ({ canvasElement }) => {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const measure = (width: string) => {
      const pane = canvasElement.querySelector<HTMLElement>(`[data-pane="${width}"]`)!;
      const block = pane.querySelector<HTMLElement>('[data-now-tasks-progress]')!;
      const labels = block.firstElementChild!.getBoundingClientRect();
      const bar = block.querySelector<HTMLElement>('[role="img"]')!.getBoundingClientRect();
      const content = pane.clientWidth - 2 * parseFloat(getComputedStyle(pane).paddingLeft);

      return { block: block.getBoundingClientRect().width, labels, bar, content };
    };

    for (const width of ['36rem', '47.5rem', '64rem']) {
      const { block, labels, bar, content } = measure(width);
      await expect(Math.abs(labels.left - bar.left)).toBeLessThan(1);
      await expect(Math.abs(labels.width - bar.width)).toBeLessThan(1);
      await expect(Math.abs(block - (width === '64rem' ? 22 * rem : content))).toBeLessThan(1);
    }
  },
};
