import { DescriptionList, Icon } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../../shared/actions';
import { WorkspaceSection } from '../../../../shared/workspace-section';
import {
  ExternalLink,
  MergedPullRequestLinks,
  useMergedPullRequests,
  useWorkRequest,
} from '../../../git';
import type { SpecificationWorkSectionContext } from '../../../specs';
import { formatWhen } from '../../execution/presentation';
import { useSpecificationWorkflow } from '../../execution/specification/SpecificationWorkflow';

/**
 * The Overview's Details (spec §5.5, Secondary, last): the technical metadata a person rarely needs
 * first: the workflow the Specification runs (its title, which opens the Workflow inspector, and
 * its pinned revision, from the Specification projection) and the Specification's key. Of one that was
 * closed first since when, the merged pull requests with its work, the one that the Close found open,
 * and the one with its archive. Nothing without any of them.
 */
export function SpecificationDetailsSection({
  specId,
  data,
  actions,
}: SpecificationWorkSectionContext) {
  const { t, i18n } = useTranslation();
  const workflow = useSpecificationWorkflow()?.projection?.workflow;
  // While its last steps go on, the closing itself says it.
  const closedAt = data.closedAt ?? data.closing?.closedAt;
  const archive =
    data.archiveChangeRequest ??
    (data.closing?.closedAt === undefined ? undefined : data.closing.changeRequest);
  // While there is a checkout the Branch block has them.
  const merged = useMergedPullRequests(specId, {
    enabled: closedAt !== undefined && data.hasCheckout !== true,
  });
  const work = useWorkRequest(
    specId,
    closedAt === undefined
      ? undefined
      : (data.branchChangeRequest ?? data.closing?.branchChangeRequest),
  );
  if (!workflow && !data.key && closedAt === undefined) {
    return null;
  }

  return (
    <WorkspaceSection aria-labelledby="details-heading" data-overview-details="">
      <WorkspaceSection.Header
        id="details-heading"
        headingTag="h2"
        title={t('specification.details.title')}
        icon="info"
      />
      <DescriptionList>
        {closedAt === undefined ? null : (
          <DescriptionList.Item>
            <DescriptionList.Term>{t('specification.details.closed')}</DescriptionList.Term>
            <DescriptionList.Detail emphasis="secondary">
              <time dateTime={closedAt}>{formatWhen(t, closedAt, i18n.language)}</time>
            </DescriptionList.Detail>
          </DescriptionList.Item>
        )}
        {merged ? (
          <DescriptionList.Item>
            <DescriptionList.Term>
              {t(`specification.details.merged.${merged.provider.term}`, {
                count: merged.merged.length,
              })}
            </DescriptionList.Term>
            <DescriptionList.Detail>
              <MergedPullRequestLinks specId={specId} merged={merged.merged} />
            </DescriptionList.Detail>
          </DescriptionList.Item>
        ) : null}
        {work ? (
          <DescriptionList.Item data-work-request={work.outcome}>
            <DescriptionList.Term>{t('specification.details.workRequest')}</DescriptionList.Term>
            <DescriptionList.Detail>
              <ExternalLink href={work.url} about={t('specification.details.workRequest')}>
                {`#${work.number}`}
              </ExternalLink>
              <span className="flex min-w-0 gap-1.5 text-body-sm text-content-secondary">
                {work.outcome === 'new-commits' ? (
                  <Icon
                    name="triangle-alert"
                    size="sm"
                    aria-hidden="true"
                    className="h-[1lh] shrink-0 text-status-attention"
                  />
                ) : null}
                {t(`specification.details.requestOutcome.${work.outcome}`)}
              </span>
            </DescriptionList.Detail>
          </DescriptionList.Item>
        ) : null}
        {archive ? (
          <DescriptionList.Item>
            <DescriptionList.Term>{t('specification.details.archive')}</DescriptionList.Term>
            <DescriptionList.Detail>
              <ExternalLink href={archive.url} about={t('specification.details.archive')}>
                {`#${archive.number}`}
              </ExternalLink>
            </DescriptionList.Detail>
          </DescriptionList.Item>
        ) : null}
        {workflow ? (
          <>
            <DescriptionList.Item>
              <DescriptionList.Term>{t('specification.details.workflow')}</DescriptionList.Term>
              <DescriptionList.Detail>
                <TextAction
                  chevron="navigate"
                  className="[overflow-wrap:anywhere]"
                  onClick={actions.openWorkflow}
                  data-overview-details-workflow=""
                >
                  {workflow.title}
                </TextAction>
              </DescriptionList.Detail>
            </DescriptionList.Item>
            <DescriptionList.Item>
              <DescriptionList.Term>{t('specification.details.revision')}</DescriptionList.Term>
              <DescriptionList.Detail emphasis="secondary">
                {t('specification.details.revisionValue', {
                  version: workflow.version,
                  revision: workflow.revision,
                })}
              </DescriptionList.Detail>
            </DescriptionList.Item>
          </>
        ) : null}
        {data.key ? (
          <DescriptionList.Item>
            <DescriptionList.Term>{t('specification.details.key')}</DescriptionList.Term>
            <DescriptionList.Detail emphasis="secondary">{data.key}</DescriptionList.Detail>
          </DescriptionList.Item>
        ) : null}
      </DescriptionList>
    </WorkspaceSection>
  );
}
