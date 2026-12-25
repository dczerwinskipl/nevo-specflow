import type { SpecificationTypeSettings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { Icon } from '@nevo/ui';
import { productIcons } from '../../../shared/product-icons';
import { Named } from '../parts/Named';
import { PageIntro } from '../parts/PageIntro';
import { ScopeLabel } from '../parts/ScopeLabel';
import { Section } from '../parts/Section';
import { SettingRow } from '../parts/SettingRow';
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
        aside={<ScopeLabel scope="project" />}
        intro={type.description}
      />
      <Section title={t('settings.types.purpose')}>
        <Purpose useWhen={type.useWhen} instructions={type.instructions} />
      </Section>
      <Section title={t('settings.types.documents')}>
        {startingDocuments(type).map((document) => {
          const documentType = byId(documentTypes, document.documentType);

          return (
            <SettingRow
              key={document.id}
              label={
                <Named icon={<DocumentTypeGlyph icon={documentType?.icon} />}>
                  {document.title ?? documentType?.title ?? document.documentType}
                </Named>
              }
              value={t(`settings.types.documentUse.${document.selection}`)}
              help={document.instructions}
              opens={
                documentType ? { page: 'document-types', item: document.documentType } : undefined
              }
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
            usableTaskTypes === undefined
              ? t('settings.types.everyTaskType')
              : usableTaskTypes.map((id) => titleOf(taskTypes, id)).join(', ') ||
                t('settings.value.none')
          }
          opens={{ page: 'task-types' }}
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
      <DefinitionFile file={type.file} yaml={type.yaml} />
    </>
  );
}
