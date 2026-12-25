import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Spinner, cn } from '@nevo/ui';
import { TextAction } from '../../../../shared/actions/TextAction';
import { useSessionArtifacts } from './sessionArtifacts';

/** What could not be read, in one muted line with Retry. It stays until a read succeeds. */
export function ReadFailed({
  text,
  retrying,
  onRetry,
}: {
  text: string;
  retrying?: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();

  return (
    <p className="py-1 text-body-sm text-content-muted">
      {text}{' '}
      {/* The spinner stands on the word: the line keeps its length, and the button its focus. */}
      <span className="relative inline-block">
        <TextAction
          className={cn('text-body-sm', retrying && 'text-transparent hover:text-transparent')}
          onClick={onRetry}
        >
          {t('common.retry')}
        </TextAction>
        {retrying && (
          <Spinner
            size="sm"
            label={t('common.loading')}
            className="pointer-events-none absolute inset-0"
          />
        )}
      </span>
    </p>
  );
}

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
