import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../../i18n/message';
import { Row, Rows, StatusFact } from '../../../../../shared/dialog-status';
import { ClosingProgress, ExternalLink, useNextAction, useWorkRequest } from '../../../../git';
import { useSpecificationWorkspace } from '../../../../specs/read-model';

/**
 * How far a Close through a pull request got. Once the integration branch has the archive the
 * Specification is closed, which the title of the dialog says, and only the local branch may still be
 * behind.
 */
export function GoingOn({
  specId,
  closing,
}: {
  readonly specId: string;
  readonly closing: SpecificationClosing;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const { checkout, branchChangeRequest } = useSpecificationWorkspace(specId).data ?? {};
  const target = checkout?.integrationBranch?.branch;
  const work = useWorkRequest(specId, branchChangeRequest ?? closing.branchChangeRequest);
  const { kind, line } = useNextAction(specId, closing).next;

  return closing.closedAt === undefined ? (
    <ClosingProgress specId={specId} closing={closing} />
  ) : (
    <div className="grid gap-6">
      <StatusFact
        tone="success"
        title={t('git.next.closing.arrived', { target: target ?? t('git.next.target') })}
        detail={kind === 'main-not-level' && line ? say(line.text) : undefined}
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
