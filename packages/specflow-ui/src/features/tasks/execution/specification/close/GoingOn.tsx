import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../../i18n/message';
import { Row, Rows, StatusFact } from '../../../../../shared/dialog-status';
import {
  ClosingProgress,
  ExternalLink,
  isClosingStopped,
  useNextAction,
  useWorkRequest,
} from '../../../../git';
import { useNow } from '../../../../../shared/operations/panel/relativeTime';
import { useSpecificationWorkspace } from '../../../../specs/read-model';

/**
 * How far a Close through a pull request got. Once the integration branch has the archive the
 * Specification is closed, which the title of the dialog says. Then it is said what SpecFlow still does,
 * such as removing the worktree, or what stopped that, and the success only when nothing is left.
 */
export function GoingOn({
  specId,
  closing,
  isAccepted,
  isOver = false,
}: {
  readonly specId: string;
  readonly closing: SpecificationClosing;
  /** The Runtime has it, and goes on with it also without the dialog. */
  readonly isAccepted: boolean;
  /** Nothing of it is left to do. */
  readonly isOver?: boolean;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const { checkout, branchChangeRequest } = useSpecificationWorkspace(specId).data ?? {};
  const target = checkout?.integrationBranch?.branch;
  const work = useWorkRequest(specId, branchChangeRequest ?? closing.branchChangeRequest);
  const { line } = useNextAction(specId, closing).next;
  const isStopped = isClosingStopped(closing, now);

  const arrived = t('git.next.closing.arrived', { target: target ?? t('git.next.target') });
  const left = isOver || !line ? undefined : say(line.text);

  const goesOnAlone = isAccepted && !closing.cancelling && !isStopped;

  // One live region for all of it: it changes by itself while the dialog is open.
  return closing.closedAt === undefined ? (
    <div className="grid gap-2" aria-live="polite">
      <ClosingProgress specId={specId} closing={closing} />
      {goesOnAlone ? (
        <p className="text-body-sm text-content-muted">{t('git.next.closing.goesOnAlone')}</p>
      ) : null}
    </div>
  ) : (
    <div className="grid gap-6" aria-live="polite">
      <StatusFact
        silent
        tone={left === undefined ? 'success' : isStopped ? 'attention' : 'busy'}
        title={left ?? arrived}
        detail={left === undefined ? undefined : arrived}
      />
      {work && work.outcome !== 'closed' ? (
        <Rows>
          <Row
            attention={work.outcome === 'new-commits'}
            name={t(`git.next.leftOpen.${work.outcome}`, { number: work.number })}
            link={
              <ExternalLink href={work.url} about={`#${work.number}`}>
                {t('git.page.action.openPull')}
              </ExternalLink>
            }
          />
        </Rows>
      ) : null}
    </div>
  );
}
