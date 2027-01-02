import { useSecondaryNavigation, useWorkspaceLayout } from '@nevo/ui';
import { useLayoutEffect, useRef, type MouseEvent, type RefObject } from 'react';

/** What was pressed last: a new button can take the place of one that a dialog came from. */
interface Opener {
  readonly button: HTMLElement;
  /** The section whose action it is. */
  readonly section: string | undefined;
}

const canTake = (button: HTMLElement) =>
  button.isConnected && !button.matches(':disabled, [aria-disabled="true"]');

const sectionOf = (button: HTMLElement) =>
  button.closest('[data-section-action]')
    ? button.closest<HTMLElement>('[data-repository-section]')?.dataset.repositorySection
    : undefined;

/** The button of a section, or its place in the heading while there is none to press. */
function actionOf(root: HTMLElement, section: string): HTMLElement | null {
  const place = root.querySelector<HTMLElement>(
    `[data-repository-section="${section}"] [data-section-action]`,
  );

  return place?.querySelector<HTMLElement>('button:not(:disabled)') ?? place;
}

/**
 * Keeps the focus on the page while its dialogs close and its sections come and go. A dialog gives it
 * back to the button that opened it, or to the same button of this page when another page asked for
 * it. When that one is gone with what it did, the focus goes to what is there to do next: the action
 * of a merge that stopped, else the branch.
 */
export function usePageFocus(root: RefObject<HTMLDivElement | null>, isMerging: boolean) {
  const opener = useRef<Opener | undefined>(undefined);
  const holder = useRef<HTMLElement | undefined>(undefined);
  const { isOpen: isDetailOpen } = useSecondaryNavigation();
  const isCovered = useWorkspaceLayout().mode === 'stacked' && isDetailOpen;

  // A dialog closes after the render that ended it: what it knew of the page is older.
  const merging = useRef(false);

  const toNext = () => {
    const page = root.current;
    const branch = page?.querySelector<HTMLElement>('[data-branch-line]');
    const next = (merging.current && page ? actionOf(page, 'conflict') : undefined) ?? branch;
    next?.focus();
    holder.current = next ?? undefined;
  };

  // The page is read again after its dialog closed: only then the button goes. Focus that somebody
  // moved meanwhile stays.
  useLayoutEffect(() => {
    const held = holder.current;
    const { activeElement } = document;
    const isStopped = isMerging && !merging.current;
    merging.current = isMerging;
    if (isStopped && held !== undefined && held === activeElement) {
      // The update that was started here is read only now, and it stopped.
      toNext();

      return;
    }

    if (held === undefined || canTake(held)) {
      return;
    }

    if (held.isConnected) {
      // It waits for the page to be read: its place in the heading stays.
      const place = held.closest<HTMLElement>('[data-section-action]');
      if (place && (activeElement === held || activeElement === document.body)) {
        place.focus();
        holder.current = place;
      }

      return;
    }

    holder.current = undefined;
    if (activeElement === document.body || activeElement?.matches('[data-branch-line]')) {
      toNext();
    }
  });

  return {
    onClickCapture: ({ target }: MouseEvent) => {
      const button = target instanceof Element ? target.closest<HTMLElement>('button, a') : null;
      // A dialog is inside the page for React only.
      if (button && root.current?.contains(button)) {
        opener.current = { button, section: sectionOf(button) };
      }
    },
    /** `asked`: the section whose action the dialog is, for one that another page asked for. */
    onCloseAutoFocus: (event: Event, asked?: string) => {
      event.preventDefault();
      // The dialog led to a screen over the page, which has the focus.
      if (isCovered) {
        return;
      }

      const { button, section } = opener.current ?? { section: asked };
      const back =
        button && canTake(button)
          ? button
          : section && root.current
            ? actionOf(root.current, section)
            : undefined;
      if (back) {
        back.focus();
        holder.current = back;
      } else {
        toNext();
      }
    },
  };
}
