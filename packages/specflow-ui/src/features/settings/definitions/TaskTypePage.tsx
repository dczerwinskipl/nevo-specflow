import type { TaskTypeSettings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { Icon } from '@nevo/ui';
import { productIcons } from '../../../shared/product-icons';
import { PageIntro } from '../parts/PageIntro';
import { ScopeLabel } from '../parts/ScopeLabel';
import { Section } from '../parts/Section';
import { DefinitionFile } from '../parts/TechnicalDetails';
import type { Definitions } from './definitions';
import { Purpose } from './Purpose';
import { WorkflowRow } from './WorkflowRow';

export function TaskTypePage({
  type,
  definitions,
}: {
  type: TaskTypeSettings;
  definitions: Definitions;
}) {
  const { t } = useTranslation();

  return (
    <>
      <PageIntro
        title={type.title}
        icon={<Icon name={productIcons.task.item} size="sm" />}
        aside={<ScopeLabel scope="project" />}
        intro={type.description}
      />
      <Section title={t('settings.types.purpose')}>
        <Purpose useWhen={type.useWhen} instructions={type.instructions} />
      </Section>
      <Section title={t('settings.types.work')}>
        <WorkflowRow id={type.workflow} definitions={definitions} />
      </Section>
      <DefinitionFile file={type.file} yaml={type.yaml} />
    </>
  );
}
