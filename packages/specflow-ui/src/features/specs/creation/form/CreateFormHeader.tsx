import type { ReactNode, Ref } from 'react';
import { Typography } from '@nevo/ui';

/**
 * The top of a Create form, shared by both flows: the page heading, which takes focus once the form
 * is shown (not repeated visually: the workspace title says it), then the way back and the way to
 * start. The heading comes first, so Tab from it reaches them.
 */
export function CreateFormHeader({
  lead,
  heading,
  headingRef,
}: {
  lead: ReactNode;
  heading: string;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  return (
    <header className="grid gap-2">
      <Typography
        as="h1"
        variant="title-lg"
        ref={headingRef}
        tabIndex={-1}
        className="sr-only outline-none"
      >
        {heading}
      </Typography>
      {lead}
    </header>
  );
}
