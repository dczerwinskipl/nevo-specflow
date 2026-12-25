import type { WorkflowSettings, WorkflowStepSettings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { Icon } from '@nevo/ui';
import { productIcons } from '../../../shared/product-icons';
import { Named } from '../parts/Named';
import { PageIntro } from '../parts/PageIntro';
import { ScopeLabel } from '../parts/ScopeLabel';
import { Section } from '../parts/Section';
import { SettingRow } from '../parts/SettingRow';
import { DefinitionFile } from '../parts/TechnicalDetails';
import { unusableDefinition, workflowUsers, type Definitions } from './definitions';

/** One step: its place in the workflow, who does it and what it is for. */
function StepRow({
  step,
  position,
  definitions,
}: {
  step: WorkflowStepSettings;
  position: number;
  definitions: Definitions;
}) {
  const { t } = useTranslation();
  const { role, executors, kind } = step;
  const person = executors.includes('human');
  const unusable = role && unusableDefinition(definitions, 'agent-roles', role.id);
  const agent = executors.includes('agent')
    ? (role?.title ?? t('settings.workflows.anyAgent'))
    : undefined;

  return (
    <SettingRow
      as="li"
      prose
      label={
        <Named icon={<span className="min-w-5 tabular-nums">{position}.</span>}>{step.title}</Named>
      }
      problem={unusable ? 'error' : undefined}
      value={
        kind === 'wait-for-tasks'
          ? t('settings.workflows.waitsForTasks')
          : unusable
            ? t(`settings.workflows.unusableRole.${unusable.reason}`, { role: role.id })
            : agent === undefined
              ? t('settings.workflows.person')
              : person
                ? t('settings.workflows.agentOrByHand', { role: agent })
                : agent
      }
      help={
        <>
          {step.purpose ? <div>{step.purpose}</div> : null}
          {unusable ? (
            <div>
              {t(`settings.workflows.unusableRoleHelp.${unusable.reason}`, { path: unusable.path })}
            </div>
          ) : null}
        </>
      }
      opens={role && !unusable ? { page: 'agent-roles', item: role.id } : undefined}
    />
  );
}

export function WorkflowPage({
  workflow,
  definitions,
}: {
  workflow: WorkflowSettings;
  definitions: Definitions;
}) {
  const { t } = useTranslation();
  const users = workflowUsers(definitions, workflow);
  const unused = users.specificationTypes.length + users.taskTypes.length === 0;

  return (
    <>
      <PageIntro
        title={workflow.title}
        icon={<Icon name={productIcons.workflowStep} size="sm" />}
        aside={<ScopeLabel scope="project" />}
        intro={workflow.description}
      />
      <Section
        as="ol"
        title={t('settings.workflows.steps')}
        text={t('settings.workflows.stepsText')}
      >
        {workflow.steps.map((step, index) => (
          <StepRow key={step.id} step={step} position={index + 1} definitions={definitions} />
        ))}
      </Section>
      <Section title={t('settings.workflows.usedBy')}>
        {users.specificationTypes.map((type) => (
          <SettingRow
            key={type.id}
            label={t('settings.workflows.specificationType')}
            value={type.title}
            opens={{ page: 'specification-types', item: type.id }}
          />
        ))}
        {users.taskTypes.map((type) => (
          <SettingRow
            key={type.id}
            label={t('settings.workflows.taskType')}
            value={type.title}
            opens={{ page: 'task-types', item: type.id }}
          />
        ))}
        {unused ? (
          <SettingRow
            label={t('settings.workflows.types')}
            value={t('settings.value.none')}
            muted
            help={t('settings.workflows.unused')}
          />
        ) : null}
      </Section>
      <DefinitionFile file={workflow.file} yaml={workflow.yaml} />
    </>
  );
}
