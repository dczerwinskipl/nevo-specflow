// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChoiceTile, ChoiceTileGroup } from './ChoiceTile';

afterEach(cleanup);

function renderGroup(onSelect = vi.fn<(value: string) => void>(), checkedValue = 'new') {
  render(
    <>
      <h2 id="place">Where to work</h2>
      <ChoiceTileGroup aria-labelledby="place" columns="@2xl:grid-cols-3">
        <ChoiceTile
          name="place"
          value="new"
          checked={checkedValue === 'new'}
          onSelect={() => onSelect('new')}
          icon={<svg data-testid="icon-new" />}
          title="New workspace"
          description="A new branch in its own worktree."
          meta={<span>Recommended</span>}
        />
        <ChoiceTile
          name="place"
          value="existing"
          checked={false}
          blocked
          onSelect={() => onSelect('existing')}
          icon={<svg />}
          title="Existing workspace"
          description="No other workspace is available."
        />
        <ChoiceTile
          name="place"
          value="main"
          checked={false}
          disabled
          onSelect={() => onSelect('main')}
          icon={<svg />}
          title="Current directory"
          note="Unavailable for now."
        />
      </ChoiceTileGroup>
    </>,
  );

  return onSelect;
}

describe('ChoiceTile', () => {
  it('is one radio group named by its heading, each radio named by its title', () => {
    renderGroup();
    const group = screen.getByRole('radiogroup', { name: 'Where to work' });
    expect(group.querySelectorAll('input[type="radio"]')).toHaveLength(3);
    expect(screen.getByRole('radio', { name: 'New workspace' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Existing workspace' })).toBeTruthy();
  });

  it('describes the radio by the explanation, not by the facts', () => {
    renderGroup();
    const described = screen
      .getByRole('radio', { name: 'New workspace' })
      .getAttribute('aria-describedby');
    expect(document.getElementById(described ?? '')?.textContent).toBe(
      'A new branch in its own worktree.',
    );
    expect(
      screen.getByRole('radio', { name: 'Current directory' }).hasAttribute('aria-describedby'),
    ).toBe(false);
  });

  it('reports the choice of an available tile', () => {
    const onSelect = renderGroup(undefined, 'none');
    fireEvent.click(screen.getByRole('radio', { name: 'New workspace' }));
    expect(onSelect).toHaveBeenCalledWith('new');
  });

  it('does not select a blocked tile', () => {
    const onSelect = renderGroup();
    fireEvent.click(screen.getByRole('radio', { name: 'Existing workspace' }));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('marks a blocked tile aria-disabled but keeps it reachable, a disabled one is skipped', () => {
    renderGroup();
    const blocked = screen.getByRole('radio', { name: 'Existing workspace' });
    expect(blocked.getAttribute('aria-disabled')).toBe('true');
    expect((blocked as HTMLInputElement).disabled).toBe(false);
    expect(
      screen.getByRole<HTMLInputElement>('radio', { name: 'Current directory' }).disabled,
    ).toBe(true);
  });

  it('never selects a natively disabled tile', () => {
    const onSelect = renderGroup();
    fireEvent.click(screen.getByRole('radio', { name: 'Current directory' }));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('has no trailing placeholder and retains the native selected state', () => {
    renderGroup();
    const slots = document.querySelectorAll('label > span[aria-hidden="true"]');
    expect(slots).toHaveLength(0);
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'New workspace' }).checked).toBe(
      true,
    );
  });

  it('shows a row of a longer list as the same choice, without a visible radio', () => {
    const onSelect = vi.fn<() => void>();
    render(
      <ChoiceTileGroup aria-label="Sessions">
        <ChoiceTile
          size="row"
          name="session"
          value="a"
          checked={false}
          onSelect={onSelect}
          icon={<svg />}
          title="Review · attempt 2"
          description="Claude · high"
        />
        <ChoiceTile
          size="row"
          name="session"
          value="b"
          checked={false}
          disabled
          onSelect={onSelect}
          icon={<svg />}
          title="Review · attempt 1"
        />
      </ChoiceTileGroup>,
    );
    const first = screen.getByRole('radio', { name: 'Review · attempt 2' });
    expect(first.className).toBe('sr-only');
    expect(document.getElementById(first.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Claude · high',
    );
    fireEvent.click(screen.getByText('Claude · high'));
    fireEvent.click(screen.getByText('Review · attempt 1'));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});
