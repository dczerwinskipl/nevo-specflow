import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ReadFailed } from '../../../../shared/unreadable/ReadFailed';
import { useSessionArtifacts } from './sessionArtifacts';

/** The list of artifacts could not be read: the same line in Context and on the Artifacts tab. */
export function ArtifactsNotRead({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  const artifacts = useSessionArtifacts();

  return (
    <ReadFailed
      text={t('managedSession.artifacts.listFailed')}
      retrying={artifacts?.reading ?? false}
      onRetry={onRetry}
    />
  );
}

/** Retry goes away once the list is read: what comes in its place (`target`) takes its focus. */
export function useListRetry<Target extends HTMLElement>() {
  const artifacts = useSessionArtifacts();
  const target = useRef<Target>(null);
  const retried = useRef(false);
  const retryList = artifacts?.retry;
  const read = !!artifacts?.items;
  useEffect(() => {
    if (read && retried.current && document.activeElement === document.body) {
      target.current?.focus({ preventScroll: true });
    }

    retried.current = false;
  }, [read]);
  const retry = useCallback(() => {
    retried.current = true;
    retryList?.();
  }, [retryList]);

  return { target, retry };
}
