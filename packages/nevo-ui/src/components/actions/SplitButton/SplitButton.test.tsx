// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MenuItem } from '../../overlays/Menu';
import { SplitButton } from './SplitButton';

afterEach(cleanup);

describe('SplitButton', () => {
  it('renders a plain Button when no menu alternatives are provided', () => {
    const onClick = vi.fn();
    render(
      <SplitButton menuTriggerLabel="More options" onClick={onClick}>
        Run with agent
      </SplitButton>,
    );

    expect(screen.getByRole('button', { name: 'Run with agent' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'More options' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Run with agent' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('renders primary action and menu trigger as one unit and opens alternatives menu', async () => {
    const onPrimary = vi.fn();
    const onAlt = vi.fn();

    render(
      <SplitButton
        menuTriggerLabel="More options"
        onClick={onPrimary}
        menu={<MenuItem onSelect={onAlt}>Execute manually</MenuItem>}
      >
        Run with agent
      </SplitButton>,
    );

    const primary = screen.getByRole('button', { name: 'Run with agent' });
    const trigger = screen.getByRole('button', { name: 'More options' });

    fireEvent.click(primary);
    expect(onPrimary).toHaveBeenCalledTimes(1);

    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(trigger);

    const item = await screen.findByRole('menuitem', { name: 'Execute manually' });
    fireEvent.click(item);
    expect(onAlt).toHaveBeenCalledTimes(1);
  });

  it('allows disabling the primary action independently from the menu trigger', () => {
    render(
      <SplitButton
        disabled
        menuDisabled={false}
        menuTriggerLabel="More options"
        menu={<MenuItem>Execute manually</MenuItem>}
      >
        Run with agent
      </SplitButton>,
    );

    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Run with agent' }).disabled).toBe(
      true,
    );
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'More options' }).disabled).toBe(
      false,
    );
  });

  it('supports keyboard open/escape and returns focus to the trigger', async () => {
    render(
      <SplitButton menuTriggerLabel="More options" menu={<MenuItem>Execute manually</MenuItem>}>
        Run with agent
      </SplitButton>,
    );

    const trigger = screen.getByRole('button', { name: 'More options' });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    const item = await screen.findByRole('menuitem', { name: 'Execute manually' });
    fireEvent.keyDown(item, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('keeps primary action and trigger inside one atomic SplitButton container for long labels', () => {
    render(
      <SplitButton
        menuTriggerLabel="More options"
        menu={<MenuItem>Start in a new session</MenuItem>}
      >
        Continue with agent in a very long workflow step label
      </SplitButton>,
    );

    const container = document.querySelector('[data-split-button]');
    expect(container).not.toBeNull();
    expect(container?.className).toContain('inline-flex');
    expect(container?.className).toContain('shrink-0');
    expect(container?.querySelectorAll('button')).toHaveLength(2);
  });
});
