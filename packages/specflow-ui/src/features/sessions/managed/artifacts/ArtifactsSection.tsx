import { useTranslation } from 'react-i18next';
import { Icon, InformationList } from '@nevo/ui';
import type { OpenSecondaryStack } from '../../extensions/sessionWorkflowNotices';
import { ContextSection } from '../context/ContextSectionFrame';
import { ArtifactRow } from './ArtifactRow';
import { useOpenArtifact } from './artifactsStack';
import { ArtifactsNotRead, useListRetry } from './ArtifactsNotRead';
import { useSessionArtifacts } from './sessionArtifacts';

const newest = 3;

/**
 * Context's three newest artifacts. The heading opens all of them, and says how many there are once
 * some are not shown here. Absent while there is nothing.
 */
export function ArtifactsSection({ openStack }: { openStack?: OpenSecondaryStack | undefined }) {
  const { t } = useTranslation();
  const artifacts = useSessionArtifacts();
  const open = useOpenArtifact(openStack);
  const { target, retry } = useListRetry<HTMLButtonElement>();
  if (artifacts?.failed) {
    return (
      <ContextSection title={t('managedSession.artifacts.title')}>
        <ArtifactsNotRead onRetry={retry} />
      </ContextSection>
    );
  }

  const items = artifacts?.items ?? [];
  if (items.length === 0) {
    return null;
  }

  return (
    <ContextSection
      title={
        <button
          ref={target}
          type="button"
          data-focus-ring="delegated"
          // The surface reaches out as the rows' does; the target grows only downwards on touch.
          className="relative flex w-full cursor-pointer items-center gap-1.5 text-left uppercase outline-none before:absolute before:-inset-x-2 before:-inset-y-1 before:rounded-control before:content-[''] hover:before:bg-surface-hover focus-visible:before:outline-2 focus-visible:before:outline-focus-ring after:absolute after:inset-x-0 after:bottom-[-0.25rem] after:h-[max(100%,var(--target-size))] after:content-['']"
          onClick={open.list}
        >
          <span className="relative">{t('managedSession.artifacts.title')}</span>
          {items.length > newest && (
            <span className="relative font-normal tabular-nums text-content-muted">
              {items.length}
            </span>
          )}
          <Icon
            name="chevron-right"
            size="sm"
            aria-hidden="true"
            className="relative ml-auto text-content-muted"
          />
        </button>
      }
    >
      <InformationList>
        {items.slice(0, newest).map((artifact) => (
          <ArtifactRow
            key={artifact.artifactId}
            artifact={artifact}
            onOpen={() => open.artifact(artifact)}
          />
        ))}
      </InformationList>
    </ContextSection>
  );
}
