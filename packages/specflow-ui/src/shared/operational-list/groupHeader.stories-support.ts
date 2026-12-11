import { expect, waitFor } from 'storybook/test';

/**
 * Every group header of a grouped list is the shared header with a disclosure: a collapse control
 * that collapses the group and opens it again. The `band` variant (Specifications) has a background
 * that sets it apart from its rows; the `light` one (Tasks, owner visual review 2026-12-11) has
 * none. Returns after the group is open again.
 */
export async function expectGroupHeaderBand(
  header: HTMLElement,
  variant: 'band' | 'light' = 'band',
) {
  const background = getComputedStyle(header).backgroundColor;
  await (variant === 'band'
    ? expect(background).not.toBe('rgba(0, 0, 0, 0)')
    : expect(background).toBe('rgba(0, 0, 0, 0)'));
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
