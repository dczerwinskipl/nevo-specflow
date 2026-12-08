// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HASH_SECTION_WAIT_MS,
  focusHashSectionWhenRendered,
  useHashSectionFocus,
} from './useHashSectionFocus';

type Resolved = (event: { hashChanged: boolean; pathChanged: boolean }) => void;
const router = vi.hoisted(() => ({
  listeners: [] as ((event: { hashChanged: boolean; pathChanged: boolean }) => void)[],
  state: { location: { hash: '' } },
}));
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({
    state: router.state,
    subscribe: (_event: string, listener: Resolved) => {
      router.listeners.push(listener);

      return () => {
        router.listeners = router.listeners.filter((other) => other !== listener);
      };
    },
  }),
}));

/** The router resolved a navigation to another page, with `hash` (or none). */
function navigate(hash: string) {
  const hashChanged = hash !== router.state.location.hash;
  router.state.location.hash = hash;
  for (const listener of router.listeners) {
    listener({ hashChanged, pathChanged: true });
  }
}

/** Two animation frames: the hook's own, and one more. */
const frames = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );

afterEach(() => {
  document.body.innerHTML = '';
  router.listeners = [];
  router.state.location.hash = '';
  vi.useRealTimers();
});

function heading(id: string) {
  const element = document.createElement('h2');
  element.id = id;
  const scrolled = vi.fn();
  element.scrollIntoView = scrolled;

  return { element, scrolled };
}

describe('focusHashSectionWhenRendered', () => {
  it('focuses a section that is there, scrolled into view, out of the tab order', () => {
    const { element: section, scrolled } = heading('task-workflow-heading');
    document.body.append(section);

    focusHashSectionWhenRendered('task-workflow-heading');

    expect(document.activeElement).toBe(section);
    expect(scrolled).toHaveBeenCalledOnce();
    expect(section.getAttribute('tabindex')).toBe('-1');
  });

  it('waits for a section that renders after the navigation (its data loading)', async () => {
    focusHashSectionWhenRendered('task-workflow-heading');
    const { element: section } = heading('task-workflow-heading');
    document.body.append(section);

    await vi.waitFor(() => expect(document.activeElement).toBe(section));
  });

  it('stops waiting after a while, and when cancelled', async () => {
    vi.useFakeTimers();
    focusHashSectionWhenRendered('late');
    vi.advanceTimersByTime(HASH_SECTION_WAIT_MS);
    const { element: late } = heading('late');
    document.body.append(late);
    const cancel = focusHashSectionWhenRendered('cancelled');
    cancel();
    const { element: cancelled } = heading('cancelled');
    document.body.append(cancelled);
    await Promise.resolve();

    expect(document.activeElement).not.toBe(late);
    expect(document.activeElement).not.toBe(cancelled);
  });
});

describe('useHashSectionFocus', () => {
  it('focuses the section a navigation names once it renders', async () => {
    renderHook(() => useHashSectionFocus());

    navigate('task-workflow-heading');
    await frames();
    const { element: section } = heading('task-workflow-heading');
    document.body.append(section);

    await vi.waitFor(() => expect(document.activeElement).toBe(section));
  });

  it('drops a wait once the owner navigated on, with no hash', async () => {
    renderHook(() => useHashSectionFocus());

    navigate('task-workflow-heading');
    await frames();
    navigate('');
    // Another Task's page renders its Now block under the same id.
    const { element: section } = heading('task-workflow-heading');
    document.body.append(section);
    await frames();

    expect(document.activeElement).not.toBe(section);
  });

  it('drops the pending frame when the page leaves', async () => {
    const { unmount } = renderHook(() => useHashSectionFocus());
    const { element: section } = heading('task-workflow-heading');
    document.body.append(section);

    navigate('task-workflow-heading');
    unmount();
    await frames();

    expect(document.activeElement).not.toBe(section);
  });
});
