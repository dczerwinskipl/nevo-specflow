import { useState, type ReactNode } from 'react';
import { useMessage, type Message } from '../../../i18n/message';
import { DisclosureToggle, TextAction } from '../../../shared/actions';
import type { BranchCommit } from '../branch-update/api';
import { CommitLines } from '../branch-update/CommitLines';
import { PathList } from '../branch-update/paths';
import { isFolded, SHOWN } from '../repository/model/lists';
import { FEWER_CHECKS, LEFT_OUT, moreChecksText, moreLeftOutText } from './pageTexts';

/** Longer lists are read on the Branch page, which has a search. */
const LISTED = 20;

/** The two lists of the Branch page that a dialog leads to. */
export type OutsideList = 'unpushed' | 'uncommitted';

export interface OutsideLists {
  /** `first`: as many as were read. */
  readonly commits?: { readonly total: number; readonly first: readonly BranchCommit[] };
  readonly files?: { readonly total: number; readonly paths: readonly string[] };
}

/** Whether there is anything to list, or a way to commits that were not read here. */
export const hasLists = ({ commits, files }: OutsideLists, canOpen: boolean): boolean =>
  (commits?.first.length ?? 0) + (files?.paths.length ?? 0) > 0 ||
  (canOpen && commits !== undefined && commits.total > 0);

function ShortList<T>({
  title,
  isNamed,
  total,
  items,
  children,
  onOpen,
}: {
  readonly title: Message;
  /** The line that opens it names it already. */
  readonly isNamed: boolean;
  readonly total: number;
  readonly items: readonly T[];
  readonly children: (items: readonly T[]) => ReactNode;
  readonly onOpen: (() => void) | undefined;
}) {
  const say = useMessage();
  const [isWhole, setWhole] = useState(false);
  const listed = items.slice(0, LISTED);
  const folds = isFolded(listed.length);
  const isShort = folds && !isWhole;
  const more = total - listed.length;
  const way = onOpen ? (
    <TextAction chevron="navigate" onClick={onOpen}>
      {say(LEFT_OUT.open)}
    </TextAction>
  ) : null;
  // They could not be read here: how many there are, and where they are.
  if (listed.length === 0) {
    return (
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
        <span>
          {say(title)}: {total}
        </span>
        {way}
      </div>
    );
  }

  return (
    <div className="grid min-w-0 justify-items-start gap-1">
      {isNamed ? null : <div>{say(title)}</div>}
      {children(isShort ? listed.slice(0, SHOWN) : listed)}
      {!isShort && more > 0 ? (
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
          <span>{say(moreLeftOutText(more))}</span>
          {way}
        </div>
      ) : null}
      {folds ? (
        <DisclosureToggle expanded={isWhole} onClick={() => setWhole(!isWhole)}>
          {say(isWhole ? FEWER_CHECKS : moreChecksText(listed.length - SHOWN, false))}
        </DisclosureToggle>
      ) : null}
    </div>
  );
}

/**
 * The commits and the files that a dialog of a pull request speaks of, behind its disclosure: the
 * first five, then up to twenty, then how many more there are and the way to all of them.
 */
export function LeftOutList({
  commits,
  files,
  onOpen,
}: OutsideLists & {
  /** Absent where the list cannot be opened. */
  readonly onOpen: ((list: OutsideList) => void) | undefined;
}) {
  const hasCommits = commits !== undefined && commits.total > 0;
  const hasFiles = files !== undefined && files.total > 0;
  const isOne = !hasCommits || !hasFiles;

  return (
    <div className="grid min-w-0 gap-4">
      {hasCommits ? (
        <ShortList
          title={LEFT_OUT.commits}
          isNamed={isOne}
          total={commits.total}
          items={commits.first}
          onOpen={onOpen && (() => onOpen('unpushed'))}
        >
          {(shown) => <CommitLines commits={shown} />}
        </ShortList>
      ) : null}
      {hasFiles ? (
        <ShortList
          title={LEFT_OUT.files}
          isNamed={isOne}
          total={files.total}
          items={files.paths}
          // Whoever may not see their names here may not see them on that page either.
          onOpen={onOpen && files.paths.length > 0 ? () => onOpen('uncommitted') : undefined}
        >
          {(shown) => <PathList paths={shown} />}
        </ShortList>
      ) : null}
    </div>
  );
}
