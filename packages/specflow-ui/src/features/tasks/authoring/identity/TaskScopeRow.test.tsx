// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpClientError } from '@nevo/http-client';
import type { Action } from '@nevo/specflow-contracts/documents';
import type { TaskDocumentTree } from '@nevo/specflow-contracts/tasks';
import type { DocumentRelation } from '@nevo/specflow-contracts/workflow';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { TaskScopeRow } from './TaskScopeRow';

const documentTree = vi.hoisted(() => vi.fn());
const specificationActions = vi.hoisted(() => vi.fn());
const operateDocument = vi.hoisted(() => vi.fn());
vi.mock('../../../../app/useAppServices', () => ({
  useAppServices: () => ({
    taskAuthoringApi: {
      documentTree,
      specificationActions,
      operateDocument,
      // The Task's own run reads none of its documents here.
      taskActions: () => Promise.resolve({ position: { kind: 'none' }, documentRelations: [] }),
    },
  }),
}));
// The document's rendered markdown is the documents feature's; here it names what it shows.
vi.mock('../../../documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../documents')>()),
  DocumentContent: ({ specId, documentId }: { specId: string; documentId: string }) => (
    <p>{`content of ${specId} ${documentId}`}</p>
  ),
}));

afterEach(() => {
  cleanup();
  documentTree.mockReset();
  specificationActions.mockReset();
  operateDocument.mockReset();
});

function tree(
  overrides: { contentState?: 'baseline'; save?: boolean; acceptInitial?: Action } = {},
): TaskDocumentTree {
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
        ...(overrides.acceptInitial ? { actions: { acceptInitial: overrides.acceptInitial } } : {}),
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

const baseline = (acceptInitial: Action = { available: true }) =>
  tree({ contentState: 'baseline', acceptInitial });

/** The breakdown's drafts gate needs this Task's task.md (the Specification's projection). */
const neededByBreakdown: DocumentRelation = {
  scope: { kind: 'task', specId: 'sso', taskId: 't-1' },
  documentId: 'task',
  relation: 'needed-to-finish',
  blocksNow: true,
  step: { id: 'breakdown', title: 'Break the solution down', active: true },
  gate: {
    id: 'draft-scopes',
    label: 'Each draft has a scope',
    labelDeclared: true,
    documentType: 'task',
    requiredSections: [],
  },
};

function renderRow(answer: TaskDocumentTree, relations: DocumentRelation[] = []) {
  documentTree.mockResolvedValue(answer);
  specificationActions.mockResolvedValue({
    position: { kind: 'none' },
    documentRelations: relations,
  });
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
    // A prepared scope offers no Use as scope.
    expect(screen.queryByRole('button', { name: 'Use as scope' })).toBeNull();
  });

  it('opens the document editor from the pencil', async () => {
    const { onEdit } = renderRow(tree());

    fireEvent.click(await screen.findByRole('button', { name: 'Edit task scope' }));
    expect(onEdit).toHaveBeenCalledWith('task');
  });

  it('says initial content only, shows that content on demand and offers Use as scope without a gate', async () => {
    renderRow(baseline());

    expect(await screen.findByText('Initial content only')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Use as scope' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Edit task scope' })).not.toBeNull();
    // The person reads what they would accept without opening the editor.
    fireEvent.click(screen.getByRole('button', { name: 'Show task scope' }));
    expect(screen.getByText('content of sso/tasks/t-1 task')).not.toBeNull();
  });

  it('names the step whose gate needs it, in the attention tone while it blocks', async () => {
    renderRow(baseline(), [neededByBreakdown]);

    const state = await screen.findByText(
      'Initial content only · needed for Break the solution down',
    );
    expect(state.className).toContain('text-status-attention');
  });

  it('accepts the initial content as it is, saying Saving… until the refreshed tree has it', async () => {
    renderRow(baseline());
    let answer: (value: unknown) => void = () => undefined;
    operateDocument.mockReturnValue(new Promise((resolve) => (answer = resolve)));

    fireEvent.click(await screen.findByRole('button', { name: 'Use as scope' }));

    await waitFor(() =>
      expect(operateDocument).toHaveBeenCalledWith(
        'sso',
        't-1',
        expect.objectContaining({
          action: 'accept-initial',
          kind: 'document',
          documentId: 'task',
          expectedRevision: 'f1',
        }),
      ),
    );
    const saving = await screen.findByRole('button', { name: 'Saving…' });
    expect(saving).toHaveProperty('disabled', true);

    // Accepted: the next read has no baseline; the row is like any prepared scope, no trace.
    documentTree.mockResolvedValue(tree());
    answer({});
    expect(await screen.findByText('task.md')).not.toBeNull();
    expect(screen.queryByRole('button', { name: /Use as scope|Saving/ })).toBeNull();
    expect(screen.queryByText('Initial content only')).toBeNull();
  });

  it('says a refusal after the press in place and offers Use as scope again', async () => {
    renderRow(baseline());
    operateDocument.mockRejectedValue(
      new HttpClientError('busy', { kind: 'http', status: 409, data: { error: 'SPEC_BUSY' } }),
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Use as scope' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Another change to this specification is in progress. Try again in a moment.',
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Use as scope' })).toHaveProperty(
        'disabled',
        false,
      ),
    );
  });

  it('keeps Use as scope while another change is running (busy is transient)', async () => {
    renderRow(baseline({ available: false, reason: 'busy', retryAfterMs: 500 }));

    expect(await screen.findByRole('button', { name: 'Use as scope' })).not.toBeNull();
  });

  it("says before the press why it is not available: an agent's uncommitted work", async () => {
    renderRow(baseline({ available: false, reason: 'attempt-commit' }));

    expect(
      await screen.findByText(
        "Use as scope is not available now: an agent's work here is not committed yet. Retry the commit of the agent's work, then try again.",
      ),
    ).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Use as scope' })).toBeNull();
  });

  it('offers nothing where the source cannot tell (no accept action) or nothing can be saved', async () => {
    renderRow(tree({ contentState: 'baseline' }));
    expect(await screen.findByText('Initial content only')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Use as scope' })).toBeNull();
    cleanup();

    renderRow(
      tree({
        contentState: 'baseline',
        save: false,
        acceptInitial: { available: false, reason: 'archived' },
      }),
    );
    expect(
      await screen.findByText(
        'The task documents cannot be changed: the specification is archived.',
      ),
    ).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Use as scope' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit task scope' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show task scope' })).not.toBeNull();
  });
});
