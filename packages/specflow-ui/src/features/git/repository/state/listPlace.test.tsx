// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RepositoryStateProvider, useListPlace, useListPlaces } from './listPlace';

/** What a phone scrolls: the whole screen. */
const scroller = document.createElement('div');
vi.mock('@nevo/ui', () => ({
  useAppContentScrollOwner: () => ({ element: scroller, coveredTop: () => 0 }),
}));

afterEach(cleanup);

function List() {
  const { query, leave } = useListPlace('files');

  return <button onClick={() => leave('week')}>{query ?? 'whole'}</button>;
}

function Forget() {
  const places = useListPlaces();

  return <button onClick={() => places.remove('files')}>forget</button>;
}

it('opens a list again where it was left, until its place is forgotten', () => {
  const show = (isOpen: boolean) => (
    <RepositoryStateProvider>
      {isOpen ? <List /> : null}
      <Forget />
    </RepositoryStateProvider>
  );
  const { rerender } = render(show(true));
  scroller.scrollTop = 900;
  fireEvent.click(screen.getByRole('button', { name: 'whole' }));

  // A file is over the list, whose screen starts at the top when it comes back.
  rerender(show(false));
  scroller.scrollTop = 0;
  rerender(show(true));
  expect(screen.getByRole('button', { name: 'week' })).toBeDefined();
  expect(scroller.scrollTop).toBe(900);

  rerender(show(false));
  scroller.scrollTop = 0;
  fireEvent.click(screen.getByRole('button', { name: 'forget' }));
  rerender(show(true));
  expect(screen.getByRole('button', { name: 'whole' })).toBeDefined();
  expect(scroller.scrollTop).toBe(0);
});
