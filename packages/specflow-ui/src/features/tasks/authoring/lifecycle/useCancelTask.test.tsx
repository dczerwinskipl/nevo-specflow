// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SecuredWork } from '@nevo/specflow-contracts/workflow';
import {
  SPEC,
  TASK,
  fakeTaskAuthoringApi,
  renderWithAuthoring,
  taskProjection,
} from '../authoring.test-support';
import { RefusalAlert } from '../RefusalAlert';
import { StashDropFailed } from '../../execution/secured-work/stashDropFailed';
import { useTaskLifecycle } from './useTaskLifecycle';

const state = vi.hoisted(() => ({
  items: [] as unknown[] | undefined,
  isError: false,
  unreadable: undefined as true | undefined,
  calls: [] as string[],
  drop: vi.fn((_attemptId: string): Promise<unknown> => Promise.resolve({})),
}));

vi.mock('../../execution/secured-work/securedWork', () => ({
  useSecuredWork: () => ({
    list: {
      data: state.items && { items: state.items, unreadable: state.unreadable },
      isError: state.isError,
    },
  }),
  useDropSecuredWork: () => ({
    mutateAsync: (attemptId: string) => {
      state.calls.push(`drop ${attemptId}`);

      return state.drop(attemptId);
    },
  }),
}));

const stashed = (attemptId: string, attempt: number) =>
  ({
    attemptId,
    attempt,
    disposition: 'set-aside',
    stepTitle: 'Implementation',
    count: 5,
  }) as unknown as SecuredWork;

function Harness() {
  const { actions, dialogs, directError } = useTaskLifecycle({
    specId: SPEC,
    taskId: TASK,
    revision: 'rev-1',
    lifecycle: taskProjection().task,
    missingContext: [],
    onEditDetails: vi.fn(),
    onRemoved: vi.fn(),
  });
  const cancel = actions.find((action) => action.id === 'cancel');

  return (
    <>
      <button type="button" onClick={cancel?.onPress}>
        {cancel?.label}
      </button>
      {directError instanceof StashDropFailed ? (
        <p data-testid="drop-failed">{String(directError.cause)}</p>
      ) : directError ? (
        <RefusalAlert error={directError} />
      ) : null}
      {dialogs}
    </>
  );
}

function renderCancel(setStatus: () => Promise<unknown>) {
  const recorded = vi.fn((..._args: unknown[]) => {
    state.calls.push('cancel');

    return setStatus();
  });
  renderWithAuthoring(<Harness />, fakeTaskAuthoringApi({ setStatus: recorded as never }));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel task' }));

  return { setStatus: recorded, dialog: screen.getByRole('dialog') };
}

const cancelled = () => Promise.resolve({ taskId: TASK, status: 'cancelled' as const });
const checkbox = (dialog: HTMLElement) =>
  within(dialog).getByRole('checkbox', { name: 'Permanently delete stashed changes' });

afterEach(() => {
  cleanup();
  state.items = [];
  state.isError = false;
  state.unreadable = undefined;
  state.calls = [];
  state.drop.mockReset();
  state.drop.mockImplementation(() => Promise.resolve({}));
});

describe('cancel a task with its stashed changes', () => {
  it('titles the cancel as a question and keeps the stash when the box stays unchecked', async () => {
    state.items = [stashed('a-2', 2)];
    const { setStatus, dialog } = renderCancel(cancelled);

    expect(within(dialog).getByRole('heading', { name: 'Cancel t-04?' })).toBeTruthy();
    expect(dialog.textContent).toContain('Implementation · Attempt 2 · 5 files');
    expect(dialog.textContent).toContain(
      'Stashed changes will be preserved and block specification closure.',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel task' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(setStatus).toHaveBeenCalledWith(SPEC, TASK, { status: 'cancelled' });
    expect(state.calls).toEqual(['cancel']);
  });

  it.each([
    [false, 'Checking for stashed changes…'],
    [true, 'Stashed changes could not be read. If there are any, they are kept.'],
  ])('says that the stash is still read or could not be read (failed: %s)', (isError, line) => {
    state.items = undefined;
    state.isError = isError;
    const { dialog } = renderCancel(cancelled);

    expect(within(dialog).getByRole('status').textContent).toBe(line);
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
  });

  it('says that the Engine could not read all of it, beside the stash that it could', () => {
    state.unreadable = true;
    const none = renderCancel(cancelled);
    expect(within(none.dialog).getByRole('status').textContent).toBe(
      'Stashed changes could not be read. If there are any, they are kept.',
    );
    cleanup();

    state.items = [stashed('a-2', 2)];
    const { dialog } = renderCancel(cancelled);
    expect(checkbox(dialog)).toBeTruthy();
    expect(within(dialog).getByRole('status').textContent).toBe(
      'Some stashed or discarded work could not be read. It is kept.',
    );
  });

  it('cancels first, then drops the checked stash; the dialog stays until the drop is done', async () => {
    state.items = [stashed('a-2', 2)];
    let finishDrop: (value: unknown) => void = () => undefined;
    state.drop.mockImplementation(() => new Promise((resolve) => (finishDrop = resolve)));
    const { dialog } = renderCancel(cancelled);
    fireEvent.click(checkbox(dialog));

    expect(dialog.textContent).toContain('Deleted for good when you cancel the task.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel task' }));

    await waitFor(() => expect(state.calls).toEqual(['cancel', 'drop a-2']));
    expect(
      within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Keep task' }).disabled,
    ).toBe(true);
    expect(
      within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Cancel task' }).disabled,
    ).toBe(true);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeNull();
    finishDrop({});

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByTestId('drop-failed')).toBeNull();
  });

  it('drops nothing when the cancel is refused', async () => {
    state.items = [stashed('a-2', 2)];
    const { dialog } = renderCancel(() => Promise.reject(new Error('refused')));
    fireEvent.click(checkbox(dialog));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel task' }));

    await waitFor(() => expect(within(dialog).getByRole('alert')).toBeTruthy());
    expect(state.calls).toEqual(['cancel']);
    expect(screen.getByRole('dialog')).toBe(dialog);
  });

  it('keeps the task cancelled and reports a refused drop', async () => {
    state.items = [stashed('a-2', 2), stashed('a-3', 3)];
    state.drop.mockImplementation(() => Promise.reject(new Error('locked')));
    const { dialog } = renderCancel(cancelled);
    fireEvent.click(checkbox(dialog));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel task' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The first refusal stops the sequence; nothing is retried.
    expect(state.calls).toEqual(['cancel', 'drop a-2']);
    expect(screen.getByTestId('drop-failed').textContent).toBe('Error: locked');
  });

  it('drops the attempts captured when the box was checked, not a refreshed list', async () => {
    state.items = [stashed('a-2', 2)];
    const { dialog } = renderCancel(cancelled);
    fireEvent.click(checkbox(dialog));
    state.items = [stashed('a-5', 5)];
    // Any re-render reads the refreshed list.
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Out of scope' } });

    expect(dialog.textContent).toContain('Attempt 2');
    expect(dialog.textContent).not.toContain('Attempt 5');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel task' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(state.calls).toEqual(['cancel', 'drop a-2']);
  });
});
