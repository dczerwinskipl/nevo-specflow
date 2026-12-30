// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createSpecFlowI18n } from '../../../../i18n';
import { LocalizationProvider } from '../../../../i18n/LocalizationProvider';
import { modelOf } from '../model/model';
import type { RepositoryPageState } from '../page/useRepositoryPage';
import { gitOf, previewOf, readsOf, statusOf } from '../reads.stories-support';
import { Details, type RegisteredCheckout } from './Details';

afterEach(cleanup);

/** The facts by their names, with the branch the checkout is on. */
function facts(branch: string, registered: RegisteredCheckout) {
  const model = modelOf(
    readsOf({ git: gitOf({ branch }), status: statusOf(previewOf({ branch })) }),
  );
  render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <Details page={{ model, update: {} } as RepositoryPageState} registered={registered} />
    </LocalizationProvider>,
  );
  fireEvent.click(screen.getByRole('button'));

  return Object.fromEntries(
    screen
      .getAllByRole('term')
      .map((term) => [term.textContent, term.nextElementSibling?.textContent]),
  );
}

describe('the details of the repository', () => {
  it('name the branch of the Specification only where the checkout is on another one', () => {
    const checkout = { kind: 'linked', createdBranch: 'nevo/registered' } as const;

    expect(facts('nevo/checked-out', { checkout })).toMatchObject({
      Checkout: "This specification's worktree",
      'Specification branch': 'nevo/registered',
    });
    cleanup();
    expect(facts('nevo/registered', { checkout })).not.toHaveProperty('Specification branch');
  });

  it('say that the checkout is the main folder, and what the branch is compared with', () => {
    expect(facts('main', { checkout: { kind: 'primary' } })).toMatchObject({
      Checkout: 'Main project folder',
      'Compared with': 'origin/main',
    });
  });
});
