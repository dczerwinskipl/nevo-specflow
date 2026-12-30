import type { ComponentProps, ReactNode } from 'react';
import { Skeleton, cn } from '@nevo/ui';
import { FilesPill, JumpToFile } from '../jump-to-file/JumpToFile';
import { SKELETON_BAR } from '../loading/skeleton';
import { ViewerHead } from '../toolbar/ViewerHead';
import type { ViewerFrame } from '../viewerFrame';

/** One placeholder of a file header's skeleton, in the viewer's skeleton fill. */
function HeaderBar({ className, ...props }: ComponentProps<typeof Skeleton>) {
  return <Skeleton className={cn(SKELETON_BAR, className)} {...props} />;
}

/**
 * A file header while the manifest is read: the real header's row (its height, inset and border)
 * with a placeholder in each of its columns: chevron, status letter, the folder and the name (two
 * lines under 640 px), the counts, Copy path (from 640 px) and ⋯.
 */
function HeaderSkeleton({ index, narrow }: { readonly index: number; readonly narrow: boolean }) {
  const folder = `${35 + ((index * 23) % 30)}%`;
  const name = `${18 + ((index * 17) % 20)}%`;

  return (
    <div
      className={cn(
        '-mt-px flex min-w-0 items-center gap-2 border-y border-border-subtle bg-workspace-material pr-1.5 pl-3',
        narrow ? 'h-12' : 'h-10',
      )}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2 px-1">
        <span className="flex size-4 shrink-0 items-center justify-center">
          <HeaderBar className="size-3" />
        </span>
        <HeaderBar className="h-3 w-[1ch] shrink-0 font-mono text-body-sm" />
        {narrow ? (
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex h-4 items-center">
              <HeaderBar className="h-2.5" style={{ width: folder }} />
            </span>
            <span className="flex h-5 items-center">
              <HeaderBar className="h-3" style={{ width: name }} />
            </span>
          </span>
        ) : (
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            <HeaderBar className="h-2.5" style={{ width: folder }} />
            <HeaderBar className="h-3" style={{ width: name }} />
          </span>
        )}
      </span>
      <HeaderBar className="h-3 w-10 shrink-0" />
      <span className="flex shrink-0 items-center">
        {narrow ? null : (
          <span className="flex size-8 items-center justify-center">
            <HeaderBar className="size-4" />
          </span>
        )}
        <span className="flex size-8 items-center justify-center">
          <HeaderBar className="h-1.5 w-4" />
        </span>
      </span>
    </div>
  );
}

/**
 * The manifest is on its way: the controls are real but Jump to file (the files pill) and
 * Collapse all are disabled; five file headers' skeletons.
 */
export function LoadingList({
  frame,
  facts,
}: {
  readonly frame: ViewerFrame;
  readonly facts: ReactNode;
}) {
  return (
    <>
      <ViewerHead
        frame={frame}
        facts={facts}
        totals={undefined}
        jump={
          <JumpToFile
            files={undefined}
            currentFile={() => undefined}
            sheet={frame.sheet}
            viewerWidth={frame.width}
            onChoose={() => undefined}
          />
        }
        pill={<FilesPill fileCount={undefined} expanded={false} onOpen={() => undefined} />}
        actions={{ ...frame.toolbar, anyExpanded: true, onToggleAll: undefined }}
      />
      <div aria-hidden="true" data-changes-loading="">
        {Array.from({ length: 5 }, (_, index) => (
          <HeaderSkeleton key={index} index={index} narrow={frame.narrow} />
        ))}
      </div>
    </>
  );
}
