// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { taskResourceFixture } from '../../../../test-support/tasks/resource';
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

describe('TaskAuthoringView layout', () => {
  afterEach(cleanup);

  it('keeps only identity in the full-width header and places summary and task.md in Main', async () => {
    const resource = taskResourceFixture();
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

    const { container } = renderWithAuthoring(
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
          projection={undefined}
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
    );

    expect(await screen.findByText('Task scope')).not.toBeNull();

    const root = container.querySelector<HTMLElement>('[data-task-columns]');
    expect(root?.getAttribute('data-task-columns')).toBe('2');

    const headerSpan = container.querySelector<HTMLElement>('.col-span-2');
    expect(headerSpan?.querySelector('[data-page-title]')).not.toBeNull();
    expect(headerSpan?.querySelector('[data-page-kind]')).not.toBeNull();
    expect(headerSpan?.querySelector('[data-task-summary]')).toBeNull();
    expect(headerSpan?.querySelector('[data-task-scope]')).toBeNull();

    const mainLead = container.querySelector<HTMLElement>('.col-start-1');
    expect(mainLead?.querySelector('[data-task-summary]')).not.toBeNull();
    expect(mainLead?.querySelector('[data-task-scope]')).not.toBeNull();

    const secondary = container.querySelector<HTMLElement>('[data-task-column="secondary"]');
    expect(secondary?.className).toContain('row-start-2');
    expect(secondary?.className).toContain('row-span-4');
  });
});
