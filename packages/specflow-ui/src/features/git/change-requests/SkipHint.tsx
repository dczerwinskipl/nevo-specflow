import { IconButton } from '@nevo/ui';
import type { ChangeRequestDetails } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useWorkspaces } from '../../workspaces/read-model';
import { duration } from './changeRequestView';
import { RowDisclosure } from './RowDisclosure';
import { useSkipHintDismissal } from './skipHintPreference';

type Hint = NonNullable<Extract<ChangeRequestDetails, { status: 'available' }>['skipHint']>;

/** A required check a path filter leaves out never reports, so its job needs a condition. */
const JOB_CONDITION = `jobs:
  test:
    needs: changes
    if: needs.changes.outputs.code == 'true'`;
const PATH_FILTER = `on:
  pull_request:
    paths-ignore: ['specs/**']`;

/** CI ran for long for a change of specs/ alone. Dismissed once, it is gone for the project. */
export function SkipHint({ hint }: { readonly hint: Hint }) {
  const { t, i18n } = useTranslation();
  const projectId = useWorkspaces().data?.projectFolderId;
  const { dismissed, dismiss } = useSkipHintDismissal(projectId);
  // Until the project is known, whether it was dismissed there is not known either.
  if (projectId === undefined || dismissed) {
    return null;
  }

  return (
    // The rows are taller than their one line: they give the difference back to the page's rhythm.
    <div
      className="-my-2 flex min-w-0 items-start gap-2 pointer-coarse:-my-3.5"
      data-ci-skip-hint=""
    >
      <div className="min-w-0 flex-1">
        <RowDisclosure
          row={
            <span className="min-w-0">
              {t('git.changeRequests.skipHint.text', {
                duration: duration(hint.seconds, i18n.language),
              })}
            </span>
          }
          chevron="start"
          className="text-body-sm text-content-secondary"
        >
          <div className="grid min-w-0 gap-1 pb-2 pl-5.5 text-body-sm pointer-coarse:pb-4 text-content-secondary">
            <p>
              {t(
                hint.required
                  ? 'git.changeRequests.skipHint.required'
                  : 'git.changeRequests.skipHint.optional',
              )}
            </p>
            <pre
              lang="en"
              className="m-0 font-mono whitespace-pre-wrap text-content-primary [overflow-wrap:anywhere]"
            >
              {`# ${hint.file}\n${hint.required ? JOB_CONDITION : PATH_FILTER}`}
            </pre>
          </div>
        </RowDisclosure>
      </div>
      <span className="-mr-2 flex h-9 shrink-0 items-center pointer-coarse:-mr-3 pointer-coarse:h-11">
        <IconButton
          icon="close"
          size="sm"
          variant="ghost"
          aria-label={t('git.branchUpdate.dismiss')}
          onClick={dismiss}
        />
      </span>
    </div>
  );
}
