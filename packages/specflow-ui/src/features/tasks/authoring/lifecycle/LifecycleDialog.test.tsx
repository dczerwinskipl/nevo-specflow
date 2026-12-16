// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SecuredWork } from '@nevo/specflow-contracts/workflow';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { LifecycleDialog } from './LifecycleDialog';

const state = vi.hoisted(() => ({
  items: [] as unknown[],
  // A drop that never settles: it is still running.
  drop: vi.fn((_attemptId: string) => new Promise<void>(() => undefined)),
}));

vi.mock('../../execution/secured-work/securedWork', () => ({
  useSecuredWork: () => ({
    list: { data: { items: state.items } },
    drop: { mutateAsync: state.drop },
  }),
}));

const stashed = {
  attemptId: 'a-2',
  attempt: 2,
  disposition: 'set-aside',
  stepTitle: 'Implementation',
  count: 5,
} as unknown as SecuredWork;

const renderCancel = () => {
  const onClose = vi.fn();
  const onConfirm = vi.fn();
  render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <LifecycleDialog
        specId="sso"
        taskId="t-04"
        decision="cancel"
        missingContext={[]}
        pending={false}
        error={undefined}
        onConfirm={onConfirm}
        onClose={onClose}
      />
    </LocalizationProvider>,
  );

  return { onClose, onConfirm };
};

afterEach(() => {
  cleanup();
  state.items = [];
  state.drop.mockClear();
});

describe('LifecycleDialog, cancel with stashed changes', () => {
  it('neither cancels the Task nor closes while the drop is being confirmed', () => {
    state.items = [stashed];
    const { onClose } = renderCancel();
    fireEvent.click(screen.getByText('Drop stashed changes…'));

    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel task' }).disabled).toBe(
      true,
    );
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Keep task' }).disabled).toBe(
      true,
    );
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('cannot close while the drop runs', () => {
    state.items = [stashed];
    const { onClose, onConfirm } = renderCancel();
    fireEvent.click(screen.getByText('Drop stashed changes…'));
    fireEvent.click(screen.getByRole('button', { name: 'Drop stashed changes' }));
    expect(state.drop).toHaveBeenCalledWith('a-2');

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel task' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
