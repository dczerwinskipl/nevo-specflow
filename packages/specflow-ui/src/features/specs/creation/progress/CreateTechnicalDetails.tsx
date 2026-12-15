import { Collapsible, DescriptionList, Typography } from '@nevo/ui';
import { Trans, useTranslation } from 'react-i18next';
import { BranchRef } from '../workspace/BranchRef';
import type { CreatedSpec } from '@nevo/specflow-contracts/specs';
import type { CreateSettingsModel } from './createPageView';
import type { CreateOperationRecord } from './createOperationRecord';

const code = (value: string) => (
  <Typography as="span" variant="code-md" className="wrap-anywhere">
    {value}
  </Typography>
);

/**
 * What only matters when something needs diagnosing or finding on disk, closed by default: where
 * the new workspace folder will be (an absolute path), the specification name slug, the commit the
 * Engine makes (system behaviour, not a choice) and the identifiers to find it by: the branch the
 * reservation made, the Specification and workspace ids, when it started, the code the Runtime
 * recorded and the operation id. It is the quiet end of the page, never part of the progress.
 */
export function CreateTechnicalDetails({
  settings,
  operationId,
  record,
  created,
}: {
  settings: CreateSettingsModel | undefined;
  operationId: string;
  /** What the Runtime's operation list records about this Create. */
  record?: CreateOperationRecord | undefined;
  created?: CreatedSpec | undefined;
}) {
  const { t, i18n } = useTranslation();
  const specId = created?.specId ?? record?.specId;
  const workspaceId = created?.workspaceId ?? record?.workspaceId;
  const startedAt = record?.startedAt ? new Date(record.startedAt) : undefined;
  const started =
    startedAt && !Number.isNaN(startedAt.getTime())
      ? new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'medium' }).format(
          startedAt,
        )
      : undefined;
  // The branch the Engine commits the scaffold to: the new branch, or the workspace's own.
  const commitBranch =
    settings?.commit === true
      ? settings.place === 'new'
        ? settings.branch
        : settings.workspace?.branch
      : undefined;

  return (
    <Collapsible className="-ml-control-padding-compact">
      <Collapsible.Trigger>{t('create.page.details.title')}</Collapsible.Trigger>
      <Collapsible.Content>
        <DescriptionList className="ml-control-padding-compact pb-2">
          {/* The configuration names the branch when the form saved it; else it is found here. */}
          {record?.branch && !settings?.branch && (
            <DescriptionList.Item>
              <DescriptionList.Term>{t('create.operation.detail.branch')}</DescriptionList.Term>
              <DescriptionList.Detail>
                <BranchRef name={record.branch} />
              </DescriptionList.Detail>
            </DescriptionList.Item>
          )}
          {settings?.folder && (
            <DescriptionList.Item>
              <DescriptionList.Term>{t('create.workspace.fact.folder')}</DescriptionList.Term>
              <DescriptionList.Detail>{code(settings.folder)}</DescriptionList.Detail>
            </DescriptionList.Item>
          )}
          {commitBranch && (
            <DescriptionList.Item>
              <DescriptionList.Term>{t('create.workspace.fact.commit')}</DescriptionList.Term>
              <DescriptionList.Detail>
                <Trans
                  i18nKey="create.page.settings.committedTo"
                  components={{ branch: <BranchRef name={commitBranch} /> }}
                />
              </DescriptionList.Detail>
            </DescriptionList.Item>
          )}
          {settings?.slug && (
            <DescriptionList.Item>
              <DescriptionList.Term>{t('create.page.settings.slug')}</DescriptionList.Term>
              <DescriptionList.Detail>{code(settings.slug)}</DescriptionList.Detail>
            </DescriptionList.Item>
          )}
          {specId && (
            <DescriptionList.Item>
              <DescriptionList.Term>
                {t('create.operation.detail.specificationId')}
              </DescriptionList.Term>
              <DescriptionList.Detail>{code(specId)}</DescriptionList.Detail>
            </DescriptionList.Item>
          )}
          {workspaceId && (
            <DescriptionList.Item>
              <DescriptionList.Term>
                {t('create.operation.detail.workspaceId')}
              </DescriptionList.Term>
              <DescriptionList.Detail>{code(workspaceId)}</DescriptionList.Detail>
            </DescriptionList.Item>
          )}
          {started && (
            <DescriptionList.Item>
              <DescriptionList.Term>{t('create.operation.detail.started')}</DescriptionList.Term>
              <DescriptionList.Detail>{started}</DescriptionList.Detail>
            </DescriptionList.Item>
          )}
          {record?.code && (
            <DescriptionList.Item>
              <DescriptionList.Term>{t('create.operation.detail.code')}</DescriptionList.Term>
              <DescriptionList.Detail>{code(record.code)}</DescriptionList.Detail>
            </DescriptionList.Item>
          )}
          <DescriptionList.Item>
            <DescriptionList.Term>{t('create.operation.detail.operation')}</DescriptionList.Term>
            <DescriptionList.Detail>{code(operationId)}</DescriptionList.Detail>
          </DescriptionList.Item>
        </DescriptionList>
      </Collapsible.Content>
    </Collapsible>
  );
}
