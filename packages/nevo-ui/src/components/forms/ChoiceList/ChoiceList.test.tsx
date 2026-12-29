// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChoiceList } from './ChoiceList';

describe('ChoiceList', () => {
  it('renders a Radio list in single mode and makes the full row clickable', () => {
    const onValueChange = vi.fn();
    render(
      <ChoiceList
        aria-label="Migration strategy"
        value="auto"
        onValueChange={onValueChange}
        options={[
          {
            value: 'auto',
            label: 'Migracja automatyczna',
            description: 'Agent przygotuje migrację.',
          },
          {
            value: 'manual',
            label: 'Migracja ręczna',
            description: 'Samodzielnie wykonasz migrację.',
          },
          { value: 'none', label: 'Bez migracji' },
        ]}
      />,
    );

    expect(screen.getByRole('radiogroup', { name: 'Migration strategy' })).toBeTruthy();
    expect(
      screen.getByRole('radio', { name: /Migracja automatyczna/ }).getAttribute('aria-checked'),
    ).toBe('true');

    // Clicking the description inside the row selects the option.
    fireEvent.click(screen.getByText('Samodzielnie wykonasz migrację.'));
    expect(onValueChange).toHaveBeenCalledWith('manual');
  });

  it('renders a Checkbox list in multiple mode and respects ariaDisabled options', () => {
    const onValueChange = vi.fn();
    render(
      <ChoiceList
        mode="multiple"
        aria-label="Areas"
        value={['a']}
        onValueChange={onValueChange}
        options={[
          { value: 'a', label: 'Alpha' },
          { value: 'b', label: 'Beta' },
          { value: 'c', label: 'Gamma', ariaDisabled: true },
        ]}
      />,
    );

    expect(screen.getByRole('group', { name: 'Areas' })).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Beta' }));
    expect(onValueChange).toHaveBeenCalledWith(['a', 'b']);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Gamma' }));
    expect(onValueChange).toHaveBeenCalledTimes(1);
  });
});
