// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentTaskChange } from '@nevo/specflow-contracts/sessions';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import type { WorkflowExecutionApi } from '../../execution/api';
import { refusal } from '../../execution/ProjectWorkflowExecution.stories-support';
import { TaskChangeConsent } from './TaskChangeConsent';

const api = vi.hoisted(() => ({ taskChange: vi.fn(), answerTaskChange: vi.fn() }));
vi.mock('../../../../app/useAppServices', () => ({
  useAppServices: () => ({ workflowExecutionApi: api }),
}));
vi.mock('../../../git', () => ({
  DiffPane: ({ patch }: { patch: string }) => <pre data-testid="diff">{patch}</pre>,
}));

const change: AgentTaskChange = {
  proposalId: 'p-1',
  taskId: 't-04',
  reason: 'The design says 410.',
  proposedAt: '2026-12-15T11:40:00.000Z',
  state: 'open',
};
const subject = { specId: 'sso', taskId: 't-04' };
const refreshSession = vi.fn(() => Promise.resolve());
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

function show(canAnswer = true) {
  render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <TaskChangeConsent
          specId="sso"
          attemptId="a-1"
          change={change}
          canAnswer={canAnswer}
          refreshSession={refreshSession}
        />
      </LocalizationProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.taskChange
    .mockReset()
    .mockResolvedValue({ change, before: 'Return 404.\n', after: 'Return 410.\n' });
  api.answerTaskChange.mockReset();
  refreshSession.mockClear();
});
afterEach(cleanup);

it('shows the reason and the difference, and sends one answer', async () => {
  type Answered = Awaited<ReturnType<WorkflowExecutionApi['answerTaskChange']>>;
  let answered: (result: Answered) => void = () => undefined;
  api.answerTaskChange.mockReturnValue(new Promise((resolve) => (answered = resolve)));
  show();

  expect(screen.getByText('The design says 410.')).toBeTruthy();
  // The difference first: nobody allows what they have not seen.
  expect(screen.getByText('Allow').closest('button')!.className).toContain('invisible');
  expect(button('Deny').disabled).toBe(false);
  expect((await screen.findByTestId('diff')).textContent).toContain('+Return 410.');

  const primary = button('Allow').className;
  fireEvent.click(button('Allow'));
  await waitFor(() => expect(button('Allow').disabled).toBe(true));
  // Never a disabled primary.
  expect(button('Allow').className).not.toBe(primary);
  expect(button('Deny').disabled).toBe(true);
  fireEvent.click(button('Deny'));
  expect(refreshSession).not.toHaveBeenCalled();

  answered({ change: { ...change, state: 'allowed' }, delivery: 'continued' });
  await waitFor(() => expect(refreshSession).toHaveBeenCalledOnce());
  // The Session may still show it for a moment: nothing to press then either.
  expect(button('Allow').disabled).toBe(true);
  expect(api.answerTaskChange.mock.calls).toEqual([
    [subject, { attemptId: 'a-1', proposalId: 'p-1', answer: 'allow' }],
  ]);
});

it('says that the answer was not saved, reads the Session again and lets the owner repeat it', async () => {
  api.answerTaskChange.mockRejectedValue(refusal('WORKFLOW_STATE_CONFLICT'));
  show();

  fireEvent.click(button('Deny'));

  expect((await screen.findByRole('alert')).textContent).toBe(
    'Your answer was not saved. Try again.',
  );
  expect(refreshSession).toHaveBeenCalledOnce();
  await waitFor(() => expect(button('Deny').disabled).toBe(false));
});

it('reads the difference again, and can be denied without it', async () => {
  api.taskChange.mockRejectedValueOnce(refusal('INTERNAL'));
  show();

  expect((await screen.findByRole('alert')).textContent).toBe('The change could not be loaded.');
  expect(screen.queryByText('Allow')).toBeNull();
  expect(button('Deny').disabled).toBe(false);

  fireEvent.click(button('Retry'));
  expect(await screen.findByTestId('diff')).toBeTruthy();
  expect(button('Allow').disabled).toBe(false);
});

it('says who can answer to someone who cannot', async () => {
  show(false);

  expect(await screen.findByTestId('diff')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
  expect(screen.getByText('Answering needs permission to manage this specification.')).toBeTruthy();
});
