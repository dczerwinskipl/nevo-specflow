import { MoveCommitsDialog } from './move/MoveCommitsDialog';
import { useMoveCommits } from './move/useMoveCommits';
import { Branches, DetachedWork } from './sections/Branches';
import { MainBranch } from './sections/MainBranch';
import { OwnCommits } from './sections/OwnCommits';
import { PullRequests } from './sections/PullRequests';
import type { ShownRepository } from './useProjectRepository';

/** The button that opened the dialog, what stands in its place, or the page when the section is gone. */
function focusAfterMove(): void {
  const page = document.querySelector('[data-project-repository]');
  for (const next of [
    '[data-move-commits]',
    '[data-repository-section="project-own-commits"] [data-section-action]',
    '[data-branch-line]',
  ]) {
    const found = page?.querySelector<HTMLElement>(next);
    if (found) {
      found.focus();

      return;
    }
  }
}

/** The project's integration branch, its open pull requests, and the work that is only here. */
export function ProjectRepositoryPage({
  page,
  isOpen,
  onToggle,
}: {
  readonly page: ShownRepository;
  /** All branches with commits that are nowhere else are listed, not only the newest. */
  readonly isOpen: boolean;
  readonly onToggle: () => void;
}) {
  const move = useMoveCommits({ onMoved: page.onIntegrationMoved });
  const { remote } = page.repository;
  const { data: host } = page.host;

  return (
    <div
      className="grid min-w-0 grid-cols-[minmax(0,1fr)]"
      data-repository-page=""
      data-project-repository=""
    >
      <MainBranch page={page} />
      <OwnCommits page={page} move={move} />
      <PullRequests page={page} />
      <Branches page={page} isOpen={isOpen} onToggle={onToggle} />
      <DetachedWork {...page} />
      {remote ? (
        <MoveCommitsDialog
          move={move}
          remote={remote.name}
          host={host?.status === 'available' ? host.provider.id : undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            focusAfterMove();
          }}
        />
      ) : null}
    </div>
  );
}
