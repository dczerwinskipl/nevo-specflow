import { expect, waitFor } from 'storybook/test';

/**
 * Every group header of a grouped list is the shared header with a disclosure: a collapse control
 * that collapses the group and opens it again, on a background that sets it apart from its rows
 * (the same band on every list). Returns after the group is open again.
 */
export async function expectGroupHeaderBand(header: HTMLElement) {
  await expect(getComputedStyle(header).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
  const toggle = header.querySelector<HTMLButtonElement>('button[aria-expanded]');
  await expect(toggle).not.toBeNull();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const body = document.getElementById(toggle!.getAttribute('aria-controls') ?? '');
  await expect(body).not.toBeNull();
  toggle!.click();
  await waitFor(() => expect(toggle).toHaveAttribute('aria-expanded', 'false'));
  await expect(document.getElementById(toggle!.getAttribute('aria-controls') ?? '')).toBeNull();
  toggle!.click();
  await waitFor(() => expect(toggle).toHaveAttribute('aria-expanded', 'true'));
}
