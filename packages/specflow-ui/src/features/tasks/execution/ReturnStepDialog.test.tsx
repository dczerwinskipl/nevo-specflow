// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { ReturnStepDialog, type ReturnStepDialogProps } from './ReturnStepDialog';

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      unobserve = () => undefined;
      disconnect = () => undefined;
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderDialog(locale: 'en' | 'pl', props: Partial<ReturnStepDialogProps> = {}) {
  const onSubmit = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <LocalizationProvider instance={createSpecFlowI18n(locale)}>
      <ReturnStepDialog
        open
        onOpenChange={onOpenChange}
        currentTitle="Waiting for tasks"
        targets={[
          {
            step: 'requirements',
            title: 'Gather requirements',
            label: 'Back to requirements',
            feedback: 'required',
          },
          {
            step: 'breakdown',
            title: 'Break the solution down',
            label: 'Add or change Tasks',
            feedback: 'required',
          },
        ]}
        pending={false}
        error={undefined}
        onSubmit={onSubmit}
        {...props}
      />
    </LocalizationProvider>,
  );

  return { onSubmit, onOpenChange };
}

describe('ReturnStepDialog', () => {
  it('shows both the action label and destination step in PL without translating authored names, and uses a consistent compact submit label', () => {
    const { onSubmit } = renderDialog('pl');

    expect(screen.getByText('Back to requirements')).toBeTruthy();
    expect(screen.getByText('Krok: Gather requirements')).toBeTruthy();
    expect(screen.getByText('Add or change Tasks')).toBeTruthy();
    expect(screen.getByText('Krok: Break the solution down')).toBeTruthy();
    expect(
      screen.getByText('Zostaje zapisany jako informacja zwrotna dla wybranego kroku.'),
    ).toBeTruthy();

    const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Wróć do kroku' });
    expect(submit.disabled).toBe(true);

    fireEvent.click(screen.getByRole('radio', { name: /Back to requirements/ }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Need scope update' } });
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);

    expect(onSubmit).toHaveBeenCalledWith({
      step: 'requirements',
      reason: 'Need scope update',
    });
  });

  it('omits redundant step description when label matches title in EN', () => {
    renderDialog('en', {
      targets: [
        {
          step: 'design',
          title: 'Design',
          label: 'Design',
          feedback: 'optional',
        },
      ],
    });

    expect(screen.queryByText('Step: Design')).toBeNull();
    expect(screen.getByText('Saved as feedback for the selected step.')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Return to step' }).disabled).toBe(
      false,
    );
  });
});
