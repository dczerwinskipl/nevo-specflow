import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Typography } from '@nevo/ui';
import { DisclosureToggle } from '../../../../shared/actions';
import { PathLine } from './AttemptChanges';

const ARTIFACT_COLLAPSE_LIMIT = 3;

/** Expandable list of artifacts handed over by an attempt, showing the exact total count. */
export function ResultArtifactsList({
  artifacts,
  openDocumentFor,
}: {
  readonly artifacts: readonly string[];
  readonly openDocumentFor?: ((path: string) => (() => void) | undefined) | undefined;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);

  if (artifacts.length === 0) {
    return null;
  }

  const title = `${t('workflowExecution.sessionNotice.result.artifacts')} (${artifacts.length})`;
  const hasOverflow = artifacts.length > ARTIFACT_COLLAPSE_LIMIT;
  const visible =
    expanded || !hasOverflow ? artifacts : artifacts.slice(0, ARTIFACT_COLLAPSE_LIMIT);

  return (
    <section aria-label={title} className="grid min-w-0 gap-1.5">
      <Typography as="h3" variant="section-label">
        {title}
      </Typography>
      <ul className="grid text-body-sm">
        {visible.map((path) => (
          <PathLine key={path} path={path} directory={undefined} onOpen={openDocumentFor?.(path)} />
        ))}
      </ul>
      {hasOverflow ? (
        <DisclosureToggle
          className="w-fit text-body-sm"
          expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded
            ? t('workflowExecution.sessionNotice.result.showFewerArtifacts')
            : t('workflowExecution.sessionNotice.result.showAllArtifacts', {
                count: artifacts.length,
              })}
        </DisclosureToggle>
      ) : null}
    </section>
  );
}
