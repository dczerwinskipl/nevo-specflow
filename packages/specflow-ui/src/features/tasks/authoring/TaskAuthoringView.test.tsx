// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { pushedLocations } from '../../../../test-support/app/pushedLocations';
import { taskResourceFixture } from '../../../../test-support/tasks/resource';
import { agentAttemptProjection } from '../execution/agent/agentAttempt.stories-support';
import type { TaskAuthoringApi } from './api';
import { contextView as contextViewOf } from './context/contextModel';
import { TaskAuthoringView } from './TaskAuthoringView';
import { fakeTaskAuthoringApi, renderWithAuthoring, SPEC, TASK } from './authoring.test-support';

vi.mock('@nevo/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/ui')>()),
  useContainerMinWidth: (threshold: number) => ({
    matches: 1200 >= threshold,
    measured: true,
    setElement: vi.fn(),
  }),
}));

const commitHeld = vi.hoisted(() => vi.fn());
vi.mock('../../git/repository/CheckoutRepository', () => ({
  CheckoutRepository: (props: {
    readonly commitHeld?: string;
    readonly onOpenRepository?: () => void;
  }) => {
    commitHeld(props.commitHeld);

    return props.onOpenRepository ? (
      <button type="button" onClick={props.onOpenRepository}>
        Open repository
      </button>
    ) : null;
  },
}));

/** The page of a Task that can start, with the given projection. */
function renderTask(
  api: TaskAuthoringApi,
  projection?: WorkflowActionProjection,
  resource = taskResourceFixture(),
  options?: Parameters<typeof renderWithAuthoring>[2],
) {
  return renderWithAuthoring(
    <UiModulesProvider modules={builtInUiModuleRegistry}>
      <TaskAuthoringView
        specId={SPEC}
        task={{
          id: TASK,
          title: 'Return users to where they were',
          status: 'Ready',
          statusCode: 'pending',
          purpose: 'Restore project context after callback',
          acceptanceCriteria: [],
          resource,
          snapshot: {
            specification: { id: SPEC, title: 'Single sign-on' },
            revision: '1',
            group: null,
            taskType: { id: 'ui', label: 'UI' },
            summary: 'Restore the project, document and scroll position after sign-in.',
            sections: {
              document: { state: 'unavailable', reason: 'not_implemented' },
              dependencies: { state: 'unavailable', reason: 'not_implemented' },
              work: { state: 'unavailable', reason: 'not_implemented' },
              history: { state: 'unavailable', reason: 'not_implemented' },
            },
          },
        }}
        resource={resource}
        typeTitle="UI"
        projection={projection}
        projectionFailed={false}
        onRetryProjection={vi.fn()}
        workspace={undefined}
        contextView={contextViewOf(resource, undefined)}
        contextNames={{
          taskDocuments: new Map(),
          specificationDocuments: new Map(),
        }}
        lifecycleError={undefined}
        onOpenDocument={vi.fn()}
        onReload={vi.fn()}
      />
    </UiModulesProvider>,
    api,
    options,
  );
}

describe('TaskAuthoringView layout', () => {
  afterEach(cleanup);

  it('holds the commit while the outcome of an agent in the checkout is unknown', () => {
    const { agentAttempt: _, ...ready } = agentAttemptProjection('unrecorded');
    const held = (projection: WorkflowActionProjection) => {
      renderTask(fakeTaskAuthoringApi(), projection);
      cleanup();

      return commitHeld.mock.lastCall?.[0] as string | undefined;
    };

    expect(held(agentAttemptProjection('unknown'))).toContain('Commit waits for the agent');
    expect(
      held({ ...ready, checkoutHold: { kind: 'agent-outcome-unknown', redacted: true } }),
    ).toContain('Commit waits for the agent');
    expect(held(agentAttemptProjection('unrecorded'))).toBeUndefined();
  });

  it('links the Repository block to the Repository screen only while a merge is unfinished', async () => {
    const { history } = pushedLocations();
    const open = (merging: boolean) => {
      const state = vi.fn(() =>
        Promise.resolve({
          git: 'on' as const,
          branch: 'feature/sign-in',
          revision: 'r1',
          files: [],
          incomplete: false,
          attempts: [],
          ...(merging
            ? {
                operation: { kind: 'merge', startedBy: 'git' } as const,
                waits: { commit: 'git-operation-in-progress' as const },
              }
            : { waits: {} }),
        }),
      );
      renderTask(fakeTaskAuthoringApi(), undefined, taskResourceFixture(), {
        history,
        checkoutGitApi: { state, commit: vi.fn() },
      });

      return state;
    };

    const clean = open(false);
    await waitFor(() => expect(clean).toHaveBeenCalled());
    await act(() => clean.mock.results[0]!.value as Promise<unknown>);
    expect(screen.queryByRole('button', { name: 'Open repository' })).toBeNull();
    cleanup();

    open(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Open repository' }));
    await waitFor(() => expect(history.location.pathname).toBe(`/specs/${SPEC}/repository`));
  });

  it('keeps only identity in the full-width header and places summary and task.md in Main', async () => {
    const api = fakeTaskAuthoringApi({
      documentTree: vi.fn().mockResolvedValue({
        documents: [
          {
            id: 'task',
            path: 'task.md',
            required: true,
            contentState: 'authored',
            file: { revision: '1', updatedAt: '2026-01-01T00:00:00.000Z', size: 42 },
          },
        ],
        capabilities: { save: true },
      }),
    });

    const { container } = renderTask(api);

    expect(await screen.findByText('Task scope')).not.toBeNull();

    const root = container.querySelector<HTMLElement>('[data-task-columns]');
    expect(root?.getAttribute('data-task-columns')).toBe('2');

    const headerSpan = container.querySelector<HTMLElement>('.col-span-2');
    expect(headerSpan?.querySelector('[data-page-title]')).not.toBeNull();
    expect(headerSpan?.querySelector('[data-page-kind]')).not.toBeNull();
    expect(headerSpan?.querySelector('[data-task-summary]')).toBeNull();
    expect(headerSpan?.querySelector('[data-task-scope]')).toBeNull();

    const mainLead = container.querySelector<HTMLElement>('.col-start-1');
    expect(mainLead?.querySelector('[data-task-summary]')).toBeNull();
    expect(mainLead?.querySelector('[data-task-scope]')).not.toBeNull();

    const secondary = container.querySelector<HTMLElement>('[data-task-column="secondary"]');
    expect(secondary?.className).toContain('row-start-2');
    expect(secondary?.className).toContain('row-span-4');
  });
});
