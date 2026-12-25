import type { WorkflowSettings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { Icon } from '@nevo/ui';
import { productIcons } from '../../../shared/product-icons';
import { PageIntro } from '../parts/PageIntro';
import { Section } from '../parts/Section';
import { TargetsRow } from '../parts/TargetsRow';
import { DefinitionFile } from '../parts/TechnicalDetails';
import { workflowUsers, type Definitions } from './definitions';
import { WorkflowSteps } from './WorkflowSteps';

export function WorkflowPage({
  workflow,
  definitions,
}: {
  workflow: WorkflowSettings;
  definitions: Definitions;
}) {
  const { t } = useTranslation();
  const { page, types } = workflowUsers(definitions, workflow);

  return (
    <>
      <PageIntro
        title={workflow.title}
        icon={<Icon name={productIcons.workflowStep} size="sm" />}
        intro={workflow.description}
      />
      <WorkflowSteps workflow={workflow} definitions={definitions} />
      <Section title={t('settings.workflows.usedBy')}>
        <TargetsRow
          label={t(`settings.menu.pages.${page}`)}
          targets={types.map(({ id, title }) => ({ place: { page, item: id }, title }))}
        />
      </Section>
      <DefinitionFile file={workflow.file} yaml={workflow.yaml} />
    </>
  );
}
