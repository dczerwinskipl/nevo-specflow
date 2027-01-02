// @vitest-environment jsdom
import { focusManager } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@nevo/ui';
import { NearIntersectionObserver } from '../../../../test-support/app/NearIntersectionObserver';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { pageStates, type PageStateName } from './pageStates.stories-support';
import type { PageRead } from './pageStates.stories-support';
import type { BranchUpdateCall } from '../branch-update/BranchUpdate.stories-support';
import { SPEC, shaOf } from './reads.stories-support';
import {
  RepositoryPageStory,
  type MergeDisk,
  type RepositoryPageStoryProps,
} from './RepositoryPage.stories-support';

/** The commit that is not pushed yet. */
const LATEST = 'feat(booking): wyłącz zajęte godziny na liście';

let width = 1440;
beforeEach(() => {
  stubLayoutApis();
  vi.stubGlobal('IntersectionObserver', NearIntersectionObserver);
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

function open(
  state: PageStateName,
  search = '',
  on: 'desktop' | 'phone' = 'desktop',
  more: Partial<RepositoryPageStoryProps> = {},
) {
  width = on === 'phone' ? 375 : 1440;
  const address = `/specs/${SPEC}/repository${search ? `?${search}` : ''}`;
  const history = createMemoryHistory({ initialEntries: [address] });
  const fails = new Set(pageStates[state]().fails);
  render(
    <RepositoryPageStory state={state} history={history} fails={fails} locale="en" {...more} />,
    { wrapper: ThemeProvider },
  );

  return { history, fails, search: () => new URLSearchParams(history.location.search) };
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
/** Its files that would conflict have a link of their own. */
const ALL_INCOMING = 'Show all (312)';
/** Opens the list of a row, and gives its section. */
const opened = async (name: string) => {
  const found = await section(name);
  const row = found.getAllByRole('button')[0]!;
  if (row.getAttribute('aria-expanded') !== 'true') {
    fireEvent.click(row);
  }

  return found;
};

/** The title of the open pull request, which opens what it changes. */
const PULL = /^Pull request #80, feat\(booking\): kalendarz/;

/** The parts of the page from top to bottom. */
const parts = () =>
  [...document.querySelectorAll<HTMLElement>('[data-repository-page] [data-repository-section]')]
    .map(({ dataset }) => dataset.repositorySection)
    .join(' ');
const inTheHistory = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /^Branch history and changes/ }));

  return within(
    await waitFor(() => {
      const list = document.querySelector<HTMLElement>('[data-full-list="history"]');
      expect(list).toBeTruthy();

      return list!;
    }),
  );
};

const heading = (name: string | RegExp) => screen.findByRole('heading', { name });

/** Opens a file of the merge from its row. */
const openFile = async (path: string) =>
  fireEvent.click(
    await waitFor(() => {
      const row = document.querySelector<HTMLElement>(`[data-focus-key="${path}"]`);
      expect(row).toBeTruthy();

      return row!;
    }),
  );
/** The button under the diff of a file; it is held until that diff is on the screen. */
const fileButton = (path: string) =>
  document.querySelector<HTMLButtonElement>(`[data-merge-file="${path}"] [data-review-file]`);
const isHeld = (path: string) => fileButton(path)?.getAttribute('aria-disabled') === 'true';
const canPress = (path: string) =>
  waitFor(() => {
    expect(fileButton(path)).toBeTruthy();
    expect(isHeld(path)).toBe(false);
  });
const pressFile = async (path: string, name = 'Mark as reviewed') => {
  await waitFor(() => expect(fileButton(path)?.textContent).toBe(name));
  await canPress(path);
  fireEvent.click(fileButton(path)!);
};

const review = async (...paths: readonly string[]) => {
  for (const path of paths) {
    await openFile(path);
    await pressFile(path);
  }
};

describe('a link to the former Changes page', () => {
  const AGAINST_MAIN = { title: 'Changes against main', times: 1 };
  it.each([
    ['/changes', 'branch', AGAINST_MAIN],
    ['/changes?source=base', 'branch', AGAINST_MAIN],
    ['/changes?source=uncommitted', 'uncommitted', { title: 'Uncommitted files', times: 1 }],
    ['/changes?source=mr', 'pull', { title: 'Changes in #80', times: 1 }],
    ['/changes?source=unknown', 'branch', AGAINST_MAIN],
    ['?view=changes', 'branch', AGAINST_MAIN],
  ])('opens %s at the same changes', async (link, show, { title, times }) => {
    const address = `/specs/${SPEC}${link}${link.includes('?') ? '&' : '?'}collection=archive`;
    const history = createMemoryHistory({ initialEntries: ['/settings', address] });
    render(<RepositoryPageStory state="everything" history={history} locale="en" />, {
      wrapper: ThemeProvider,
    });

    await waitFor(() =>
      expect(screen.getAllByRole('heading', { level: 2, name: title })).toHaveLength(times),
    );
    expect(history.location.pathname).toBe(`/specs/${SPEC}/repository`);
    expect(Object.fromEntries(new URLSearchParams(history.location.search))).toEqual({
      collection: 'archive',
      show,
    });
    // In place of the old address: Back does not return to it.
    expect(history).toHaveLength(2);
  });
});

describe('the order of the page', () => {
  it.each([
    ['an open pull request', 'local-work', 'pulls state uncommitted unpushed incoming history'],
    ['an open one with nothing to do', 'pull-ready', 'pulls state history'],
    ['no pull request', 'no-pull', 'state uncommitted unpushed incoming pulls history'],
    ['a merged one', 'after-merge', 'state uncommitted unpushed incoming pulls history'],
    ['all of it merged', 'merged-all', 'state incoming pulls history'],
    ['nothing to do and none', 'clean-no-pull', 'state pulls history'],
    ['a merge', 'merge-open', 'conflict outside pulls state unpushed incoming history'],
    ['an agent that works', 'agent-works', 'pulls state uncommitted unpushed incoming history'],
    ['earlier ones too', 'several-pulls', 'pulls state unpushed history earlier'],
    ['an update that was lost', 'recovery', 'merge pulls history'],
  ] as const)('with %s', async (_what, state, order) => {
    open(state, '', 'phone');

    await waitFor(() => expect(parts()).toBe(order));
  });

  it('starts with the update while it runs', async () => {
    open('update-runs', '', 'phone');
    fireEvent.click(await screen.findByRole('button', { name: 'Update branch' }));
    const dialog = within(await screen.findByRole('dialog'));
    const confirm = dialog.getByRole<HTMLButtonElement>('button', { name: 'Update branch' });
    await waitFor(() => expect(confirm.disabled).toBe(false));
    fireEvent.click(confirm);

    await waitFor(() => expect(parts()).toBe('updating pulls state unpushed incoming history'));
    expect(screen.getByText('You can push after the update.')).toBeTruthy();
  });

  it('keeps the place of the pull request until it was read', async () => {
    open('uncommitted', '', 'phone', { hangs: new Set<PageRead>(['pulls']) });

    await waitFor(() => expect(parts()).toBe('pulls state uncommitted history'));
    expect((await section('pulls')).queryByRole('heading')).toBeNull();
  });
});

it('ends a draft here, and sends nobody to the host for it', async () => {
  open('pull-draft');
  const pulls = await section('pulls');

  expect(await pulls.findByRole('button', { name: 'Mark as ready' })).toBeTruthy();
  expect(pulls.queryByRole('link', { name: /^Open PR/ })).toBeNull();
});

