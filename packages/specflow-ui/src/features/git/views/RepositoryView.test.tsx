// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { RepositoryView, type RepositoryViewProps } from './RepositoryView';

afterEach(cleanup);

function renderView(props: RepositoryViewProps) {
  return render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <RepositoryView {...props} />
    </LocalizationProvider>,
  );
}

/** The value of a Repository & checkout fact, by its label. */
const fact = (label: string) => screen.queryByText(label)?.nextElementSibling?.textContent;

describe('RepositoryView checkout facts', () => {
  it('names the registered branch apart from the current one Git shows', () => {
    renderView({
      checkout: {
        kind: 'linked',
        createdBranch: 'spec/nevo-2',
        integrationBranch: { branch: 'develop', source: 'configured' },
      },
      currentBranch: 'experiment',
    });

    expect(screen.getByText('Dedicated worktree')).toBeTruthy();
    expect(fact('Current branch')).toBe('experiment');
    expect(fact('Specification branch')).toBe('spec/nevo-2');
    expect(fact('Integration branch')).toBe('develop');
  });

  it('never presents the registered branch as the current one before Git answered', () => {
    renderView({ checkout: { kind: 'linked', createdBranch: 'spec/nevo-2' } });

    expect(fact('Current branch')).toBe('Unknown');
    expect(fact('Specification branch')).toBe('spec/nevo-2');
    expect(fact('Integration branch')).toBe('Not set');
  });

  it('says the main folder for the primary checkout and names one branch once', () => {
    renderView({
      checkout: { kind: 'primary' },
      currentBranch: 'develop',
      integrationBranch: 'develop',
    });

    expect(screen.getByText('Main folder')).toBeTruthy();
    expect(fact('Current branch')).toBe('develop');
    expect(screen.queryByText('Specification branch')).toBeNull();
  });
});

describe('RepositoryView working tree', () => {
  it('offers View changes only where the Changes page is available', () => {
    renderView({ onGoToChanges: () => undefined, workingTree: { state: 'clean', count: 0 } });
    expect(screen.getByText('View changes')).toBeTruthy();
    cleanup();

    renderView({ workingTree: { state: 'clean', count: 0 } });
    expect(screen.queryByText('View changes')).toBeNull();
  });

  it('sends the owner to Git only for a merge started there', () => {
    renderView({ workingTree: { state: 'merge', count: 2, startedInGit: true } });
    expect(screen.getByText('Merge in progress')).toBeTruthy();
    expect(screen.getByText('2 uncommitted files · Finish or abort it in Git')).toBeTruthy();
    cleanup();

    renderView({ workingTree: { state: 'merge', count: 0, startedInGit: true } });
    expect(screen.getByText('Finish or abort it in Git')).toBeTruthy();
    cleanup();

    renderView({ workingTree: { state: 'merge', count: 2 } });
    expect(screen.queryByText(/abort it in Git/)).toBeNull();
  });

  it('says SpecFlow cannot tell the files apart instead of a truncated count', () => {
    renderView({ workingTree: { state: 'dirty', count: 0, incomplete: true } });

    expect(screen.getByText('Uncommitted changes')).toBeTruthy();
    expect(screen.getByText(/SpecFlow cannot tell these files apart/u)).toBeTruthy();
    expect(screen.queryByText(/0 uncommitted files/u)).toBeNull();
  });
});

describe('RepositoryView pull requests', () => {
  const sections = () =>
    [...document.querySelectorAll('[data-repository-section]')].map((section) =>
      section.getAttribute('data-repository-section'),
    );

  it('puts those of the Git host under the branch status', () => {
    renderView({ pullRequests: <h2>Pull requests</h2>, remoteSection: { body: 'In sync' } });

    expect(sections()).toEqual([
      'checkout',
      'branch-status',
      'pull-requests',
      'remote',
      'working-tree',
    ]);
  });

  it('has no such section without them', () => {
    renderView({});
    expect(sections()).not.toContain('pull-requests');
  });
});

describe('RepositoryView without a source for a fact', () => {
  it('names no unknown repository: the checkout line stands on its own', () => {
    renderView({ checkout: { kind: 'linked' } });

    expect(screen.getByText('Dedicated worktree').className).toContain('font-medium');
    expect(document.querySelector('[data-repository-section="checkout"]')?.textContent).not.toMatch(
      /^Unknown/u,
    );
  });

  it('keeps the repository name above the checkout line where a projection gives one', () => {
    renderView({ repoContext: { repositoryName: 'nevo-specflow' } });

    expect(screen.getByText('nevo-specflow')).toBeTruthy();
    expect(screen.getByText('Dedicated worktree').className).toContain('text-body-sm');
  });

  it('says no sync status and no pull requests without a source for them', () => {
    renderView({ workingTree: { state: 'clean', count: 0 } });

    expect(screen.getByText('0 uncommitted files')).toBeTruthy();
    expect(screen.queryByText(/· Unknown/u)).toBeNull();
    expect(screen.queryByText('Pull requests')).toBeNull();
    expect(screen.queryByText('No linked pull request')).toBeNull();
  });

  it('keeps the pull requests and sync status a projection provides', () => {
    renderView({
      repoContext: { uncommittedCount: 0, syncStatus: 'In sync', otherPrs: [] },
    });

    expect(screen.getByText('0 uncommitted files · In sync')).toBeTruthy();
    expect(screen.getByText('Pull requests')).toBeTruthy();
    expect(screen.getByText('No linked pull request')).toBeTruthy();
  });
});

describe('RepositoryView columns (#428 B4)', () => {
  let contentWidth = 0;
  let resizeCallbacks: ResizeObserverCallback[] = [];

  beforeEach(() => {
    resizeCallbacks = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          resizeCallbacks.push(callback);
        }
        observe = () => undefined;
        unobserve = () => undefined;
        disconnect = () => undefined;
      },
    );
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () =>
        ({
          width: contentWidth,
          height: 0,
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
        }) as DOMRect,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const resizeTo = (width: number) => {
    contentWidth = width;
    act(() => {
      for (const callback of resizeCallbacks) {
        callback([], {} as ResizeObserver);
      }
    });
  };

  const columns = () =>
    document.querySelector<HTMLElement>('[data-repository-columns]')?.dataset.repositoryColumns;
  const sectionOrder = () =>
    [...document.querySelectorAll<HTMLElement>('[data-repository-section]')].map(
      (section) => section.dataset.repositorySection,
    );
  const props: RepositoryViewProps = {
    checkout: { kind: 'linked', createdBranch: 'spec/nevo-2' },
    workingTree: { state: 'clean', count: 0 },
    repoContext: { uncommittedCount: 0, otherPrs: [] },
  };

  it('splits Branch status and Secondary from 1040 px and keeps two columns down to 1024 px', () => {
    contentWidth = 1039;
    renderView(props);
    expect(columns()).toBe('1');
    cleanup();

    contentWidth = 1040;
    renderView(props);
    expect(columns()).toBe('2');
    resizeTo(1024);
    expect(columns()).toBe('2');
    resizeTo(1023);
    expect(columns()).toBe('1');
    resizeTo(1040);
    expect(columns()).toBe('2');
  });

  it('keeps one reading order in both arrangements, the checkout across both columns', () => {
    const order = ['checkout', 'branch-status', 'working-tree', 'pull-requests'];
    contentWidth = 1600;
    renderView(props);
    expect(sectionOrder()).toEqual(order);
    expect(document.querySelector('[data-repository-section="checkout"]')?.className).toContain(
      'col-span-2',
    );

    resizeTo(375);
    expect(columns()).toBe('1');
    expect(sectionOrder()).toEqual(order);
  });
});
