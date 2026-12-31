import { Branches, DetachedWork } from './sections/Branches';
import { MainBranch } from './sections/MainBranch';
import { OwnCommits } from './sections/OwnCommits';
import { PullRequests } from './sections/PullRequests';
import type { ShownRepository } from './useProjectRepository';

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
  return (
    <div
      className="grid min-w-0 grid-cols-[minmax(0,1fr)]"
      data-repository-page=""
      data-project-repository=""
    >
      <MainBranch page={page} />
      <OwnCommits {...page} />
      <PullRequests page={page} />
      <Branches page={page} isOpen={isOpen} onToggle={onToggle} />
      <DetachedWork {...page} />
    </div>
  );
}
