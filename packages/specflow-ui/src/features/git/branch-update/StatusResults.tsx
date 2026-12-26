import { Collapsible, Icon, IconButton } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import type { BranchUpdateAbortReport } from './api';
import { PathList } from './paths';
import { Note } from './StatusParts';
import type { BranchStatusView, BranchUpdateEnded } from './statusView';

export function Refused({
  view,
  integration,
}: {
  readonly view: Extract<BranchStatusView, { kind: 'refused' }>;
  readonly integration: string;
}) {
  const { t } = useTranslation();
  const [title, fix, details] =
    view.reason === 'not-configured'
      ? [
          t('git.branchUpdate.notConfigured'),
          t('git.branchUpdate.notConfiguredFix'),
          view.candidates && view.candidates.length > 0
            ? t('git.branchUpdate.candidates', { branches: view.candidates.join(', ') })
            : undefined,
        ]
      : [
          t('git.branchUpdate.missingRef', { integration }),
          t('git.branchUpdate.missingRefFix'),
          undefined,
        ];

  return (
    <div className="grid gap-2" data-branch-status="refused" data-branch-update-refused="">
      <Note tone="attention" title={title}>
        {fix}
      </Note>
      {details ? (
        <div className="pl-6">
          <Collapsible density="inline" className="text-body-sm text-content-secondary">
            <Collapsible.Trigger>{t('git.branchUpdate.details')}</Collapsible.Trigger>
            <Collapsible.Content>
              <p>{details}</p>
            </Collapsible.Content>
          </Collapsible>
        </div>
      ) : null}
    </div>
  );
}

/** What Abort verified, and the files it left (never deleted): only what the Engine checked. */
function Aborted({ report }: { readonly report: BranchUpdateAbortReport }) {
  const { t } = useTranslation();
  const sha = report.operation.head.slice(0, 7);
  const restored = report.headRestored && report.mergeStateCleared;

  return (
    <div className="grid gap-2" data-branch-update-aborted="">
      <Note tone={restored ? 'info' : 'attention'} title={t('git.branchUpdate.aborted')}>
        {restored
          ? t('git.branchUpdate.abortedRestored', { sha })
          : t('git.branchUpdate.abortedNotVerified', { sha })}
      </Note>
      {report.untrackedLeft.length > 0 ? (
        <div className="grid gap-1 text-body-sm text-content-secondary">
          <span>
            {t('git.branchUpdate.abortedUntracked', { count: report.untrackedLeft.length })}
          </span>
          <PathList paths={report.untrackedLeft} />
        </div>
      ) : null}
      {report.modifiedLeft.length > 0 ? (
        <div className="grid gap-1 text-body-sm text-content-secondary">
          <span>
            {t('git.branchUpdate.abortedModified', { count: report.modifiedLeft.length })}
          </span>
          <PathList paths={report.modifiedLeft} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * How the last update ended, above the branch's status as read again: dismissible, so the section
 * goes on with Update branch when the branch is still behind.
 */
export function EndedNote({
  ended,
  integration,
  pushHint,
  onDismiss,
}: {
  readonly ended: BranchUpdateEnded;
  readonly integration: string;
  /** Say to push with Git: only where the screen does not offer it. */
  readonly pushHint: boolean;
  readonly onDismiss: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="flex min-w-0 items-start gap-2" data-branch-update-ended={ended.kind}>
      <div className="grid min-w-0 flex-1 gap-1">
        {ended.kind === 'completed' ? (
          <>
            <p className="flex items-center gap-2 font-medium text-content-primary">
              <Icon name="circle-check" size="sm" className="text-status-success" />
              {t('git.branchUpdate.completed', { integration })}
            </p>
            {pushHint ? (
              <p className="text-body-sm text-content-secondary">
                {t('git.branchUpdate.pushHint')}
              </p>
            ) : null}
          </>
        ) : (
          <Aborted report={ended.report} />
        )}
      </div>
      <IconButton
        icon="close"
        size="sm"
        variant="ghost"
        aria-label={t('git.branchUpdate.dismiss')}
        onClick={onDismiss}
      />
    </div>
  );
}
