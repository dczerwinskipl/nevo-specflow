// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TaskDocumentTree } from '@nevo/specflow-contracts/tasks';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { TaskScopeRow } from './TaskScopeRow';

const documentTree = vi.hoisted(() => vi.fn());
vi.mock('../../../../app/useAppServices', () => ({
  useAppServices: () => ({ taskAuthoringApi: { documentTree } }),
}));
// The document's rendered markdown is the documents feature's; here it names what it shows.
vi.mock('../../../documents', () => ({
  taskDocumentScope: (specId: string, taskId: string) => `${specId}/tasks/${taskId}`,
  DocumentContent: ({ specId, documentId }: { specId: string; documentId: string }) => (
    <p>{`content of ${specId} ${documentId}`}</p>
  ),
}));

afterEach(() => {
  cleanup();
  documentTree.mockReset();
});

function tree(overrides: { contentState?: 'baseline'; save?: boolean } = {}): TaskDocumentTree {
  return {
    taskId: 't-1',
    registryRevision: 'r1',
    capabilities: { save: overrides.save ?? true, organize: true },
    documents: [
      {
        id: 'task',
        path: 'task.md',
        type: 'task',
        classification: 'registered',
        required: true,
        ...(overrides.contentState ? { contentState: overrides.contentState } : {}),
        file: {
          kind: 'text',
          mediaType: 'text/markdown',
          size: 10,
          revision: 'f1',
          editable: true,
        },
      },
    ],
  };
}

function renderRow(answer: TaskDocumentTree) {
  documentTree.mockResolvedValue(answer);
  const onEdit = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <TaskScopeRow specId="sso" taskId="t-1" taskTitle="Return users" onEdit={onEdit} />
      </LocalizationProvider>
    </QueryClientProvider>,
  );

  return { onEdit };
}

describe('the Task scope row', () => {
  it('expands task.md in place under its file name, the chevron saying whether it is open', async () => {
    renderRow(tree());

    const chevron = await screen.findByRole('button', { name: 'Show task scope' });
    expect(chevron.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('content of sso/tasks/t-1 task')).toBeNull();

    // The link-style label toggles too.
    fireEvent.click(screen.getByRole('button', { name: 'Task scope' }));
    expect(screen.getByText('content of sso/tasks/t-1 task')).not.toBeNull();
    expect(screen.getByText('task.md')).not.toBeNull();
    expect(
      screen.getByRole('button', { name: 'Hide task scope' }).getAttribute('aria-expanded'),
    ).toBe('true');
  });

  it('opens the document editor from the pencil', async () => {
    const { onEdit } = renderRow(tree());

    fireEvent.click(await screen.findByRole('button', { name: 'Edit task scope' }));
    expect(onEdit).toHaveBeenCalledWith('task');
  });

  it('says a task.md with its initial content only, without a disclosure', async () => {
    renderRow(tree({ contentState: 'baseline' }));

    expect(await screen.findByText('Initial content only')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Show task scope' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit task scope' })).not.toBeNull();
  });

  it('explains in place why task.md cannot be edited, and offers no pencil', async () => {
    renderRow(tree({ save: false }));

    expect(
      await screen.findByText(
        'The task documents cannot be changed: the specification is archived.',
      ),
    ).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit task scope' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show task scope' })).not.toBeNull();
  });
});
