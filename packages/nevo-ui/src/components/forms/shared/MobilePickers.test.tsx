// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Combobox, ComboboxGroup, ComboboxItem } from '../Combobox';
import { MultiSelect } from '../MultiSelect';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../Select';

afterEach(cleanup);

describe('mobile pickers form submission, groups, and presentation switching', () => {
  it('submits selected values in native FormData on mobile for Select, Combobox, and MultiSelect', () => {
    render(
      <form data-testid="picker-form">
        <Select presentation="mobile" name="env" defaultValue="beta">
          <SelectTrigger aria-label="Environment">
            <SelectValue placeholder="Choose" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="alpha">Alpha</SelectItem>
            <SelectItem value="beta">Beta</SelectItem>
          </SelectContent>
        </Select>
        <Combobox presentation="mobile" name="branch" defaultValue="main" aria-label="Branch">
          <ComboboxItem value="main">main</ComboboxItem>
          <ComboboxItem value="dev">dev</ComboboxItem>
        </Combobox>
        <MultiSelect
          presentation="mobile"
          name="langs"
          value={['pl', 'en']}
          onValueChange={() => {}}
        >
          <ComboboxItem value="pl">Polish</ComboboxItem>
          <ComboboxItem value="en">English</ComboboxItem>
        </MultiSelect>
      </form>,
    );

    const form = screen.getByTestId<HTMLFormElement>('picker-form');
    const data = new FormData(form);
    expect(data.get('env')).toBe('beta');
    expect(data.get('branch')).toBe('main');
    expect(data.getAll('langs')).toEqual(['pl', 'en']);
  });

  it('preserves uncontrolled Select and Combobox selection across mobile/desktop presentation switches', () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      },
    );
    function Harness() {
      const [presentation, setPresentation] = useState<'mobile' | 'desktop'>('mobile');

      return (
        <div>
          <button
            type="button"
            onClick={() => setPresentation((p) => (p === 'mobile' ? 'desktop' : 'mobile'))}
          >
            Toggle
          </button>
          <Select presentation={presentation} defaultValue="alpha">
            <SelectTrigger aria-label="Environment">
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="alpha">Alpha</SelectItem>
              <SelectItem value="beta">Beta</SelectItem>
            </SelectContent>
          </Select>
          <Combobox presentation={presentation} defaultValue="main" aria-label="Branch">
            <ComboboxItem value="main">main</ComboboxItem>
            <ComboboxItem value="dev">dev</ComboboxItem>
          </Combobox>
        </div>
      );
    }

    render(<Harness />);

    // Select Beta on mobile
    fireEvent.click(screen.getByRole('combobox', { name: 'Environment' }));
    fireEvent.click(screen.getByRole('option', { name: 'Beta' }));
    expect(screen.getByRole('combobox', { name: 'Environment' }).textContent).toContain('Beta');

    // Select dev on mobile Combobox
    fireEvent.click(screen.getByRole('combobox', { name: 'Branch' }));
    fireEvent.click(screen.getByRole('option', { name: 'dev' }));
    expect(screen.getByRole('combobox', { name: 'Branch' }).textContent).toContain('dev');

    // Switch to desktop and back to mobile: both selections persist
    fireEvent.click(screen.getByRole('button', { name: 'Toggle' }));
    expect(screen.getByRole('combobox', { name: 'Environment' }).textContent).toContain('Beta');
    expect(screen.getByRole<HTMLInputElement>('combobox', { name: 'Branch' }).value).toBe('dev');

    fireEvent.click(screen.getByRole('button', { name: 'Toggle' }));
    expect(screen.getByRole('combobox', { name: 'Environment' }).textContent).toContain('Beta');
    expect(screen.getByRole('combobox', { name: 'Branch' }).textContent).toContain('dev');
    vi.unstubAllGlobals();
  });

  it('preserves uncontrolled Select and Combobox selection when switching from desktop to mobile', () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      },
    );
    function Harness() {
      const [presentation, setPresentation] = useState<'mobile' | 'desktop'>('desktop');

      return (
        <div>
          <button type="button" onClick={() => setPresentation('mobile')}>
            ToMobile
          </button>
          <Select presentation={presentation} defaultValue="alpha">
            <SelectTrigger aria-label="Environment">
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="alpha">Alpha</SelectItem>
              <SelectItem value="beta">Beta</SelectItem>
            </SelectContent>
          </Select>
          <Combobox presentation={presentation} defaultValue="main" aria-label="Branch">
            <ComboboxItem value="main">main</ComboboxItem>
            <ComboboxItem value="dev">dev</ComboboxItem>
          </Combobox>
        </div>
      );
    }

    render(<Harness />);

    fireEvent.click(screen.getByRole('combobox', { name: 'Environment' }));
    fireEvent.click(screen.getByRole('option', { name: 'Beta' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show options' }));
    fireEvent.click(screen.getByRole('option', { name: 'dev' }));

    fireEvent.click(screen.getByRole('button', { name: 'ToMobile' }));
    expect(screen.getByRole('combobox', { name: 'Environment' }).textContent).toContain('Beta');
    expect(screen.getByRole('combobox', { name: 'Branch' }).textContent).toContain('dev');
    vi.unstubAllGlobals();
  });

  it('enforces native required validation and aria-required separately for Select, Combobox, and MultiSelect', () => {
    // 1. Select (mobile)
    const selectView = render(
      <form data-testid="select-form">
        <Select presentation="mobile" name="env" required>
          <SelectTrigger aria-label="Environment">
            <SelectValue placeholder="Choose" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="alpha">Alpha</SelectItem>
          </SelectContent>
        </Select>
      </form>,
    );
    expect(
      screen.getByRole('combobox', { name: 'Environment' }).getAttribute('aria-required'),
    ).toBe('true');
    expect(screen.getByTestId<HTMLFormElement>('select-form').checkValidity()).toBe(false);
    selectView.rerender(
      <form data-testid="select-form">
        <Select presentation="mobile" name="env" required value="alpha" onValueChange={() => {}}>
          <SelectTrigger aria-label="Environment">
            <SelectValue placeholder="Choose" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="alpha">Alpha</SelectItem>
          </SelectContent>
        </Select>
      </form>,
    );
    expect(screen.getByTestId<HTMLFormElement>('select-form').checkValidity()).toBe(true);
    cleanup();

    // 2. Combobox (mobile)
    const comboboxView = render(
      <form data-testid="combobox-form">
        <Combobox presentation="mobile" name="branch" required aria-label="Branch">
          <ComboboxItem value="main">main</ComboboxItem>
        </Combobox>
      </form>,
    );
    expect(screen.getByRole('combobox', { name: 'Branch' }).getAttribute('aria-required')).toBe(
      'true',
    );
    expect(screen.getByTestId<HTMLFormElement>('combobox-form').checkValidity()).toBe(false);
    comboboxView.rerender(
      <form data-testid="combobox-form">
        <Combobox
          presentation="mobile"
          name="branch"
          required
          value="main"
          onValueChange={() => {}}
          aria-label="Branch"
        >
          <ComboboxItem value="main">main</ComboboxItem>
        </Combobox>
      </form>,
    );
    expect(screen.getByTestId<HTMLFormElement>('combobox-form').checkValidity()).toBe(true);
    cleanup();

    // 3. MultiSelect (mobile & desktop)
    const multiMobileView = render(
      <form data-testid="multi-mobile-form">
        <MultiSelect
          presentation="mobile"
          name="langs"
          required
          aria-label="Languages"
          value={[]}
          onValueChange={() => {}}
        >
          <ComboboxItem value="pl">Polish</ComboboxItem>
        </MultiSelect>
      </form>,
    );
    expect(screen.getByRole('combobox', { name: 'Languages' }).getAttribute('aria-required')).toBe(
      'true',
    );
    expect(screen.getByTestId<HTMLFormElement>('multi-mobile-form').checkValidity()).toBe(false);
    multiMobileView.rerender(
      <form data-testid="multi-mobile-form">
        <MultiSelect
          presentation="mobile"
          name="langs"
          required
          aria-label="Languages"
          value={['pl']}
          onValueChange={() => {}}
        >
          <ComboboxItem value="pl">Polish</ComboboxItem>
        </MultiSelect>
      </form>,
    );
    expect(screen.getByTestId<HTMLFormElement>('multi-mobile-form').checkValidity()).toBe(true);
    cleanup();

    const multiDesktopView = render(
      <form data-testid="multi-desktop-form">
        <MultiSelect
          presentation="desktop"
          name="langs"
          required
          aria-label="Languages"
          value={[]}
          onValueChange={() => {}}
        >
          <ComboboxItem value="pl">Polish</ComboboxItem>
        </MultiSelect>
      </form>,
    );
    expect(screen.getByTestId<HTMLFormElement>('multi-desktop-form').checkValidity()).toBe(false);
    multiDesktopView.rerender(
      <form data-testid="multi-desktop-form">
        <MultiSelect
          presentation="desktop"
          name="langs"
          required
          aria-label="Languages"
          value={['pl']}
          onValueChange={() => {}}
        >
          <ComboboxItem value="pl">Polish</ComboboxItem>
        </MultiSelect>
      </form>,
    );
    expect(screen.getByTestId<HTMLFormElement>('multi-desktop-form').checkValidity()).toBe(true);
  });

  it('preserves ComboboxGroup headings on desktop', () => {
    render(
      <Combobox presentation="desktop" aria-label="Branch">
        <ComboboxGroup label="Protected">
          <ComboboxItem value="main">main</ComboboxItem>
        </ComboboxGroup>
        <ComboboxGroup label="Work in progress">
          <ComboboxItem value="feat">feat</ComboboxItem>
        </ComboboxGroup>
      </Combobox>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Show options' }));
    expect(screen.getByText('Protected')).toBeTruthy();
    expect(screen.getByText('Work in progress')).toBeTruthy();
  });
});
