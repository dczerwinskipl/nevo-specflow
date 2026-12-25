// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceSectionHeader } from './WorkspaceSection';
import { SectionAddButton } from './SectionAddButton';

afterEach(cleanup);

describe('WorkspaceSectionHeader', () => {
  it('renders the title and count without controls', () => {
    const { container } = render(<WorkspaceSectionHeader title="Documents" count={4} />);

    expect(screen.getByRole('heading', { name: 'Documents' })).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });

  it('orders the controls: other actions, the All link, the add control, then ⋯', () => {
    const onAll = vi.fn();
    const onAdd = vi.fn();
    render(
      <WorkspaceSectionHeader
        title="Tasks"
        actions={<button type="button">Custom</button>}
        viewAll={{ label: 'All tasks', onPress: onAll }}
        add={{ label: 'New task', onPress: onAdd }}
        overflow={<button type="button">More</button>}
      />,
    );

    expect(
      screen
        .getAllByRole('button')
        .map((button) => button.textContent || button.getAttribute('aria-label')),
    ).toEqual(['Custom', 'All tasks', 'New task', 'More']);
    fireEvent.click(screen.getByRole('button', { name: 'All tasks' }));
    fireEvent.click(screen.getByRole('button', { name: 'New task' }));
    expect(onAll).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it('lets controls that do not fit beside each other wrap inside the header', () => {
    render(
      <WorkspaceSectionHeader
        title="Repository"
        actions={<span>Everything is committed</span>}
        viewAll={{ label: 'Open repository', onPress: () => undefined }}
      />,
    );

    const controls = screen.getByRole('button', { name: 'Open repository' }).parentElement!;
    expect([...controls.classList]).toEqual(expect.arrayContaining(['flex-wrap', 'max-w-full']));
  });

  it('shows the All link quietly and the add control as the named `+` icon', () => {
    render(
      <WorkspaceSectionHeader
        title="Sessions"
        viewAll={{ label: 'All sessions', onPress: () => undefined }}
        add={{ label: 'New session', onPress: () => undefined }}
      />,
    );

    // The quiet ghost link, at the compact size that carries the touch hit area.
    const all = screen.getByRole('button', { name: 'All sessions' });
    expect(all.className).toContain('bg-transparent');
    expect(all.className).toContain('after:size-[max(100%,var(--target-size))]');
    const add = screen.getByRole('button', { name: 'New session' });
    expect(add.textContent).toBe('');
    expect(within(add).queryByText('New session')).toBeNull();
  });
});

describe('SectionAddButton', () => {
  it('is an icon button named by its label', () => {
    const onPress = vi.fn();
    render(<SectionAddButton label="Add dependency" onPress={onPress} />);

    fireEvent.click(screen.getByRole('button', { name: 'Add dependency' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
