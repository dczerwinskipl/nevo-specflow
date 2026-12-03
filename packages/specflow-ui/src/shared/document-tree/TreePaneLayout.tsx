import type { ReactNode, Ref } from 'react';
import { ScrollArea, cn, type ScrollAreaDirection } from '@nevo/ui';
import { treeBlockClassName } from './treePane';

/** One tree pane: a transparent fixed header above one scrolling list, with native edge indicators. */
export function TreePane({
  header,
  children,
  viewportRef,
  direction = 'vertical',
}: {
  header?: ReactNode;
  children: ReactNode;
  viewportRef?: Ref<HTMLDivElement>;
  direction?: ScrollAreaDirection;
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-tree-pane>
      <div className="shrink-0">{header}</div>
      <ScrollArea
        direction={direction}
        className="min-h-0 flex-1"
        contentClassName={cn(treeBlockClassName, 'pb-2', !header && 'pt-2')}
        viewportRef={viewportRef}
        tabIndex={-1}
      >
        {children}
      </ScrollArea>
    </div>
  );
}
