import type { ReactNode } from 'react';
import { Collapsible } from '@nevo/ui';

/**
 * What a status or a dialog says on request: files, an explanation, what Git printed. Closed at
 * first, a quiet line of text; `details` of an `InlineNote`, or a line of its own.
 */
export function Details({
  label,
  children,
}: {
  readonly label: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <Collapsible density="inline" className="text-body-sm text-content-secondary">
        {/* 28 px on touch without moving a line: it starts where the action above it ends. */}
        <Collapsible.Trigger className="pointer-coarse:-mt-1 pointer-coarse:pt-1 pointer-coarse:-mb-2 pointer-coarse:pb-2">
          {label}
        </Collapsible.Trigger>
        <Collapsible.Content>{children}</Collapsible.Content>
      </Collapsible>
    </div>
  );
}
