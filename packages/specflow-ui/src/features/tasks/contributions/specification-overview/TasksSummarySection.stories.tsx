import { useMemo } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { QueryClientProvider } from '@tanstack/react-query';
import { expect, within } from 'storybook/test';
import { StoryLocalization } from '../../../../i18n/StoryLocalization';
import { mapWorkspaceResponse } from '../../../specs/read-model/mapWorkspaceResponse';
import type { SpecificationWorkspaceData } from '../../../specs/read-model';
import { createFakeWorkspaceRuntime } from '../../../specs/workspace/WorkspaceContext';
import { controlCenterWorkspace } from '../../overview/controlCenter.stories-support';
import { TasksSummarySection } from './TasksSummarySection';
import {
  taskListOf,
  tasksPreviewFixtures,
  type TasksPreviewFixture,
} from './tasksPreview.stories-support';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { createSpecFlowAppServices } from '../../../../services';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { expectGroupHeaderBand } from '../../../../shared/operational-list/groupHeader.stories-support';

type Fixture = TasksPreviewFixture | 'empty' | 'unreadable';

/** The Tasks page read the section lists in full (`GET /api/specs/:specId/tasks`). */
function storyServices(fixture: Fixture) {
  return createSpecFlowAppServices({
    taskApi: {
      getTask: () => Promise.reject(new Error('No Task read in this story')),
      getTaskList: () =>
        fixture === 'unreadable'
          ? Promise.reject(new Error('The Runtime did not answer'))
          : Promise.resolve(
              fixture === 'empty'
                ? { ...taskListOf({ rows: [], compact: [] }) }
                : taskListOf(tasksPreviewFixtures[fixture]),
            ),
    },
  });
}

function TasksSummaryStory({
  fixture,
  data,
}: {
  readonly fixture: Fixture;
  readonly data?: SpecificationWorkspaceData;
}) {
  const { query, services } = useMemo(() => {
    const client = createSpecFlowQueryClient();
    client.setDefaultOptions({ queries: { retry: false } });

    return { query: client, services: storyServices(fixture) };
  }, [fixture]);
  if (!data) {
    return null;
  }

  return (
    <QueryClientProvider client={query}>
      <TestServicesRouterContext services={services}>
        <StoryLocalization locale="en">
          {/* About the Overview's Main at 1440 (two columns), narrower in the mobile story. */}
          <div className="w-full max-w-[62rem] p-4">
            <TasksSummarySection specId="sso" data={data} actions={createFakeWorkspaceRuntime()} />
          </div>
        </StoryLocalization>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

const meta = {
  title: 'SpecFlow/Features/Overview Tasks',
  component: TasksSummaryStory,
  parameters: { layout: 'fullscreen' },
  args: { fixture: 'three' },
  argTypes: {
    fixture: {
      control: 'inline-radio',
      options: ['three', 'seven', 'twentyFive', 'empty', 'unreadable'],
    },
  },
  loaders: [async () => ({ data: mapWorkspaceResponse(await controlCenterWorkspace('waiting')) })],
  render: (args, { loaded }) => (
    <TasksSummaryStory {...args} data={loaded.data as SpecificationWorkspaceData} />
  ),
} satisfies Meta<typeof TasksSummaryStory>;
export default meta;
type Story = StoryObj<typeof meta>;

const mobile = { viewport: { value: 'mobile1', isRotated: false } };

/** 3 Tasks: in progress, one waiting for it, a person's hold (not attention). */
export const ThreeTasks: Story = {};
export const ThreeTasksMobile: Story = { globals: mobile };
/**
 * The groups use the one group header of every grouped list: the filled band and the disclosure of
 * the Specifications list and the Tasks page; groups start open (owner, 2026-11-27).
 */
export const GroupHeaders: Story = {
  tags: ['contract'],
  args: { fixture: 'seven' },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findAllByRole('heading', { level: 3 });
    const headers = [...canvasElement.querySelectorAll<HTMLElement>('[data-spec-section-header]')];
    await expect(headers.length).toBeGreaterThan(1);
    for (const header of headers) {
      await expect(header.querySelector('button')).toHaveAttribute('aria-expanded', 'true');
    }

    await expectGroupHeaderBand(headers[0]!, 'light');
  },
};
export const GroupHeadersMobile: Story = { ...GroupHeaders, globals: mobile };
/** 7 Tasks after the breakdown: every Task under its group. */
export const SevenTasks: Story = { args: { fixture: 'seven' } };
/** 25 Tasks: the full list (no preview limit); only Done starts collapsed. */
export const TwentyFiveTasks: Story = {
  tags: ['contract'],
  args: { fixture: 'twentyFive' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('button', { name: 'Expand Done section' });
    // Every open group lists all its Tasks: 4 + 3 + 1 + 5 + 1 + 1 (Cancelled); no "Show more".
    await expect(canvasElement.querySelectorAll('[data-row-task]')).toHaveLength(15);
    await expect(canvasElement.querySelector('[data-summary-more]')).toBeNull();
    const held = canvasElement.querySelector<HTMLElement>('[data-row-task="T-07"]')!;
    // The overlay and the hold reason, one line each.
    await expect(held.querySelector('[data-task-overlay]')).toHaveTextContent(
      'Requires attention · holds up Sign-in button and provider redirect, Return users to where they were',
    );
    await expect(held.querySelector('[data-collection-supporting]')).toHaveTextContent(
      'Waiting for the identity provider sandbox account from IT.',
    );
    // Only Done starts collapsed (owner, 2026-12-02).
    await expect(canvas.getByRole('button', { name: 'Expand Done section' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await expect(
      canvas.getByRole('button', { name: 'Collapse Cancelled section' }),
    ).toHaveAttribute('aria-expanded', 'true');
  },
};
export const TwentyFiveTasksMobile: Story = { args: { fixture: 'twentyFive' }, globals: mobile };
/** No Tasks yet: the section keeps its place with its inline empty state. */
export const NoTasks: Story = { args: { fixture: 'empty' } };
/** The list read failed: the section says so in place, with Retry. */
export const Unreadable: Story = { args: { fixture: 'unreadable' } };
