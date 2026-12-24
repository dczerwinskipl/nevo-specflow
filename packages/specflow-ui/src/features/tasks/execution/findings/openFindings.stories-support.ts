import { userEvent, waitFor, within } from 'storybook/test';

export const wait = { timeout: 10000 };

/** Now's View findings, then the screen it opens. */
export async function openFindings(
  canvasElement: HTMLElement,
  label: string | RegExp = 'View findings',
) {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: label }, wait));

  // The Secondary focuses its title in the frame after it opened, and that focus would dismiss a
  // menu opened before it: the screen is open once it has the focus.
  return waitFor(() => {
    const view = document.body.querySelector<HTMLElement>('[data-findings-view]');
    const focused = document.activeElement;
    if (!view || !focused?.matches('[data-workspace-header-title="true"], [data-finding]')) {
      throw new Error('the findings are not open yet');
    }

    return view;
  }, wait);
}
