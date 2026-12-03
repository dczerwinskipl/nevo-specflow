import { useMemo } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { QueryClientProvider } from '@tanstack/react-query';
import { expect, within } from 'storybook/test';
import type { TaskOverview } from '@nevo/specflow-contracts/specs/workspace';
import { StoryLocalization } from '../../../../i18n/StoryLocalization';
import { mapWorkspaceResponse } from '../../../specs/read-model/mapWorkspaceResponse';
import type { SpecificationWorkspaceData } from '../../../specs/read-model';
import { createFakeWorkspaceRuntime } from '../../../specs/workspace/WorkspaceContext';
import { controlCenterWorkspace } from '../../overview/controlCenter.stories-support';
import { TasksSummarySection } from './TasksSummarySection';
import {
  previewRow,
  tasksPreviewFixtures,
  type TasksPreviewFixture,
} from './tasksPreview.stories-support';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { createSpecFlowAppServices } from '../../../../services';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { expectGroupHeaderBand } from '../../../../shared/operational-list/groupHeader.stories-support';

const empty: TaskOverview = { rows: [], compact: [] };

/**
 * The Tasks page read an open count-only group (Cancelled starts open) makes: its Tasks, as the
 * Tasks page lists them.
 */
function storyServices() {
  return createSpecFlowAppServices({
    taskApi: {
      getTask: () => Promise.reject(new Error('No Task read in this story')),
      getTaskList: (specId, query) =>
        Promise.resolve({
          specId,
          groups: [
            {
              id: query.group ?? 'cancelled',
              name: 'Cancelled',
              summary: 'compact' as const,
              collapsed: false,
              tasks: [previewRow('T-30', 'Legacy SAML bridge', 'Backend', 'blocked')],
            },
          ],
          progress: { completed: 0, total: 0, cancelled: 1, ended: 0, onHold: 0 },
          attention: [],
        }),
    },
  });
}

function TasksSummaryStory({
  fixture,
  data,
}: {
  readonly fixture: TasksPreviewFixture | 'empty';
  readonly data?: SpecificationWorkspaceData;
}) {
  const { query, services } = useMemo(
    () => ({ query: createSpecFlowQueryClient(), services: storyServices() }),
    [],
  );
  if (!data) {
    return null;
  }

  return (
    <QueryClientProvider client={query}>
      <TestServicesRouterContext services={services}>
        <StoryLocalization locale="en">
          {/* About the Overview's work column at 1440 (two columns), narrower in the mobile story. */}
          <div className="w-full max-w-[62rem] p-4">
            <TasksSummarySection
              specId="sso"
              data={{
                ...data,
                taskOverview: fixture === 'empty' ? empty : tasksPreviewFixtures[fixture],
              }}
              actions={createFakeWorkspaceRuntime()}
            />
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
    fixture: { control: 'inline-radio', options: ['three', 'seven', 'twentyFive', 'empty'] },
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

    await expectGroupHeaderBand(headers[0]!);
  },
};
export const GroupHeadersMobile: Story = { ...GroupHeaders, globals: mobile };
/** 7 Tasks after the breakdown: two rows per group, then "N more in <group>". */
export const SevenTasks: Story = { args: { fixture: 'seven' } };
/** 25 Tasks: 8 rows at most; the held Task that holds up others first, with its overlay. */
export const TwentyFiveTasks: Story = {
  tags: ['contract'],
  args: { fixture: 'twentyFive' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('link', { name: 'Show 3 more tasks: Waiting' });
    // The row groups' previews are bounded (2 each); the open Cancelled group lists its own Tasks.
    await expect(
      canvasElement.querySelectorAll(
        '[data-summary-group]:not([data-summary-compact]) [data-row-task]',
      ),
    ).toHaveLength(8);
    const held = canvasElement.querySelector<HTMLElement>('[data-row-task="T-07"]')!;
    // The overlay and the hold reason, one line each.
    await expect(held.querySelector('[data-task-overlay]')).toHaveTextContent(
      'Requires attention · holds up Sign-in button and provider redirect, Return users to where they were',
    );
    await expect(held.querySelector('[data-collection-supporting]')).toHaveTextContent(
      'Waiting for the identity provider sandbox account from IT.',
    );
    // Done and Cancelled are groups like the others, never bare links: only Done starts collapsed
    // (owner, 2026-12-02).
    await expect(canvas.getByRole('button', { name: 'Expand Done section' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await expect(
      canvas.getByRole('button', { name: 'Collapse Cancelled section' }),
    ).toHaveAttribute('aria-expanded', 'true');

    await expect(canvas.queryByRole('link', { name: 'Done 10' })).toBeNull();
  },
};
export const TwentyFiveTasksMobile: Story = { args: { fixture: 'twentyFive' }, globals: mobile };
/** No Tasks yet: the section keeps its place (New task needs the Specification's workflow). */
export const NoTasks: Story = { args: { fixture: 'empty' } };
