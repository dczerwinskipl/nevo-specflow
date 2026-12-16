// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { RepositoryView, type RepositoryViewProps } from './RepositoryView';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  };
});
afterEach(cleanup);

function renderView(props: Omit<RepositoryViewProps, 'onGoToChanges'>) {
  return render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <RepositoryView onGoToChanges={() => undefined} {...props} />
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
