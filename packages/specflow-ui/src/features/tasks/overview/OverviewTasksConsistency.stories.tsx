import type { Meta, StoryObj } from '@storybook/react-vite';
import { Typography } from '@nevo/ui';
import { ControlCenterApp } from './ControlCenterApp.stories-support';
import { controlCenterTaskList } from './controlCenter.stories-support';
import { taskListViewOf } from '../list/taskListModel';
import { TasksPage } from '../list/TasksPage';

const meta = {
  title: 'SpecFlow/Prototypes/Overview vs Tasks Consistency',
  parameters: { layout: 'fullscreen' },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

/**
 * Side-by-side comparison of Specification Overview and Tasks with identical data (`waiting` scenario).
 * Both share `TaskGroupList` (unified spacing, no `divide-y` collision), `WorkspaceHeader` icons,
 * and `TaskProgress` (`ProgressDistribution`).
 */
export const OverviewVsTasksSideBySide: Story = {
  render: () => (
    <div className="grid min-h-screen grid-cols-1 gap-6 bg-canvas p-6 xl:grid-cols-2">
      <div className="grid min-w-0 content-start gap-2 overflow-hidden rounded-container border border-border-subtle">
        <Typography
          as="div"
          variant="label-sm"
          className="border-b border-divider px-4 py-2 text-content-secondary"
        >
          Specification Overview (proposed)
        </Typography>
        <div className="h-[820px] overflow-hidden">
          <ControlCenterApp scenario="waiting" page="overview" />
        </div>
      </div>
      <div className="grid min-w-0 content-start gap-2 overflow-hidden rounded-container border border-border-subtle">
        <Typography
          as="div"
          variant="label-sm"
          className="border-b border-divider px-4 py-2 text-content-secondary"
        >
          Tasks (proposed)
        </Typography>
        <div className="h-[820px] overflow-hidden">
          <ControlCenterApp scenario="waiting" page="tasks" />
        </div>
      </div>
    </div>
  ),
};

/**
 * Visual comparison of Task row identifiers inside grouped lists:
 * Left: without monospace key (`showTaskKey={false}`, cleaner scan).
 * Right: with monospace key (`showTaskKey={true}`, explicit technical id).
 */
export const TaskRowKeysComparison: Story = {
  render: () => {
    const view = taskListViewOf(controlCenterTaskList('waiting', {}));

    return (
      <div className="grid min-h-screen grid-cols-1 gap-8 bg-canvas p-6 lg:grid-cols-2">
        <div className="grid min-w-0 content-start gap-3">
          <Typography as="h2" variant="section-title">
            Without monospace key (showTaskKey=false)
          </Typography>
          <TasksPage
            state={{ status: 'ready', view }}
            blocking={false}
            fullTaskHref={(id) => `#${id}`}
            onOpenTask={() => undefined}
            onClearFilter={() => undefined}
            onNewTask={() => undefined}
            showTaskKey={false}
          />
        </div>
        <div className="grid min-w-0 content-start gap-3">
          <Typography as="h2" variant="section-title">
            With monospace key (showTaskKey=true)
          </Typography>
          <TasksPage
            state={{ status: 'ready', view }}
            blocking={false}
            fullTaskHref={(id) => `#${id}`}
            onOpenTask={() => undefined}
            onClearFilter={() => undefined}
            onNewTask={() => undefined}
            showTaskKey={true}
          />
        </div>
      </div>
    );
  },
};

/**
 * Filtered Tasks view: the `ProgressDistribution` bar still represents the entire Specification,
 * while the match count ("N of M shown") is displayed separately beside the filter chip.
 */
export const TasksFilteredProgress: Story = {
  render: () => <ControlCenterApp scenario="stuck" page="tasks-blocking" />,
};
