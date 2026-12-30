// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import type { PageStateName } from './pageStates.stories-support';
import { SPEC, shaOf } from './reads.stories-support';
import { RepositoryPageStory } from './RepositoryPage.stories-support';

/** The commit that is not pushed yet. */
const LATEST = 'feat(booking): wyłącz zajęte godziny na liście';

let width = 1440;
beforeEach(() => {
  stubLayoutApis();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
  document.elementsFromPoint = () => [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    font: '',
    measureText: (text: string) => ({ width: text.length * 8 }),
  } as unknown as RenderingContext);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () =>
      ({ x: 0, y: 0, top: 0, left: 0, right: width, bottom: 900, width, height: 900 }) as DOMRect,
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function open(state: PageStateName, search = '', on: 'desktop' | 'phone' = 'desktop') {
  width = on === 'phone' ? 375 : 1440;
  const address = `/specs/${SPEC}/repository${search ? `?${search}` : ''}`;
  const history = createMemoryHistory({ initialEntries: [address] });
  render(<RepositoryPageStory state={state} history={history} locale="en" />);

  return { history, search: () => new URLSearchParams(history.location.search) };
}

const section = async (name: string) =>
  within(
    await waitFor(() => {
      const found = document.querySelector<HTMLElement>(`[data-repository-section="${name}"]`);
      expect(found).toBeTruthy();

      return found!;
    }),
  );
const marked = () =>
  [...document.querySelectorAll('[aria-current="true"]')].map((row) => row.textContent);
const heading = (name: string | RegExp) => screen.findByRole('heading', { name });

describe('beside the changes', () => {
  it('opens with the first file and leaves the address alone', async () => {
    const page = open('uncommitted');

    // The section on the page, and what stands beside it.
    expect(await screen.findAllByRole('heading', { name: 'Uncommitted files' })).toHaveLength(2);
    expect(marked()[0]).toContain('SlotPicker.tsx');
    expect(page.search().get('show')).toBeNull();
  });

  it('puts what is chosen into the address', async () => {
    const page = open('unpushed');
    fireEvent.click(
      await (await section('branch')).findByRole('button', { name: /changed in these commits/ }),
    );
    await waitFor(() => expect(page.search().get('show')).toBe('branch'));
    expect(marked()).toEqual([expect.stringContaining('changed in these commits')]);
  });

  it('opens the same from a link', async () => {
    open('everything', `show=commit&item=${shaOf('head')}`);

    await waitFor(() => expect(marked()[0]).toContain(LATEST));
  });

  it.each([
    ['a commit', 'show=commit&item=abc', 'This commit is no longer in the list'],
    ['a file', 'show=uncommitted&item=src%2Fnot-there.ts', 'This file is no longer in the list'],
    ['a pull request', 'show=pull&item=7', 'This pull request is not here'],
  ])('says that %s is not there any more, and the page stays', async (_what, search, text) => {
    open('everything', search);

    expect(await screen.findByText(text)).toBeTruthy();
    await section('uncommitted');
  });

  it('opens as without an address for a value it does not know', async () => {
    open('uncommitted', 'show=everything&list=all');

    await waitFor(() => expect(marked()[0]).toContain('SlotPicker.tsx'));
  });

  it('does not wait for a comparison that takes long, and keeps what it opened with', async () => {
    open('comparing');

    await heading('New changes in main');
    expect(
      (await section('incoming')).getByRole('button', { name: 'Update branch' }),
    ).toHaveProperty('disabled', false);
    expect((await section('branch')).getByRole('status')).toBeTruthy();
  });

  it('shows the files that both sides changed while nobody knows the conflicts', async () => {
    const page = open('behind-unknown');
    fireEvent.click(await (await section('incoming')).findByRole('button', { name: /api\.ts/ }));

    await waitFor(() => expect(page.search().get('show')).toBe('incoming'));
    expect(page.search().get('file')).toBe('src/booking/api.ts');
  });

  it('lists the own commits of a branch without a remote', async () => {
    open('no-remote');

    expect((await section('unpushed')).getAllByRole('button').length).toBeGreaterThan(2);
    expect(
      screen.getByText('No remote is configured. Add one in Git: git remote add.'),
    ).toBeTruthy();
  });

  it('offers no pull request for a branch with nothing new', async () => {
    open('empty');

    expect(await screen.findByText('No changes yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create PR' })).toBeNull();
  });

  it('shows a list in full with a search, and goes back to the row that opened it', async () => {
    const page = open('scale-behind');
    fireEvent.click(
      await (await section('incoming')).findByRole('button', { name: /^All commits/ }),
    );
    const field = await screen.findByRole('searchbox', { name: 'Find a commit' });
    expect(document.activeElement?.textContent).toBe('New commits in main');

    fireEvent.change(field, { target: { value: '(#1100)' } });
    const list = () => document.querySelector<HTMLElement>('[data-full-list="incoming"]')!;
    await waitFor(() => expect(list().querySelectorAll('li')).toHaveLength(1));
    fireEvent.click(within(list()).getByRole('button', { name: /#1100/ }));
    await waitFor(() => expect(page.search().get('show')).toBe('commit'));
    expect(page.search().get('list')).toBe('incoming');

    fireEvent.click(screen.getByRole('button', { name: 'Repository' }));
    await section('incoming');
    expect(page.search().get('list')).toBeNull();
    expect(page.search().get('show')).toBe('commit');
    expect(document.activeElement?.closest('[data-repository-section]')).toHaveProperty(
      'dataset.repositorySection',
      'incoming',
    );
  });

  it('opens a comparison of many files with the list of them', async () => {
    open('scale-all', 'show=pull&item=80');

    await waitFor(() => expect(document.querySelector('[data-full-list="pull"]')).toBeTruthy());
    expect(screen.getByRole('searchbox', { name: 'Find a file' })).toBeTruthy();
  });
});

describe('on a phone', () => {
  const screenAbove = () => document.querySelector('[data-changes-viewer], [data-full-list]');
  const named = () => document.querySelector('[data-changes-identity]')?.textContent;

  it('shows the page alone, and a row opens its changes over it', async () => {
    open('uncommitted', '', 'phone');
    const files = await section('uncommitted');
    expect(screenAbove()).toBeNull();
    expect(marked()).toEqual([]);

    fireEvent.click(files.getByRole('button', { name: /SlotPicker\.tsx/ }));
    await waitFor(() => expect(screenAbove()).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Back to Repository' })).toBeTruthy();
  });

  it('opens an address over the page', async () => {
    open('everything', `show=commit&item=${shaOf('head')}`, 'phone');

    await waitFor(() => expect(named()).toContain(LATEST));
  });

  it('says over the page that the pull request of an address is not there', async () => {
    open('everything', 'show=pull&item=7', 'phone');

    expect(await screen.findByText('This pull request is not here')).toBeTruthy();
  });

  it('opens a list from an address, and an entry of it over the list', async () => {
    open('scale-behind', 'list=incoming', 'phone');
    await screen.findByRole('searchbox', { name: 'Find a commit' });
    const list = document.querySelector<HTMLElement>('[data-full-list="incoming"]')!;
    const row = await within(list).findByRole('button', { name: /#1409/ });
    fireEvent.click(row);

    await waitFor(() => expect(named()).toContain('#1409'));
  });
});
