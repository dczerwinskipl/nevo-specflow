import { useRouter } from '@tanstack/react-router';
import { useSecondaryNavigation, useWorkspaceCapabilities } from '@nevo/ui';
import { useOpenSession } from '../agent/useOpenSession';
import type { WorkflowSubjectRef } from '../api';
import { goToHeading } from '../goToHeading';
import { SPECIFICATION_NOW_HEADING } from '../specification/SpecificationWorkflow';
import { TASK_NOW_HEADING } from '../TaskNow';
import type { FindingsWay } from './findingsModel';

/**
 * Runs after a closing menu or Secondary gave the focus back to its opener: the workspace tries
 * that for up to four frames, and the target takes the focus last.
 */
function afterFocusReturn(run: () => void, frames = 5) {
  requestAnimationFrame(() => (frames > 1 ? afterFocusReturn(run, frames - 1) : run()));
}

/** Focuses the commit's retry where it is offered, else the commit's note. */
function goToCommit(): boolean {
  const note = document.querySelector<HTMLElement>(
    '[data-now-attempt-commit="failed"], [data-now-attempt-commit="pending"]',
  );
  const target =
    note?.querySelector<HTMLElement>('[data-attempt-commit-retry]:not(:disabled)') ?? note;
  if (!target) {
    return false;
  }

  target.scrollIntoView({ block: 'center' });
  if (target === note) {
    target.tabIndex = -1;
  }

  target.focus({ preventScroll: true });

  return true;
}

/**
 * Leads from the findings to where their state is dealt with. A target on the same screen (Now
 * beside or under the Secondary) is scrolled to and focused; any other is opened. Undefined where
 * the way leads nowhere: only the sentence stays.
 */
export function useFindingsWay(subject: WorkflowSubjectRef) {
  const router = useRouter({ warn: false });
  const openSession = useOpenSession();
  const { close } = useSecondaryNavigation();
  const { supportsSplit } = useWorkspaceCapabilities();

  return (way: FindingsWay | undefined): (() => void) | undefined => {
    if (!way || !router || !openSession) {
      return undefined;
    }

    if (way.kind === 'session') {
      return () => openSession(way.sessionId);
    }

    const { specId, taskId } = 'subject' in way ? way.subject : subject;
    const heading = taskId === undefined ? SPECIFICATION_NOW_HEADING : TASK_NOW_HEADING;

    return () => {
      // A Specification's Overview has its own Now, a Task page the Now of the Task it shows.
      const here =
        specId === subject.specId &&
        (taskId === undefined || taskId === subject.taskId) &&
        document.getElementById(heading);
      if (here) {
        const focus = () => {
          if (way.kind !== 'commit' || !goToCommit()) {
            goToHeading(heading);
          }
        };

        // Without a split the findings cover the screen they were opened from.
        void (supportsSplit ? Promise.resolve(true) : close()).then(
          (shown) => shown && afterFocusReturn(focus),
        );

        return;
      }

      const target = { search: { collection: 'current' as const }, hash: heading };
      void (taskId === undefined
        ? router.navigate({ to: '/specs/$specId', params: { specId }, ...target })
        : router.navigate({
            to: '/specs/$specId/tasks/$taskId',
            params: { specId, taskId },
            ...target,
          }));
    };
  };
}
