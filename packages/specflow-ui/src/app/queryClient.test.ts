// @vitest-environment jsdom
import { QueryObserver, type QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSpecFlowQueryClient } from './queryClient';

const cleanups: (() => void)[] = [];

afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  Reflect.deleteProperty(document, 'visibilityState');
});

function tabBecomes(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
}

const windowEvent = (name: 'focus' | 'blur') => window.dispatchEvent(new Event(name));

/** Lets every pending read settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A query that opts in to reading again on the owner's return, and one that keeps the default. */
async function observed() {
  const client: QueryClient = createSpecFlowQueryClient();
  client.mount();
  const optedIn = vi.fn(() => Promise.resolve('projection'));
  const other = vi.fn(() => Promise.resolve('other'));
  const observers = [
    new QueryObserver(client, {
      queryKey: ['opted-in'],
      queryFn: optedIn,
      refetchOnWindowFocus: 'always',
    }),
    new QueryObserver(client, { queryKey: ['other'], queryFn: other, staleTime: 0 }),
  ];
  const unsubscribe = observers.map((observer) => observer.subscribe(() => undefined));
  cleanups.push(() => {
    unsubscribe.forEach((stop) => stop());
    client.unmount();
  });
  await settle();
  optedIn.mockClear();
  other.mockClear();

  return { optedIn, other };
}

describe('reading again when the owner comes back', () => {
  it('reads when a visible window that lost the focus takes it back', async () => {
    const { optedIn } = await observed();

    windowEvent('blur');
    windowEvent('focus');
    await settle();

    expect(optedIn).toHaveBeenCalledOnce();
  });

  it('reads when the tab becomes visible again', async () => {
    const { optedIn } = await observed();

    tabBecomes('hidden');
    tabBecomes('visible');
    await settle();

    expect(optedIn).toHaveBeenCalledOnce();
  });

  it('reads once when the tab’s visibility and the window’s focus come back together', async () => {
    const { optedIn } = await observed();
    windowEvent('blur');
    tabBecomes('hidden');

    tabBecomes('visible');
    windowEvent('focus');
    await settle();

    expect(optedIn).toHaveBeenCalledOnce();
  });

  it('reads nothing when the window loses the focus or the tab hides', async () => {
    const { optedIn, other } = await observed();

    windowEvent('blur');
    tabBecomes('hidden');
    windowEvent('focus');
    await settle();

    expect(optedIn).not.toHaveBeenCalled();
    expect(other).not.toHaveBeenCalled();
  });

  it('never reads a query that does not opt in, however stale', async () => {
    const { optedIn, other } = await observed();

    windowEvent('blur');
    windowEvent('focus');
    await settle();
    tabBecomes('hidden');
    tabBecomes('visible');
    await settle();

    expect(optedIn).toHaveBeenCalledTimes(2);
    expect(other).not.toHaveBeenCalled();
  });
});
