// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import {
  ChangeRequestPage,
  type ChangeRequestPageProps,
} from './ChangeRequestPage.stories-support';

let width = 1440;
beforeEach(() => {
  stubLayoutApis();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () =>
      ({ x: 0, y: 0, top: 0, left: 0, right: width, bottom: 900, width, height: 900 }) as DOMRect,
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const TESTS = 'CI/test (@nevo/specflow-ui)';

async function open(
  search = '',
  { on = 1440, ...props }: Partial<ChangeRequestPageProps> & { readonly on?: number } = {},
) {
  width = on;
  const history = createMemoryHistory({ initialEntries: [`/specs/nevo-6/ci${search}`] });
  render(<ChangeRequestPage page="ci" scenario="failed" history={history} {...props} />);
  await screen.findByRole('heading', { name: 'Required checks' });

  return { check: () => new URLSearchParams(history.location.search).get('check') };
}

const row = () => screen.getByRole('button', { name: /^test \(@nevo\/specflow-ui\)/ });
const details = () => document.querySelector<HTMLElement>('[data-check-details]');

describe('the details of a check', () => {
  it('open beside the page, and the same row closes them', async () => {
    const { check } = await open();
    expect(details()).toBeNull();

    fireEvent.click(row());
    await waitFor(() => expect(details()).not.toBeNull());
    expect(check()).toBe(TESTS);
    expect(row().getAttribute('aria-current')).toBe('true');
    expect(within(details()!).getByRole('link', { name: /^Log/ }).getAttribute('href')).toContain(
      '/job/',
    );

    fireEvent.click(row());
    await waitFor(() => expect(details()).toBeNull());
    expect(check()).toBeNull();
  });

  it.each([
    ['X', () => fireEvent.click(screen.getByRole('button', { name: /close/i }))],
    ['Escape', () => fireEvent.keyDown(document.body, { key: 'Escape' })],
  ])('give the focus back to the row after %s', async (_, close) => {
    await open(`?check=${encodeURIComponent(TESTS)}`);
    await waitFor(() => expect(details()).not.toBeNull());

    close();
    await waitFor(() => expect(details()).toBeNull());
    expect(document.activeElement).toBe(row());
  });

  it('open the folded group of a check that the address names', async () => {
    await open(`?check=${encodeURIComponent('CodeQL/analyze (project 26)')}`, {
      scenario: 'many-checks',
    });
    await waitFor(() => expect(details()).not.toBeNull());
    expect(screen.getByRole('button', { name: /^analyze \(project 26\)/ })).toBeTruthy();
  });

  it('say that a check is not there after a push', async () => {
    await open('?check=CI%2Fgone');
    expect(await screen.findByText('This check is no longer here')).toBeTruthy();
  });

  it('are a screen of their own on a phone', async () => {
    const { check } = await open('', { on: 390 });

    // jsdom has no layout, and the focus returns only to what is shown; a press gives it in a browser.
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([
      new DOMRect(),
    ] as unknown as DOMRectList);
    row().focus();
    fireEvent.click(row());
    await waitFor(() => expect(details()).not.toBeNull());
    expect(check()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to CI/CD' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Back to CI/CD' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(row()));
  });
});
