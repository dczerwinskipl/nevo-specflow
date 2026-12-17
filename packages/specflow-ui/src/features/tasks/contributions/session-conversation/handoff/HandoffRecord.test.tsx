// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../../i18n';
import { deriveHandoff } from './deriveHandoff';
import { HANDOFF_SHA, handoffStates } from './handoff.stories-support';
import { HandoffRecord } from './HandoffRecord';

afterEach(cleanup);

const i18n = createSpecFlowI18n('en');
const model = (id: string) =>
  deriveHandoff(i18n.t, handoffStates.find((entry) => entry.id === id)!.input!);

function renderRecord(id: string, onViewChanges?: (sha: string) => void) {
  const onOpenSession = vi.fn();
  const onOpenSpecification = vi.fn();
  render(
    <LocalizationProvider instance={i18n}>
      <HandoffRecord
        model={model(id)}
        label="Implementation, attempt 2"
        taskId="t-02"
        onOpenSpecification={onOpenSpecification}
        onOpenTask={vi.fn()}
        onOpenSession={onOpenSession}
        onViewChanges={onViewChanges}
      />
    </LocalizationProvider>,
  );

  return { onOpenSession, onOpenSpecification };
}

const rowCount = () => screen.getByRole('region').querySelectorAll('li').length;

describe('the hand-off record', () => {
  it('shows what happened, the commit and who took over; the commit row opens its changes', () => {
    const onViewChanges = vi.fn();
    const { onOpenSession } = renderRecord('1', onViewChanges);

    expect(rowCount()).toBe(3);
    expect(screen.getByTitle('Implementation · Done')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '37ca67b View changes' }));
    expect(onViewChanges).toHaveBeenCalledWith(HANDOFF_SHA);
    fireEvent.click(screen.getByRole('button', { name: 'Handed off to Review Claude · Opus 5.5' }));
    expect(onOpenSession).toHaveBeenCalledWith('s-review-1');
  });

  it('names the commit without an action while nothing opens its changes', () => {
    renderRecord('1');

    expect(screen.getByText('37ca67b')).toBeTruthy();
    expect(screen.queryByText('View changes')).toBeNull();
    expect(screen.queryByRole('button', { name: /View changes/ })).toBeNull();
  });

  it('omits the rows with nothing to say', () => {
    // 3: no next row (the next step has not started).
    renderRecord('3', vi.fn());
    expect(rowCount()).toBe(2);
    cleanup();

    // 17: the history could not be read: what happened only.
    renderRecord('17', vi.fn());
    expect(rowCount()).toBe(1);
    expect(screen.getByText('History could not be read')).toBeTruthy();
  });

  it('leads to the Specification when the workflow completed', () => {
    const { onOpenSpecification } = renderRecord('11');

    fireEvent.click(screen.getByRole('button', { name: 'Specification' }));
    expect(onOpenSpecification).toHaveBeenCalledOnce();
  });
});
