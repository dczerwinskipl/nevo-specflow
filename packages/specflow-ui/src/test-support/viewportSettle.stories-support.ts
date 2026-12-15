import { browserPage } from './browserPage';
import { waitFor } from 'storybook/test';
/**
 * Sizes the story viewport and waits until the viewport width, the responsive layout, the stacked
 * Primary surface's width, the Secondary presentation and any running workspace motion have
 * settled, so geometry assertions never race the transition.
 */
export async function settleViewport(width = 1440, height = 900, anchor?: () => HTMLElement) {
  await (await browserPage()).viewport(width, height);
  await waitFor(
    () => {
      const layout = document.querySelector('[data-layout]')?.getAttribute('data-layout');
      // Below 730 nothing splits; from 840 everything does. In between a `split="dynamic"` workspace
      // splits only while a runtime Secondary is shown (730 = its two minimum panes), so either
      // layout is legitimate there and the caller's own assertions decide which one it expects.
      const expected = width < 730 ? 'stacked' : width >= 840 ? 'split' : undefined;
      if (layout && expected && layout !== expected) {
        throw new Error('Responsive layout has not settled');
      }

      // The resize can land later than `viewport()` resolves: the story frame and the stacked
      // Primary surface keep the previous width until it does. Within one layout (375 → 412, or a
      // stacked 768) `data-layout` does not change, so only the widths show that it has landed.
      if (window.innerWidth !== width) {
        throw new Error('Viewport width has not settled');
      }

      const active = document.querySelector<HTMLElement>(
        '[data-workspace-surface="secondary"][data-workspace-active="true"]',
      );
      // A Secondary presented over a stacked Primary hides it; that presentation is checked below.
      const primary = document.querySelector<HTMLElement>('.mobile-workspace-surface');
      if (
        layout === 'stacked' &&
        !active &&
        primary &&
        Math.abs(primary.getBoundingClientRect().width - width) > 1
      ) {
        throw new Error('Stacked Primary surface has not followed the viewport');
      }

      if (layout === 'stacked' && active) {
        const bounds = active.getBoundingClientRect();
        if (
          active.dataset.workspaceMotion !== 'idle' ||
          Math.abs(bounds.left) > 1 ||
          Math.abs(bounds.right - width) > 1 ||
          active.getAnimations().some((animation) => animation.playState === 'running')
        ) {
          throw new Error('Secondary presentation is not settled');
        }
      }

      if (document.querySelector('[data-workspace-role="outgoing"]')) {
        throw new Error('Outgoing workspace still mounted');
      }
    },
    // The width can follow the viewport about 1.5 s late under load, past the 1 s default.
    { timeout: 5000 },
  );
  if (anchor) {
    anchor().scrollIntoView({ block: 'center' });
    await waitFor(() => {
      const rect = anchor().getBoundingClientRect();
      if (rect.bottom > height + 1 || rect.top < 56) {
        throw new Error(
          'Capture anchor bounds ' + JSON.stringify({ top: rect.top, bottom: rect.bottom, height }),
        );
      }
    });
  }

  // Let the resized layout, focus ring transitions and Radix positioning settle before the next
  // interaction (the former screenshot write used to provide this pause).
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
}
