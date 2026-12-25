import type { SpecificationTypeSettings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { Icon } from '@nevo/ui';
import { documentTypeIcon, productIcons } from '../../../shared/product-icons';
import { Named } from '../parts/Named';
import { PageIntro } from '../parts/PageIntro';
import { Section } from '../parts/Section';
import { SettingRow } from '../parts/SettingRow';
import { TargetLink, TargetLinks } from '../parts/TargetLink';
import { DefinitionFile } from '../parts/TechnicalDetails';
import {
  byId,
  startingDocuments,
  titleOf,
  unusableDefinition,
  type Definitions,
} from './definitions';
import { DocumentTypeGlyph } from './DocumentTypeGlyph';
import { Purpose } from './Purpose';
import { WorkflowRow } from './WorkflowRow';

export function SpecificationTypePage({
  type,
  definitions,
}: {
  type: SpecificationTypeSettings;
  definitions: Definitions;
}) {
  const { t } = useTranslation();
  const { documentTypes, taskTypes } = definitions;
  const unusableTaskTypes = (type.taskTypes ?? []).flatMap((id) => {
    const unusable = unusableDefinition(definitions, 'task-types', id);

    return unusable ? [{ id, ...unusable }] : [];
  });
  const usableTaskTypes = type.taskTypes?.filter((id) => byId(taskTypes, id));

  return (
    <>
      <PageIntro
        title={type.title}
        icon={<Icon name={productIcons.specification.item} size="sm" />}
        intro={type.description}
      />
      <Section title={t('settings.types.purpose')}>
        <Purpose useWhen={type.useWhen} instructions={type.instructions} />
      </Section>
      <Section title={t('settings.types.work')}>
        {type.workflow === undefined ? (
          <SettingRow
            label={t('settings.types.workflow')}
            value={t('settings.value.none')}
            muted
            help={t('settings.types.withoutWorkflow')}
          />
        ) : (
          <WorkflowRow id={type.workflow} definitions={definitions} />
        )}
        <SettingRow
          label={t('settings.types.tasks')}
          value={
            usableTaskTypes === undefined ? (
              t('settings.types.everyTaskType')
            ) : usableTaskTypes.length === 0 ? (
              t('settings.value.none')
            ) : (
              <TargetLinks
                places={usableTaskTypes.map((id) => ({
                  place: { page: 'task-types', item: id },
                  title: titleOf(taskTypes, id),
                }))}
              />
            )
          }
        />
        {unusableTaskTypes.map(({ id, reason, path }) => (
          <SettingRow
            key={id}
            label={t('settings.workflows.taskType')}
            value={t(`settings.types.unusableTaskType.${reason}`, { taskType: id })}
            problem="error"
            help={t(`settings.types.unusableTaskTypeHelp.${reason}`, { path })}
          />
        ))}
      </Section>
      <Section title={t('settings.types.documents')}>
        {startingDocuments(type).map((document) => {
          const documentType = byId(documentTypes, document.documentType);
          const title = document.title ?? documentType?.title ?? document.documentType;

          return (
            <SettingRow
              key={document.id}
              label={
                documentType ? (
                  <TargetLink
                    place={{ page: 'document-types', item: documentType.id }}
                    icon={documentTypeIcon(documentType.icon)}
                  >
                    {title}
                  </TargetLink>
                ) : (
                  <Named icon={<DocumentTypeGlyph icon={undefined} />}>{title}</Named>
                )
              }
              value={t(`settings.types.documentUse.${document.selection}`)}
              help={document.instructions}
            />
          );
        })}
        {type.documents.length === 0 ? (
          <SettingRow
            label={t('settings.types.startingDocuments')}
            value={t('settings.value.none')}
            muted
          />
        ) : null}
      </Section>
      <DefinitionFile file={type.file} yaml={type.yaml} />
    </>
  );
}
