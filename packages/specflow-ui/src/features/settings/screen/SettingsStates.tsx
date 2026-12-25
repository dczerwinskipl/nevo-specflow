import type { ComponentProps, ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { FileQuestion, Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  AppContent,
  AppWorkspace,
  Button,
  EmptyState,
  Skeleton,
  WorkspaceHeader,
} from '@nevo/ui';
import { isApiError, useApiErrorMessage, type ApiError } from '../../../api';
import type { SettingsListPageId } from '../pages/settingsPages';
import { PageIntro } from '../parts/PageIntro';

/** Settings without a page: one message in the place of the content. */
function SettingsMessage(message: Omit<ComponentProps<typeof EmptyState>, 'variant'>) {
  const { t } = useTranslation();

  return (
    <AppWorkspace scroll="content" fit="bounded">
      <AppWorkspace.Primary header={<WorkspaceHeader title={t('settings.title')} />}>
        <AppContent className="h-full w-full">
          <EmptyState variant="pane" {...message} />
        </AppContent>
      </AppWorkspace.Primary>
    </AppWorkspace>
  );
}

/** Without `settings.view`: the whole surface says so. */
export function SettingsForbidden() {
  const { t } = useTranslation();

  return (
    <SettingsMessage
      icon={Lock}
      title={t('settings.states.forbidden')}
      description={t('settings.states.forbiddenHelp')}
    />
  );
}

/** An address under `/settings` that names no page. */
export function SettingsNotFound() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    <SettingsMessage
      icon={FileQuestion}
      title={t('notFound.title')}
      description={t('notFound.description')}
      actions={
        <Button
          variant="secondary"
          onClick={() => void navigate({ to: '/settings/$page', params: { page: 'general' } })}
        >
          {t('settings.states.toGeneral')}
        </Button>
      }
    />
  );
}

function FailureReason({ error }: { error: ApiError }) {
  return useApiErrorMessage(error).description;
}

/**
 * The read failed, and why; with `stale` the values of the last successful one stay under it, which
 * matters more to the reader than the reason.
 */
export function SettingsReadFailed({
  error,
  stale = false,
  retrying,
  onRetry,
}: {
  error: unknown;
  stale?: boolean;
  retrying: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();

  return (
    <Alert
      role="alert"
      tone="attention"
      title={t(stale ? 'settings.states.refreshFailed' : 'settings.states.loadFailed')}
      actions={
        <Button size="sm" variant="secondary" onClick={onRetry} disabled={retrying}>
          {t(retrying ? 'common.retrying' : 'common.retry')}
        </Button>
      }
    >
      {stale ? (
        t('settings.states.staleHelp')
      ) : isApiError(error) ? (
        <FailureReason error={error} />
      ) : null}
    </Alert>
  );
}

const bar = (className: string) => <Skeleton className={className} />;

function Loading({ children }: { children: ReactNode }) {
  const { t } = useTranslation();

  return (
    <div role="status" aria-label={t('settings.states.loading')}>
      <div aria-hidden="true">{children}</div>
    </div>
  );
}

/** The layout of a page: its title where it is known already, then groups of rows. */
export function SettingsPageSkeleton({ title }: { title?: string }) {
  return (
    <>
      {title === undefined ? null : <PageIntro title={title} />}
      <Loading>
        {title === undefined ? (
          <div className="grid gap-3 pb-2">
            {bar('h-7 w-48')}
            {bar('h-4 w-full max-w-96')}
          </div>
        ) : (
          bar('h-4 w-full max-w-96')
        )}
        {[4, 2].map((rows) => (
          <div key={rows} className="pt-6">
            {bar('h-5 w-40')}
            <div className="mt-3 divide-y divide-divider border-y border-divider">
              {Array.from({ length: rows }, (_, index) => (
                <div
                  key={index}
                  className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-4 py-3.5 @min-[36rem]/settings:grid-cols-[13rem_minmax(0,1fr)]"
                >
                  {bar('h-4 w-24')}
                  {bar('h-4 w-3/5')}
                </div>
              ))}
            </div>
          </div>
        ))}
      </Loading>
    </>
  );
}

/** A list as a page of its own (Narrow). */
export function SettingsListSkeleton({ page }: { page: SettingsListPageId }) {
  const { t } = useTranslation();

  return (
    <>
      <PageIntro title={t(`settings.menu.pages.${page}`)} />
      <Loading>
        <div className="-mx-2">
          <EntryRowsSkeleton />
        </div>
      </Loading>
    </>
  );
}

export function EntryRowsSkeleton() {
  return (
    <div className="grid gap-4 px-2 py-2" aria-hidden="true">
      {[0, 1, 2].map((index) => (
        <div key={index} className="grid gap-2">
          {bar('h-4 w-3/5')}
          {bar('h-3 w-2/5')}
        </div>
      ))}
    </div>
  );
}
