// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { stubLayoutApis } from '../../../test-support/app/stubLayoutApis';
import { ChangeRequestPage } from './change-requests/ChangeRequestPage.stories-support';

afterEach(cleanup);

describe('Update branch on the CI/CD page', () => {
  it('opens the update of the Branch page once: its address does not ask again', async () => {
    stubLayoutApis();
    const history = createMemoryHistory({ initialEntries: ['/specs/nevo-6/ci'] });
    const arrived: unknown[] = [];
    history.subscribe(({ location, action }) => {
      if (action.type === 'PUSH') {
        arrived.push([location.pathname, location.state.specflowUpdateBranch]);
      }
    });
    const page = (
      <ChangeRequestPage page="ci" scenario="conflict" update="behind" history={history} />
    );
    const { unmount } = render(page);

    const update = await screen.findByRole('button', { name: 'Update branch' });
    // How the update stands is read for the conflict.
    await waitFor(() => expect(update).toHaveProperty('disabled', false));
    fireEvent.click(update);
    const dialog = await screen.findByRole('dialog', { name: 'Update branch?' });
    expect(arrived).toEqual([['/specs/nevo-6/repository', true]]);
    await waitFor(() => expect(history.location.state.specflowUpdateBranch).toBeUndefined());
    expect(history.location.pathname).toBe('/specs/nevo-6/repository');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Left there, the reader is at the row of what it would bring.
    const action = screen.getByRole('button', { name: 'Update branch' });
    await waitFor(() => expect(document.activeElement).toBe(action));
    const row = action.closest<HTMLElement>('[data-repository-section]')!;
    expect(within(row).getByRole('button', { name: /new commits? in\smain$/ })).toBeTruthy();

    // A reload starts from the same entry.
    unmount();
    render(page);
    await screen.findByRole('button', { name: 'Update branch' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
