// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LanguageMenu } from './LanguageMenu';

afterEach(cleanup);

const languages = [
  { value: 'en', label: 'English' },
  { value: 'pl', label: 'Polski' },
] as const;

describe('LanguageMenu', () => {
  it('shows the chosen language on its button and offers every language', () => {
    const onValueChange = vi.fn<(value: 'en' | 'pl') => void>();
    render(
      <LanguageMenu
        labels={{ language: 'Język', changeLanguage: 'Zmień język' }}
        languages={languages}
        value="pl"
        onValueChange={onValueChange}
      />,
    );
    const button = screen.getByRole('button', { name: 'Polski' });
    expect(button.getAttribute('aria-description')).toBe('Zmień język');

    fireEvent.keyDown(button, { key: 'Enter' });
    const group = within(screen.getByRole('menu')).getByRole('group', { name: 'Język' });
    expect(
      within(group)
        .getAllByRole('menuitemradio')
        .map((item) => [item.textContent, item.getAttribute('aria-checked')]),
    ).toEqual([
      ['English', 'false'],
      ['Polski', 'true'],
    ]);

    fireEvent.click(within(group).getByRole('menuitemradio', { name: 'English' }));
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith('en');
  });
});