describe('the pull request while it is read again', () => {
  const action = async () => (await section('pulls')).queryByRole('button', { name: 'Merge' });

  it('says nothing of the version before a push of this page', async () => {
    open('pull-before-push');
    fireEvent.click(await screen.findByRole('button', { name: 'Push' }));

    expect(await screen.findByText('Waiting for CI of the new commit')).toBeTruthy();
    expect(screen.queryByText(/^CI passed/)).toBeNull();
    expect(await action()).toBeNull();
  });

  it('offers no merge once a read of the pull requests failed', async () => {
    const { fails } = open('pull-ready');
    await waitFor(async () => expect(await action()).toBeTruthy());
    fails.add('pulls');
    fireEvent.click(await screen.findByRole('button', { name: 'Fetch' }));

    await waitFor(async () => expect(await action()).toBeNull());
    expect(screen.getByText(/^Couldn't refresh the data/)).toBeTruthy();
  });

  it('does not merge while nobody knows what it leaves out', async () => {
    const { fails } = open('local-work');
    fireEvent.click(await screen.findByRole('button', { name: 'Merge' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.queryByText("Can't tell whether all changes will go into main")).toBeNull();
    fails.add('remote');
    fireEvent.click(screen.getByRole('button', { name: 'Fetch', hidden: true }));

    // An open confirmation says it, and no other can be opened.
    expect(
      await dialog.findByText("Can't tell whether all changes will go into main"),
    ).toBeTruthy();
    const merge = (await section('pulls')).getByRole<HTMLButtonElement>('button', {
      name: 'Merge',
      hidden: true,
    });
    expect(merge.disabled).toBe(true);
  });

  it('says why its number of commits is larger than the one to push', async () => {
    open('pull-two-elsewhere');
    const row = await section('unpushed');
    expect(row.getByText('2 more commits are on another branch on origin.')).toBeTruthy();
    expect((await section('pulls')).getByText(/leaves out 5 commits/)).toBeTruthy();
    cleanup();

    open('unpushed');
    expect((await section('unpushed')).queryByText(/another branch/)).toBeNull();
  });
});

describe('a row of the branch status', () => {
  const rowOf = async (name: RegExp) => screen.findByRole('button', { name });
  const isOpen = (row: HTMLElement) => row.getAttribute('aria-expanded') === 'true';

  it('is closed on a phone, and opens its list in place', async () => {
    const page = open('local-work', '', 'phone');
    const row = await rowOf(/^3 uncommitted files$/);
    expect(isOpen(row)).toBe(false);
    expect(screen.queryByTitle('src/booking/slots.ts')).toBeNull();

    fireEvent.click(row);
    expect((await section('uncommitted')).getByTitle('src/booking/slots.ts')).toBeTruthy();
    expect(page.search().get('show')).toBeNull();
  });

  it('is open beside its first file, and carries the mark once the reader closes it', async () => {
    open('no-pull');
    const row = await rowOf(/^3 uncommitted files$/);
    await waitFor(() => expect(isOpen(row)).toBe(true));
    expect(marked()).toEqual([expect.stringContaining('SlotPicker.tsx')]);

    fireEvent.click(row);
    expect(marked()).toEqual(['3 uncommitted files']);
  });

  it('shows five of a long list, and its first entry never replaces the page', async () => {
    open('local-files', 'show=uncommitted');
    const files = await section('uncommitted');

    await waitFor(() => expect(files.getAllByTitle(/^src\//)).toHaveLength(5));
    expect(files.getByRole('button', { name: 'Show all (32)' })).toBeTruthy();
    expect(document.querySelector('[data-full-list]')).toBeNull();
  });

  it('says under it why its button waits', async () => {
    open('merge-open', '', 'phone');
    const push = await screen.findByRole<HTMLButtonElement>('button', { name: 'Push' });

    expect(push.disabled).toBe(true);
    const reason = document.getElementById(push.getAttribute('aria-describedby') ?? '');
    expect(reason?.textContent.trim()).toBe('You can push after the merge.');
    // The section of the merge says the rest: nothing above the name of the branch does.
    expect(document.querySelector('[data-page-cause]')).toBeNull();
  });

  it('of the files outside a conflict opens when they are what is left', async () => {
    open('merge-many-last', '', 'phone');
    const row = await rowOf(/^3 files changed outside the conflict$/);

    await waitFor(() => expect(isOpen(row)).toBe(true));
    const merge = await section('conflict');
    expect(merge.getByRole('button', { name: 'Show all (38)' })).toBeTruthy();
    expect(merge.getAllByRole('button', { name: /To choose$/ })).toHaveLength(3);
    fireEvent.click(row);
    expect(isOpen(row)).toBe(false);
    cleanup();

    open('merge-open', '', 'phone');
    expect(isOpen(await rowOf(/^1 file changed outside the conflict$/))).toBe(false);
  });
});

describe('beside the changes', () => {
  it('opens with the pull request, and every row of the branch is closed', async () => {
    open('local-work');

    await waitFor(() => expect(marked()).toEqual([expect.stringMatching(PULL)]));
    const rows = (await section('state')).getAllByRole('button', { expanded: false });
    expect(rows.map(({ textContent }) => textContent)).toEqual([
      '3 uncommitted files',
      '2 unpushed commits',
      expect.stringMatching(/^5 new commits/),
    ]);
    expect((await section('state')).queryAllByRole('button', { expanded: true })).toEqual([]);
  });

  it('says with the pull request how much it brings, and nowhere else', async () => {
    open('pull-ready');

    const pulls = await section('pulls');
    expect(pulls.getByRole('heading', { name: 'Pull request #80' })).toBeTruthy();
    await waitFor(() =>
      expect(
        document.querySelector('[data-pull-numbers]')?.textContent.replaceAll('\u00a0', ' '),
      ).toMatch(/^149 commits · 38 files·\+\d+−\d+$/),
    );
    expect(document.querySelector('[data-pull-ci]')?.textContent).toMatch(/^CI passed149/);
    // The changes beside it count the same files.
    expect(
      (await screen.findByRole('button', { name: /^Branch history and changes/ })).textContent,
    ).toBe('Branch history and changes');
  });

  it('leaves out the numbers that nobody can say', async () => {
    open('pull-elsewhere');

    expect((await section('pulls')).getByText('CI passed')).toBeTruthy();
    expect(document.querySelector('[data-pull-numbers]')).toBeNull();
  });

  it('opens with the first file and leaves the address alone', async () => {
    const page = open('no-pull');

    expect(await heading('Uncommitted files')).toBeTruthy();
    expect(marked()[0]).toContain('SlotPicker.tsx');
    expect(page.search().get('show')).toBeNull();
  });

  it('puts what is chosen into the address', async () => {
    const page = open('unpushed');
    await inTheHistory();
    await waitFor(() => expect(marked()).toEqual([expect.stringMatching(/^All changes/)]));
    expect(page.search().get('list')).toBe('history');

    fireEvent.click(screen.getByRole('button', { name: /^Commits with their Tasks/ }));
    await waitFor(() => expect(page.search().get('show')).toBe('history'));
    expect(marked()).toEqual(['Commits with their Tasks and agents']);
  });

  it('opens the same from a link', async () => {
    open('everything', `show=commit&item=${shaOf('head')}`);

    await waitFor(() => expect(marked()[0]).toContain(LATEST));
  });

  it.each([
    ['a commit', 'show=commit&item=abc', 'This commit is no longer in the list'],
    ['a pull request', 'show=pull&item=7', 'This pull request is not here'],
    ['a conflict', 'show=conflict&item=a.ts', 'No files in conflict'],
  ])('says that %s is not there any more, and the page stays', async (_what, search, text) => {
    open('everything', search);

    expect(await screen.findByText(text)).toBeTruthy();
    await section('uncommitted');
  });

  it('shows the other files when the one of an address is not there any more', async () => {
    open('everything', 'show=uncommitted&item=src%2Fnot-there.ts');

    expect(await heading('Uncommitted files')).toBeTruthy();
    await waitFor(() =>
      expect(document.querySelector('[data-changes-file-toggle$="SlotPicker.tsx"]')).toBeTruthy(),
    );
  });

  it('opens as without an address for a value it does not know', async () => {
    open('uncommitted', 'show=everything&list=all');

    await waitFor(() => expect(marked()[0]).toMatch(PULL));
  });

  it('does not wait for a comparison that takes long, and keeps what it opened with', async () => {
    open('comparing');

    expect(
      (await section('incoming')).getByRole('button', { name: 'Update branch' }),
    ).toHaveProperty('disabled', false);
    const history = await inTheHistory();
    expect(history.getAllByRole('status', { name: 'Loading' })[0]).toBeTruthy();
    expect(history.queryByText('All changes')).toBeNull();
  });

  it('shows the files that both sides changed while nobody knows the conflicts', async () => {
    const page = open('behind-unknown');
    fireEvent.click(await (await opened('incoming')).findByRole('button', { name: /api\.ts/ }));

    await waitFor(() => expect(page.search().get('show')).toBe('incoming'));
    expect(page.search().get('file')).toBe('src/booking/api.ts');
  });

  it('lists the own commits of a branch without a remote', async () => {
    open('no-remote');

    expect((await opened('unpushed')).getAllByRole('button').length).toBeGreaterThan(2);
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
    fireEvent.click(await (await opened('incoming')).findByRole('button', { name: ALL_INCOMING }));
    const field = await screen.findByRole('searchbox', { name: 'Find a commit' });
    expect(document.activeElement?.textContent).toBe('New commits in main');

    fireEvent.change(field, { target: { value: '(#1100)' } });
    const list = () => document.querySelector<HTMLElement>('[data-full-list="incoming"]')!;
    await waitFor(() => expect(list().querySelectorAll('li')).toHaveLength(1));
    fireEvent.click(within(list()).getByRole('button', { name: /#1100/ }));
    await waitFor(() => expect(page.search().get('show')).toBe('commit'));
    expect(page.search().get('list')).toBe('incoming');

    fireEvent.click(screen.getByRole('button', { name: 'Branch' }));
    await section('incoming');
    expect(page.search().get('list')).toBeNull();
    expect(page.search().get('show')).toBe('commit');
    expect(document.activeElement?.closest('[data-repository-section]')).toHaveProperty(
      'dataset.repositorySection',
      'incoming',
    );
  });

  it('shows all files of a merge together, at the chosen one', async () => {
    const page = open('scale-conflict');
    fireEvent.click(await (await section('conflict')).findByRole('button', { name: /^Show/ }));
    await waitFor(() => expect(page.search().get('show')).toBe('conflict'));
    expect(document.querySelector('[data-full-list]')).toBeNull();

    const row = (await section('conflict')).getAllByRole('button', { name: /To resolve/ }).at(-1)!;
    const path = row.dataset.focusKey!;
    fireEvent.click(row);
    await waitFor(() =>
      expect(document.querySelector(`[data-changes-card="${path}"] [data-jumped]`)).toBeTruthy(),
    );
    expect(document.querySelectorAll('[data-changes-card]').length).toBeGreaterThan(1);
  });

  it('shows all files of a list beside the page, at the chosen one', async () => {
    const page = open('scale-all');
    const files = await opened('uncommitted');
    fireEvent.click(await files.findByRole('button', { name: 'Show all (1200)' }));
    const pill = () => screen.findByRole('button', { name: /1200 files|1,200 files/ });
    expect(await pill()).toBeTruthy();
    expect(document.querySelector('[data-full-list]')).toBeNull();
    expect(page.search().get('show')).toBe('uncommitted');

    // Two after each other: the pane is there already for the second.
    const rows = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-repository-section="uncommitted"] [data-focus-key]',
      ),
    ];
    for (const row of [rows[1]!, rows[3]!]) {
      const path = row.dataset.focusKey!;
      fireEvent.click(row);
      await waitFor(() =>
        expect(document.querySelector(`[data-changes-card="${path}"] [data-jumped]`)).toBeTruthy(),
      );
    }

    expect(await pill()).toBeTruthy();
  });

  it('has one place in the history, which keeps what is chosen for Back', async () => {
    const page = open('unpushed');
    fireEvent.click(await screen.findByRole('button', { name: PULL }));
    await waitFor(() => expect(page.search().get('show')).toBe('pull'));

    fireEvent.click(screen.getByRole('button', { name: 'Open CI/CD' }));
    await waitFor(() => expect(page.history.location.pathname).toMatch(/\/ci$/));
    act(() => page.history.back());
    await waitFor(() => expect(marked()[0]).toMatch(PULL));
    expect(page.search().get('show')).toBe('pull');
    expect(page.history.canGoBack()).toBe(false);
  });
});

describe('somebody who may not see the changes', () => {
  it('reads what there is, and nothing opens but the history', async () => {
    const page = open('viewer', 'show=pull&item=80');

    expect(await screen.findByText('You have no access to the changes')).toBeTruthy();
    const files = await opened('uncommitted');
    expect(files.getByTitle('src/booking/SlotPicker.tsx')).toBeTruthy();
    expect(files.queryByRole('button', { name: /SlotPicker/ })).toBeNull();
    expect((await section('pulls')).queryByRole('button', { name: /#80/ })).toBeNull();
    expect(screen.queryByText(/Git did not answer|All changes/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^Branch history and changes/ }));
    await waitFor(() => expect(page.search().get('show')).toBe('history'));
    expect(document.querySelector('[data-full-list]')).toBeNull();
  });

  it('opens with the history', async () => {
    open('viewer');

    expect(await heading(/^Commits on this branch/)).toBeTruthy();
  });
});

describe('somebody who may not read the uncommitted files', () => {
  const CLOSED = 'You have no access to the contents of uncommitted files';

  it('reads their names, opens the commits, and is told once why a file does not open', async () => {
    const page = open('closed-files');

    const files = await opened('uncommitted');
    expect(files.getByTitle('src/booking/SlotPicker.tsx')).toBeTruthy();
    expect(files.queryByRole('button', { name: /SlotPicker/ })).toBeNull();
    // The page opens with what can be read.
    await waitFor(() => expect(marked()).toEqual([expect.stringMatching(PULL)]));
    expect(screen.queryByText(CLOSED)).toBeNull();
    fireEvent.click((await inTheHistory()).getByRole('button', { name: /^All changes/ }));
    await waitFor(() => expect(page.search().get('show')).toBe('branch'));
    cleanup();

    open('closed-files', 'show=uncommitted&item=src%2Fbooking%2FSlotPicker.tsx');
    expect(await screen.findByText(CLOSED)).toBeTruthy();
    expect(screen.queryByText(/Couldn't|Git did not answer/)).toBeNull();
  });

  it('reviews a merge in the editor', async () => {
    const calls: BranchUpdateCall[] = [];
    open('conflict-closed-files', '', 'desktop', { calls });

    const merge = await section('conflict');
    expect(merge.getByTitle('src/booking/api.ts')).toBeTruthy();
    expect(merge.queryByRole('button', { name: /api\.ts/ })).toBeNull();
    expect(merge.getByText(/review them in your editor/)).toBeTruthy();
    const reviewed = merge.getByRole<HTMLButtonElement>('checkbox');
    await waitFor(() => expect(reviewed.disabled).toBe(false));
    fireEvent.click(reviewed);
    const finish = merge.getByRole<HTMLButtonElement>('button', { name: 'Finish merge' });
    await waitFor(() => expect(finish.disabled).toBe(false));
    fireEvent.click(finish);

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.input).toMatchObject({
      reviewed: [
        { path: 'src/booking/api.ts', shown: 'not-shown' },
        { path: 'src/app/routes.tsx', shown: 'not-shown' },
      ],
    });
  });
});

describe('a version of a file in conflict', () => {
  const answers = [
    'Keep the version that is in the worktree now: docs/images/kalendarz.png',
    'Keep it deleted: src/booking/legacyFormat.ts',
    'Keep the version that is in the worktree now: src/rooms/RoomPicker.tsx',
    'Include in the merge commit: src/booking/week.ts',
  ];

  it('is chosen on the page only by somebody who has no diff to choose it under', async () => {
    open('conflict-everything');
    const merge = await section('conflict');
    await waitFor(() =>
      expect(merge.getAllByRole('button', { name: /To choose$/ })).toHaveLength(3),
    );
    expect(merge.queryByRole('checkbox')).toBeNull();
    expect(merge.queryByText(/^One side deleted this file/)).toBeNull();
    cleanup();

    const calls: BranchUpdateCall[] = [];
    open('conflict-choice-closed-files', '', 'phone', { calls });
    const closed = await section('conflict');
    expect(await closed.findByText(/^One side deleted this file/)).toBeTruthy();
    for (const name of answers) {
      fireEvent.click(await closed.findByRole('checkbox', { name }));
    }

    const reviewed = await closed.findByRole<HTMLButtonElement>('checkbox', {
      name: 'The resolved files are reviewed',
    });
    await waitFor(() => expect(reviewed.disabled).toBe(false));
    fireEvent.click(reviewed);
    const finish = closed.getByRole<HTMLButtonElement>('button', { name: 'Finish merge' });
    await waitFor(() => expect(finish.disabled).toBe(false));
    fireEvent.click(finish);
    await waitFor(() => expect(calls).toHaveLength(1));
    const pathOf = (name: string) => name.slice(name.indexOf(': ') + 2);
    expect(calls[0]!.input).toMatchObject({
      acceptedAsIs: answers.slice(0, 3).map(pathOf),
      include: [pathOf(answers[3]!)],
    });
  });
});

describe('a read that failed', () => {
  const inOrder = () => document.querySelector('[data-in-order]')?.textContent;
  const refresh = () =>
    within(screen.getAllByRole('alert')[0]!).getByRole('button', { name: 'Refresh' });

  it.each(['files-failed', 'files-unreadable'] as const)(
    'does not call everything committed when the files are unknown: %s',
    async (state) => {
      open(state);

      const [text, more] = ["Couldn't read the files.", { timeout: 3000 }] as const;
      expect(await screen.findByText(text, {}, more)).toBeTruthy();
      expect(inOrder()).toBeUndefined();
      expect(screen.queryByText(/leaves out/)).toBeNull();
      expect(document.querySelector('[data-repository-section="uncommitted"]')).toBeNull();
    },
  );

  it.each([
    ['files-failed', 'git', "Couldn't read the files."],
    ['pulls-failed', 'pulls', "Couldn't check the pull requests."],
  ] as const)('still says so while it is read again: %s', async (state, read, text) => {
    const hangs = new Set<PageRead>();
    open(state, '', 'desktop', { hangs });
    expect(await screen.findByText(text, {}, { timeout: 3000 })).toBeTruthy();
    const said = inOrder();

    hangs.add(read);
    fireEvent.click(refresh());
    await waitFor(() => expect(screen.queryAllByRole('button', { name: 'Refresh' })).toEqual([]));
    expect(screen.getByText(text)).toBeTruthy();
    expect(inOrder()).toBe(said);
  });

  it('says the same beside the page, and reads again on request', async () => {
    const page = open('files-failed', 'show=uncommitted');

    expect(await screen.findByText("Couldn't read the files")).toBeTruthy();
    expect(screen.queryByText('No uncommitted files')).toBeNull();
    page.fails.clear();
    fireEvent.click(screen.getAllByRole('button', { name: 'Refresh' })[0]!);
    expect(await screen.findByText('No uncommitted files')).toBeTruthy();
    expect(screen.queryByText("Couldn't read the files.")).toBeNull();
  });

  it('does not call the branch pushed when the remote is unknown', async () => {
    const page = open('remote-failed');

    expect(await screen.findByText("Couldn't check the remote.")).toBeTruthy();
    expect(inOrder() ?? '').not.toMatch(/pushed/);
    expect(screen.queryByText(/leaves out/)).toBeNull();

    page.fails.clear();
    fireEvent.click(refresh());
    await waitFor(() => expect(inOrder()).toContain('pushed'));
  });

  it('still names the branch the changes go to while the remote is unknown', async () => {
    open('remote-failed');

    fireEvent.click(await screen.findByRole('button', { name: 'Repository details' }));
    expect(await screen.findByText('main')).toBeTruthy();
  });

  it('says that a list of commits could not be read, and reads it again', async () => {
    const page = open('scale-behind', 'list=incoming');
    page.fails.add('commits');

    expect(await screen.findByText("Couldn't load the list.", {}, { timeout: 3000 })).toBeTruthy();
    page.fails.clear();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: /#1409/ })).toBeTruthy();
  });

  it('keeps the place of the pull requests', async () => {
    const page = open('pulls-failed');

    const pulls = await section('pulls');
    expect(pulls.getByRole('heading', { name: 'Pull request' })).toBeTruthy();
    expect(pulls.getByText("Couldn't check the pull requests.")).toBeTruthy();

    page.fails.clear();
    fireEvent.click(refresh());
    expect(await screen.findByRole('button', { name: PULL })).toBeTruthy();
    expect(screen.queryByText("Couldn't check the pull requests.")).toBeNull();
  });
});

describe('on a phone', () => {
  const screenAbove = () => document.querySelector('[data-changes-viewer], [data-full-list]');
  const named = () => document.querySelector('[data-changes-identity]')?.textContent;

  it('shows the page alone, and a row opens its changes over it', async () => {
    open('uncommitted', '', 'phone');
    const files = await opened('uncommitted');
    expect(screenAbove()).toBeNull();
    expect(marked()).toEqual([]);

    fireEvent.click(files.getByRole('button', { name: /SlotPicker\.tsx/ }));
    await waitFor(() => expect(screenAbove()).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Back to Branch' })).toBeTruthy();
  });

  it('opens an address over the page', async () => {
    open('everything', `show=commit&item=${shaOf('head')}`, 'phone');

    await waitFor(() => expect(named()).toContain(LATEST));
  });

  it('says over the page that the pull request of an address is not there', async () => {
    open('everything', 'show=pull&item=7', 'phone');

    expect(await screen.findByText('This pull request is not here')).toBeTruthy();
  });

  it('opens all changes of the pull request at once, however many files it has', async () => {
    open('scale-all', '', 'phone');
    fireEvent.click(await screen.findByRole('button', { name: PULL }));

    await waitFor(() => expect(named()).toContain('Changes in #80'));
    expect(document.querySelector('[data-full-list]')).toBeNull();
  });

  it('opens a file among all the others, at its place', async () => {
    open('uncommitted', '', 'phone');
    const files = await opened('uncommitted');
    fireEvent.click(files.getByRole('button', { name: /SlotPicker\.tsx/ }));

    await waitFor(() =>
      expect(
        document.querySelector('[data-changes-card$="SlotPicker.tsx"] [data-jumped]'),
      ).toBeTruthy(),
    );
    expect(document.querySelectorAll('[data-changes-card]').length).toBeGreaterThan(1);
  });

  it.each([
    ['list=uncommitted', 'Uncommitted files'],
    ['show=uncommitted&list=uncommitted&item=src%2Fbooking%2FSlotPicker.tsx', 'Uncommitted files'],
    ['list=pull', 'Changes in #80'],
    ['show=pull&item=80&list=pull', 'Changes in #80'],
    ['list=branch', 'Changes against main'],
  ])('leads from an address with a list of files to the changes: %s', async (search, title) => {
    open('everything', search, 'phone');

    await waitFor(() => expect(named()).toContain(title));
    expect(document.querySelector('[data-full-list]')).toBeNull();
  });

  it('opens a list from an address, and an entry of it over the list', async () => {
    open('scale-behind', 'list=incoming', 'phone');
    await screen.findByRole('searchbox', { name: 'Find a commit' });
    const list = document.querySelector<HTMLElement>('[data-full-list="incoming"]')!;
    const row = await within(list).findByRole('button', { name: /#1409/ });
    fireEvent.click(row);

    await waitFor(() => expect(named()).toContain('#1409'));
  });

  describe('Back', () => {
    // The screen left behind stays for its way out, which this DOM does not play.
    const onTop = (what: string) =>
      document.querySelector(
        `[data-workspace-surface="secondary"][data-workspace-active="true"] ${what}`,
      );
    const LIST = '[data-full-list="incoming"]';

    describe.each([
      ['of the browser', () => window.history.back()],
      ['of the header', () => fireEvent.click(screen.getByRole('button', { name: /^Back to / }))],
    ])('%s', (_whose, goBack) => {
      it('closes a file, and the page is as it was', async () => {
        const page = open('uncommitted', '', 'phone');
        const files = await opened('uncommitted');
        fireEvent.click(files.getByRole('button', { name: /slots\.ts/ }));
        await waitFor(() => expect(onTop('[data-changes-viewer]')).toBeTruthy());

        act(goBack);
        await waitFor(() => expect(onTop('')).toBeNull());
        expect(page.search().get('show')).toBeNull();
        expect(await section('uncommitted')).toBeTruthy();
      });

      it('goes from an entry of a list to the list, then to the page', async () => {
        const page = open('scale-behind', '', 'phone');
        fireEvent.click(
          await (await opened('incoming')).findByRole('button', { name: ALL_INCOMING }),
        );
        await waitFor(() => expect(onTop(LIST)).toBeTruthy());
        fireEvent.click(await screen.findByRole('button', { name: /#1409/ }));
        await waitFor(() => expect(onTop('[data-changes-viewer]')).toBeTruthy());

        act(goBack);
        await waitFor(() => expect(onTop(LIST)).toBeTruthy());

        act(goBack);
        await waitFor(() => expect(onTop('')).toBeNull());
        expect(page.search().get('list')).toBeNull();
      });
    });
  });
});

describe('after an operation of the reader', () => {
  const press = async (name: string) =>
    fireEvent.click(await screen.findByRole('button', { name }));
  const update = async (beforeConfirming?: () => void) => {
    await press('Update branch');
    const dialog = within(await screen.findByRole('dialog', { name: 'Update branch?' }));
    const confirm = dialog.getByRole<HTMLButtonElement>('button', { name: 'Update branch' });
    await waitFor(() => expect(confirm.disabled).toBe(false));
    beforeConfirming?.();
    fireEvent.click(confirm);
  };

  it.each([
    ['nothing was chosen', ''],
    ['the new commits were chosen', 'show=incoming'],
    ['a file that would conflict was chosen', 'show=conflict&item=src%2Fbooking%2Fapi.ts'],
  ])('opens the first file to solve of an update that stopped, when %s', async (_when, search) => {
    const page = open('behind', search, 'desktop', { updateStops: true });
    await section('incoming');
    await update();

    await section('conflict');
    await waitFor(() => expect(marked()).toEqual([expect.stringContaining('Inbox.cs')]));
    expect(page.search().get('show')).toBeNull();
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Resolve with agent'));

    // From here on the reader chooses, also the same again.
    fireEvent.click(await (await opened('incoming')).findByRole('button', { name: 'All changes' }));
    await waitFor(() => expect(page.search().get('show')).toBe('incoming'));
    expect(marked()).toEqual(['All changes']);
  });

  it.each([
    ['Finish merge', 'conflict-resolved'],
    ['Abort merge…', 'conflict-resolved'],
  ] as const)('leaves the file of the merge behind after %s', async (how, state) => {
    const page = open(state, 'show=conflict&item=src%2Fbooking%2Fapi.ts');
    await section('conflict');
    if (how === 'Finish merge') {
      await review('src/booking/api.ts', 'src/app/routes.tsx');
      await waitFor(() =>
        expect(screen.getByRole<HTMLButtonElement>('button', { name: how }).disabled).toBe(false),
      );
      screen.getByRole('button', { name: how }).focus();
      await press(how);
    } else {
      await press(how);
      fireEvent.click(
        within(await screen.findByRole('alertdialog')).getByRole('button', { name: /Abort/ }),
      );
    }

    await waitFor(() => expect(page.search().get('show')).toBeNull());
    expect(document.querySelector('[data-repository-section="conflict"]')).toBeNull();
    expect(screen.queryByText(/no longer in/)).toBeNull();
    await waitFor(() =>
      expect(document.activeElement?.hasAttribute('data-branch-line')).toBe(true),
    );
  });

  it('keeps the address it is opened with when the update was answered before', async () => {
    const hangs = new Set<PageRead>();
    const page = open('behind', '', 'desktop', { updateStops: true, hangs });
    await section('incoming');
    // Answered, and what it did to the branch is not read yet.
    await update(() => void hangs.add('branch'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    act(() => page.history.push('/settings'));
    await waitFor(() => expect(document.querySelector('[data-repository-page]')).toBeNull());

    hangs.clear();
    act(() => page.history.push(`/specs/${SPEC}/repository?show=history`));
    await section('conflict');
    expect(await heading(/^Commits on this branch/)).toBeTruthy();
    expect(page.search().get('show')).toBe('history');
  });

  it('opens nothing over the page of a phone', async () => {
    open('behind', '', 'phone', { updateStops: true });
    await update();

    await section('conflict');
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Resolve with agent'));
    expect(marked()).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it.each([
    ['Update branch', 'behind', 'dialog'],
    ['Commit', 'uncommitted', 'dialog'],
    ['Create PR', 'before-pull', 'dialog'],
    ['Abort merge…', 'conflict-new', 'alertdialog'],
    ['Resolve with agent', 'conflict-new', 'dialog'],
  ] as const)('gives the focus back to %s when its dialog is left', async (name, state, role) => {
    open(state);
    await press(name);
    fireEvent.keyDown(await screen.findByRole(role), { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole(role)).toBeNull());
    await waitFor(() => expect(document.activeElement?.textContent).toBe(name));
  });
});

describe('a merge that waits', () => {
  const API = 'src/booking/api.ts';
  const ROUTES = 'src/app/routes.tsx';
  const WEEK = 'src/booking/week.ts';
  const finish = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Finish merge' });

  it('opens with the first file to solve, and holds its files apart from the uncommitted ones', async () => {
    open('conflict');

    const merge = await section('conflict');
    expect(await merge.findByRole('button', { name: 'Resolve with agent' })).toBeTruthy();
    expect(marked()[0]).toContain('api.ts');
    expect(document.querySelector('[data-repository-section="uncommitted"]')).toBeNull();
    // What comes is being merged: nothing asks for an update of its own.
    expect((await section('incoming')).getByText(/new commits in main$/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Update branch' })).toBeNull();
    expect(screen.queryByText(/committed and pushed/)).toBeNull();
  });

  it('is finished only after its files were read one by one', async () => {
    const page = open('conflict-resolved');

    const merge = await section('conflict');
    expect(await merge.findByText('Reviewed: 0 of 2. Then you finish the merge.')).toBeTruthy();
    expect(merge.queryByRole('button', { name: 'Finish merge' })).toBeNull();
    fireEvent.click(merge.getByRole('button', { name: 'Review files' }));
    await waitFor(() => expect(marked()[0]).toContain('api.ts'));
    await pressFile(API);

    // The next one is scrolled to by itself, among the same files.
    await waitFor(() => expect(page.search().get('item')).toBe(ROUTES));
    await waitFor(() =>
      expect((document.activeElement as HTMLElement).dataset.changesFileToggle).toBe(ROUTES),
    );
    expect(fileButton(API)?.textContent).toBe('Undo');
    expect(screen.getByText('api.ts reviewed. routes.tsx, 2 of 2.')).toBeTruthy();
    expect(merge.getByText('Reviewed: 1 of 2. Then you finish the merge.')).toBeTruthy();
    await pressFile(ROUTES);

    await waitFor(() => expect(finish().disabled).toBe(false));
    await waitFor(() => expect(document.activeElement).toBe(finish()));
    fireEvent.click(finish());

    expect(await screen.findByText(/^Merged main\./)).toBeTruthy();
  });

  it.each([
    ['a version to choose', 'conflict-choice', 'docs/images/kalendarz.png', 'desktop'],
    ['a version to choose', 'conflict-choice', 'docs/images/kalendarz.png', 'phone'],
    // Its files in conflict wait to be read, and stand first among the changes.
    ['a file outside the conflict', 'merge-many-last', 'docs/booking.md', 'desktop'],
    ['a file outside the conflict', 'merge-many-last', 'docs/booking.md', 'phone'],
  ] as const)('leads to %s: %s, %s, on a %s', async (_what, state, path, on) => {
    const page = open(state, '', on);
    const merge = await section('conflict');
    fireEvent.click(await merge.findByRole('button', { name: 'Review files' }));

    // Among the files of its own list; over the page of a phone it is no address.
    await canPress(path);
    expect(page.search().get('item')).toBe(on === 'desktop' ? path : null);
    expect(fileButton(path)?.textContent).toMatch(/^(?:Keep the version|Include in the merge)/);
  });

  it('takes the mark of one file back, and keeps the others', async () => {
    open('conflict-resolved');
    await review(API, ROUTES);
    await waitFor(() => expect(finish().disabled).toBe(false));

    await openFile(API);
    await pressFile(API, 'Undo');

    const merge = await section('conflict');
    expect(await merge.findByText('Reviewed: 1 of 2. Then you finish the merge.')).toBeTruthy();
    expect(merge.queryByRole('button', { name: 'Finish merge' })).toBeNull();
  });

  it('marks one file for one press of a key, however long it is held', async () => {
    const page = open('conflict-resolved');
    await openFile(API);
    await canPress(API);
    fireEvent.keyDown(fileButton(API)!, { key: 'Enter' });
    await pressFile(API);
    await waitFor(() => expect(page.search().get('item')).toBe(ROUTES));

    fireEvent.keyDown(fileButton(API)!, { key: 'Enter', repeat: true });
    fireEvent.click(fileButton(API)!);
    expect(screen.getByText('Reviewed: 1 of 2. Then you finish the merge.')).toBeTruthy();

    fireEvent.keyUp(fileButton(API)!, { key: 'Enter' });
    await pressFile(ROUTES);
    await waitFor(() => expect(finish().disabled).toBe(false));
  });

  it('chooses a version beside its diff, and counts it as read', async () => {
    const calls: BranchUpdateCall[] = [];
    open('conflict-choice', '', 'desktop', { calls });
    const paths = [
      'docs/images/kalendarz.png',
      'src/booking/legacyFormat.ts',
      'src/rooms/RoomPicker.tsx',
    ];
    for (const path of paths) {
      await openFile(path);
      await canPress(path);
      await pressFile(path, fileButton(path)!.textContent);
    }

    await waitFor(() => expect(finish().disabled).toBe(false));
    fireEvent.click(finish());
    await waitFor(() => expect(calls).toHaveLength(1));
    const { acceptedAsIs, reviewed } = calls[0]!.input as {
      acceptedAsIs: readonly string[];
      reviewed: readonly { path: string }[];
    };
    expect(acceptedAsIs).toEqual(paths);
    expect(reviewed.map(({ path }) => path)).toEqual(paths);
  });

  it('says why there is a choice, also of a picture that is the same as in the last commit', async () => {
    const picture = 'docs/images/kalendarz.png';
    const why = () => document.querySelector(`[data-merge-file="${picture}"]`)?.textContent ?? '';
    open('conflict-binary');
    expect(await screen.findByText('This file is the same as in the last commit.')).toBeTruthy();
    expect(why()).toContain('Each side has its own version of this file.');
    await pressFile(picture, 'Keep the version that is in the worktree now');
    cleanup();

    open('conflict-choice', '', 'phone');
    await openFile(picture);
    await waitFor(() => expect(why()).toContain('Each side has its own version of this file.'));
  });

  it.each([
    ['an included file', 'conflict-outside', WEEK, 'written'],
    ['a kept version', 'conflict-choice', 'docs/images/kalendarz.png', 'written'],
    ['an included file', 'conflict-outside', WEEK, 'deleted'],
    ['a kept version', 'conflict-choice', 'docs/images/kalendarz.png', 'deleted'],
  ] as const)(
    'cannot be marked while %s is another one than the page shows: %s, %s, %s',
    async (_what, state, path, how) => {
      const disk: MergeDisk = { files: new Map([[path, 'a'.repeat(64)]]) };
      open(state, '', 'desktop', { disk });
      await openFile(path);
      await canPress(path);

      // Written while the page keeps the focus: only the read for the choice notices it.
      disk.files.set(path, how === 'written' ? 'b'.repeat(64) : undefined);
      const list = Promise.withResolvers<void>();
      disk.listAfter = list.promise;
      fireEvent.click(fileButton(path)!);
      // The press goes on to the next file, which can be in the other list.
      await openFile(path);

      await waitFor(() => expect(isHeld(path)).toBe(true));
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(isHeld(path)).toBe(true);

      act(() => list.resolve());
      await canPress(path);
      expect(fileButton(path)!.textContent).toBe('Mark as reviewed');
    },
  );

  it('offers to read the changes again when they are old, before a version is chosen', async () => {
    const path = 'docs/images/kalendarz.png';
    const disk: MergeDisk = { files: new Map([[path, 'a'.repeat(64)]]) };
    open('conflict-choice', '', 'desktop', { disk });
    await openFile(path);
    await canPress(path);

    // The read for the choice finds another file, and the list of the changes cannot be read.
    disk.files.set(path, 'b'.repeat(64));
    const list = Promise.withResolvers<void>();
    disk.listAfter = list.promise;
    fireEvent.click(fileButton(path)!);
    list.reject(new Error('offline'));

    const merge = await section('conflict');
    const refresh = await merge.findByRole('button', { name: 'Refresh' });
    expect(merge.getByText('The changes shown are older than the files.')).toBeTruthy();
    const next = () => merge.getByRole<HTMLButtonElement>('button', { name: 'Review files' });
    expect(next().disabled).toBe(true);

    disk.listAfter = undefined;
    fireEvent.click(refresh);
    await waitFor(() => expect(next().disabled).toBe(false));
    expect(merge.queryByRole('button', { name: 'Refresh' })).toBeNull();
    await canPress(path);
  });

  it('is asked for a file with a large diff once that is loaded', async () => {
    const path = 'src/rooms/RoomPicker.tsx';
    open('conflict-choice', '', 'desktop', {
      disk: { files: new Map(), large: new Set([path]) },
    });
    await openFile(path);
    const load = await screen.findByRole('button', { name: 'Load diff' });
    expect(isHeld(path)).toBe(true);
    fireEvent.click(load);

    await pressFile(path, 'Keep the version that is in the worktree now');
    await waitFor(() => expect(fileButton(path)?.textContent).toBe('Undo'));
    const row = () => document.querySelector(`[data-focus-key="${path}"]`)?.textContent;
    expect(row()).toMatch(/Reviewed$/);

    // The whole answer is taken back, the version that was kept too.
    await pressFile(path, 'Undo');
    await waitFor(() =>
      expect(fileButton(path)?.textContent).toBe('Keep the version that is in the worktree now'),
    );
    expect(row()).toMatch(/To choose$/);
  });

  it('is asked for a file whose diff could not be read once it was read again', async () => {
    const path = 'src/rooms/RoomPicker.tsx';
    const disk: MergeDisk = { files: new Map(), diffsFail: true };
    open('conflict-choice', '', 'desktop', { disk });
    await openFile(path);
    const card = document.querySelector<HTMLElement>(`[data-changes-card="${path}"]`)!;
    const retry = await within(card).findByRole('button', { name: 'Retry' }, { timeout: 5000 });
    expect(isHeld(path)).toBe(true);
    disk.diffsFail = false;
    fireEvent.click(retry);

    await pressFile(path, 'Keep the version that is in the worktree now');
    await waitFor(() => expect(fileButton(path)?.textContent).toBe('Undo'));
  });

  it('sends what the page showed of every file when it was read', async () => {
    const calls: BranchUpdateCall[] = [];
    const shown = 'a'.repeat(64);
    open('conflict-outside', '', 'desktop', {
      calls,
      disk: {
        files: new Map([
          [WEEK, shown],
          [ROUTES, undefined],
        ]),
        unchanged: new Set([API]),
      },
    });
    await review(API, ROUTES);
    await openFile(WEEK);
    await pressFile(WEEK, 'Include in the merge commit');
    await waitFor(() => expect(finish().disabled).toBe(false));
    fireEvent.click(finish());

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.input).toMatchObject({
      include: [WEEK],
      reviewed: [
        { path: API, shown: 'unchanged' },
        { path: ROUTES, shown: 'absent' },
        { path: WEEK, shown },
      ],
    });
  });

  it('takes in a file outside the conflict that is again as in the last commit', async () => {
    const calls: BranchUpdateCall[] = [];
    open('conflict-outside', '', 'desktop', {
      calls,
      disk: { files: new Map(), unchanged: new Set([WEEK]) },
    });
    await review(API, ROUTES);
    await openFile(WEEK);
    expect(await screen.findByText('This file is the same as in the last commit.')).toBeTruthy();
    await pressFile(WEEK, 'Include in the merge commit');
    await waitFor(() => expect(finish().disabled).toBe(false));
    fireEvent.click(finish());

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.input).toMatchObject({
      include: [WEEK],
      reviewed: expect.arrayContaining([{ path: WEEK, shown: 'unchanged' }]) as unknown,
    });
  });

  it('asks again only for the files of which the Engine found another content', async () => {
    open('conflict-resolved', '', 'desktop', {
      refuse: {
        continue: {
          error: 'The reviewed files changed.',
          code: 'BRANCH_UPDATE_CONTINUE_BLOCKED',
          reason: 'review-stale',
          paths: [API],
        },
      },
    });
    await review(API, ROUTES);
    await waitFor(() => expect(finish().disabled).toBe(false));
    fireEvent.click(finish());

    expect(
      await screen.findByText(
        'api.ts changed after the review. Review it again. Reviewed: 1 of 2.',
      ),
    ).toBeTruthy();
    const merge = await section('conflict');
    fireEvent.click(merge.getByRole('button', { name: 'Review files' }));
    await waitFor(() => expect(marked()[0]).toContain('api.ts'));
    await pressFile(API);
    await waitFor(() => expect(finish().disabled).toBe(false));
  });

  it('has to be read again also when a file was changed and changed back', async () => {
    const disk: MergeDisk = { files: new Map([[API, 'a'.repeat(64)]]) };
    open('conflict-resolved', '', 'desktop', { disk });
    await review(API, ROUTES);
    await waitFor(() => expect(finish().disabled).toBe(false));

    for (const content of ['b', 'a']) {
      disk.files.set(API, content.repeat(64));
      act(() => focusManager.onFocus());
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(await screen.findByText(/^api\.ts changed after the review/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Finish merge' })).toBeNull();
    }

    await review(API);
    await waitFor(() => expect(finish().disabled).toBe(false));
  });

  it('marks no file whose diff is not on the screen, also beside the ones that are', async () => {
    const diffs = Promise.withResolvers<void>();
    open('conflict-resolved', '', 'desktop', {
      disk: { files: new Map(), diffsAfter: diffs.promise },
    });
    await openFile(API);
    await waitFor(() => expect(fileButton(ROUTES)).toBeTruthy());
    expect([isHeld(API), isHeld(ROUTES)]).toEqual([true, true]);
    fireEvent.click(fileButton(API)!);
    expect(await screen.findByText('Reviewed: 0 of 2. Then you finish the merge.')).toBeTruthy();

    act(() => diffs.resolve());
    await canPress(API);
    // Closed, a file has no diff, and nothing to answer it with.
    fireEvent.click(document.querySelector(`[data-changes-file-toggle="${ROUTES}"]`)!);
    await waitFor(() => expect(fileButton(ROUTES)).toBeNull());
    expect(isHeld(API)).toBe(false);
  });

  it('reads the merge again when an open diff finds that its file changed', async () => {
    const diffs = Promise.withResolvers<void>();
    const disk: MergeDisk = { files: new Map([[API, 'a'.repeat(64)]]), diffsAfter: diffs.promise };
    open('conflict-resolved', '', 'desktop', { disk });
    await openFile(API);
    await waitFor(() => expect(fileButton(API)).toBeTruthy());

    // Before the diff was read, and with nothing else that tells the page about it.
    disk.files.set(API, 'b'.repeat(64));
    expect(isHeld(API)).toBe(true);
    act(() => diffs.resolve());
    await canPress(API);
    expect(screen.queryByText('This file changed after the list was read.')).toBeNull();
  });

  it('takes a double click for one answer', async () => {
    open('conflict-resolved');
    await review(API);
    await openFile(ROUTES);
    await canPress(ROUTES);
    fireEvent.click(fileButton(ROUTES)!, { detail: 1 });
    await waitFor(() => expect(fileButton(ROUTES)?.textContent).toBe('Undo'));
    fireEvent.click(fileButton(ROUTES)!, { detail: 2 });

    expect(fileButton(ROUTES)?.textContent).toBe('Undo');
    await waitFor(() => expect(finish().disabled).toBe(false));
  });

  it('asks for one word about a merge without conflicts whose result was not recorded', async () => {
    const calls: BranchUpdateCall[] = [];
    const disk: MergeDisk = { files: new Map([[API, 'a'.repeat(64)]]) };
    open('merge-unconfirmed', '', 'desktop', { calls, disk });
    const merge = await section('conflict');
    expect(await merge.findByText(/^SpecFlow stopped before it recorded/)).toBeTruthy();
    expect(merge.getByRole('heading').textContent).toBe('Merge with main');
    expect(merge.queryByRole('button', { name: 'Resolve with agent' })).toBeNull();
    expect(await heading('Uncommitted files')).toBeTruthy();
    const all = () => merge.getByRole<HTMLButtonElement>('checkbox');
    await waitFor(() => expect(all().disabled).toBe(false));
    expect(finish().disabled).toBe(true);
    fireEvent.click(all());
    await waitFor(() => expect(finish().disabled).toBe(false));

    // The word was about the merge as it was then.
    disk.files.set(API, 'b'.repeat(64));
    act(() => focusManager.onFocus());
    expect(await merge.findByText(/^The merge changed after the review/)).toBeTruthy();
    expect(finish().disabled).toBe(true);
    await waitFor(() => expect(all().disabled).toBe(false));
    fireEvent.click(all());
    await waitFor(() => expect(finish().disabled).toBe(false));
    fireEvent.click(finish());

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.input).toMatchObject({ reviewed: [] });
  });

  it.each(['desktop', 'phone'] as const)(
    'says in Jump to file where each file stands: %s',
    async (on) => {
      open('conflict-resolved', '', on);
      if (on === 'phone') {
        await openFile(API);
        await pressFile(API);
      } else {
        await review(API);
      }

      const [pill] = document.querySelectorAll<HTMLElement>('[data-changes-files-pill]');
      fireEvent.click(pill!);
      const picker = within(await screen.findByRole('dialog', { name: /Changed files|Jump to/ }));
      expect(picker.getByText('Reviewed: 1 of 2')).toBeTruthy();
      expect(picker.getByRole('button', { name: /api\.ts.*Reviewed$/ })).toBeTruthy();
      expect(picker.getByRole('button', { name: /routes\.tsx.*Resolved$/ })).toBeTruthy();
    },
  );

  it('says under a file that has conflict markers what it waits for', async () => {
    open('conflict');
    const under = () => document.querySelector<HTMLElement>(`[data-merge-file="${API}"]`);

    await waitFor(() => expect(under()?.textContent).toBe('To resolve'));
    expect(within(under()!).queryByRole('button')).toBeNull();
  });

  it('names the file in the answer, and counts the files beside it only over the page', async () => {
    const name = `Mark as reviewed: ${API}`;
    const count = () => document.querySelector(`[data-merge-file="${API}"] [data-review-count]`);
    open('conflict-resolved');
    await openFile(API);
    expect(await screen.findByRole('button', { name })).toBeTruthy();
    expect(count()).toBeNull();
    cleanup();

    open('conflict-resolved', '', 'phone');
    await openFile(API);
    expect(await screen.findByRole('button', { name })).toBeTruthy();
    expect(count()?.firstElementChild?.textContent).toBe('0 of 2');
  });

  it('counts beside the answer only the files on the screen', async () => {
    open('conflict-outside', '', 'phone');
    const row = (await section('outside')).getAllByRole('button')[0]!;
    if (row.getAttribute('aria-expanded') !== 'true') {
      fireEvent.click(row);
    }

    await openFile(WEEK);
    const count = () => document.querySelector(`[data-merge-file="${WEEK}"] [data-review-count]`);
    await waitFor(() => expect(count()?.firstElementChild?.textContent).toBe('0 of 1'));
    const [pill] = document.querySelectorAll<HTMLElement>('[data-changes-files-pill]');
    fireEvent.click(pill!);
    const picker = within(await screen.findByRole('dialog', { name: 'Changed files' }));
    expect(picker.getByText('1 file')).toBeTruthy();
    expect(picker.getByText('Reviewed: 0 of 1')).toBeTruthy();
  });

  it('leads to the files of a merge without conflicts, on a phone', async () => {
    open('merge-unconfirmed', '', 'phone');
    fireEvent.click(await screen.findByRole('button', { name: 'View merged files' }));

    expect(await screen.findByTitle('src/booking/api.ts')).toBeTruthy();
  });

  it('remembers what was read when the page is loaded again', async () => {
    open('conflict-resolved');
    await review(API);
    cleanup();

    open('conflict-resolved', '', 'desktop', { isReload: true });
    const merge = await section('conflict');
    expect(await merge.findByText('Reviewed: 1 of 2. Then you finish the merge.')).toBeTruthy();
    await waitFor(() => expect(marked()[0]).toContain('routes.tsx'));
  });

  it('forgets a file that is another one after the page is loaded again', async () => {
    open('conflict-resolved');
    await review(API, ROUTES);
    cleanup();

    const disk: MergeDisk = { files: new Map([[API, 'b'.repeat(64)]]) };
    open('conflict-resolved', '', 'desktop', { isReload: true, disk });
    expect(await screen.findByText(/^api\.ts changed after the review/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Finish merge' })).toBeNull();
  });

  it('says on the page what was answered among the changes', async () => {
    open('conflict-outside');
    const row = () => document.querySelector(`[data-focus-key="${WEEK}"]`)?.textContent;
    await openFile(WEEK);
    await pressFile(WEEK, 'Include in the merge commit');
    await waitFor(() => expect(row()).toMatch(/Reviewed$/));

    // The next file to read is in conflict, among the other files.
    await openFile(WEEK);
    await pressFile(WEEK, 'Undo');
    await waitFor(() => expect(row()).toMatch(/To choose$/));
    expect(fileButton(WEEK)?.textContent).toBe('Include in the merge commit');
  });

  it('leads from an address with a list of its files to all of them', async () => {
    const page = open('scale-conflict', 'list=outside');
    await waitFor(() =>
      expect(document.querySelectorAll('[data-merge-file]').length).toBeGreaterThan(1),
    );
    expect(document.querySelector('[data-full-list]')).toBeNull();
    expect(page.search().get('show')).toBeNull();
  });

  it('asks nothing of somebody who may only look', async () => {
    open('conflict-read-only');

    const merge = await section('conflict');
    expect(await merge.findByText('To resolve: 1 of 2 files.')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(merge.queryByRole('button', { name: /merge|agent/i })).toBeNull();
  });

  it('that SpecFlow lost sight of shows what is on the disk', async () => {
    open('recovery');

    expect(await screen.findByRole('button', { name: 'Check again' })).toBeTruthy();
    await waitFor(() => expect(marked()[0]).toContain('Uncommitted files'));
    expect(screen.queryByRole('button', { name: 'Commit' })).toBeNull();
  });
});
