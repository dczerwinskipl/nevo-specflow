import type { ReactNode } from 'react';
import type { WorkflowSettings, WorkflowStepSettings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { Icon, type IconGlyph } from '@nevo/ui';
import { productIcons } from '../../../shared/product-icons';
import { ProblemMark } from '../parts/ProblemMark';
import { Section } from '../parts/Section';
import { TargetLink } from '../parts/TargetLink';
import { unusableDefinition, type Definitions } from './definitions';

const plain = (icon: IconGlyph, text: ReactNode) => (
  <span className="flex items-start gap-1">
    <span className="flex h-[1lh] shrink-0 items-center opacity-80">
      <Icon name={icon} size="sm" />
    </span>
    <span>{text}</span>
  </span>
);

/** Who does the step: a role of agents, a person, both, or nobody while it waits for Tasks. */
function StepActor({
  step: { role, executors, kind },
  definitions,
}: {
  step: WorkflowStepSettings;
  definitions: Definitions;
}) {
  const { t } = useTranslation();
  if (kind === 'wait-for-tasks') {
    return plain('clock', t('settings.workflows.waitsForTasks'));
  }

  if (!executors.includes('agent')) {
    return plain(productIcons.ownerWorking, t('settings.workflows.person'));
  }

  const byHand = executors.includes('human') ? ` ${t('settings.workflows.orByHand')}` : null;
  if (!role) {
    return plain(
      productIcons.agent,
      <>
        {t('settings.workflows.anyAgent')}
        {byHand}
      </>,
    );
  }

  const unusable = unusableDefinition(definitions, 'agent-roles', role.id);

  return unusable ? (
    <>
      <span className="flex items-start gap-1.5 text-content-primary">
        <span className="flex h-[1lh] shrink-0 items-center">
          <ProblemMark level="error" />
        </span>
        {t(`settings.workflows.unusableRole.${unusable.reason}`, { role: role.id })}
      </span>
      <span>
        {t(`settings.workflows.unusableRoleHelp.${unusable.reason}`, { path: unusable.path })}
      </span>
    </>
  ) : (
    <span>
      <TargetLink place={{ page: 'agent-roles', item: role.id }}>{role.title}</TargetLink>
      {byHand}
    </span>
  );
}

/**
 * The steps in order. The title, what the step is for and who does it start at one edge beside the
 * number; with room the actors are a column of their own, so they can be read down the list.
 */
export function WorkflowSteps({
  workflow,
  definitions,
}: {
  workflow: WorkflowSettings;
  definitions: Definitions;
}) {
  const { t } = useTranslation();

  return (
    <Section as="ol" title={t('settings.workflows.steps')}>
      {workflow.steps.map((step, index) => (
        <li
          key={step.id}
          className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2 py-3 text-body-md [overflow-wrap:anywhere]"
        >
          <span aria-hidden className="text-content-secondary tabular-nums">
            {index + 1}
          </span>
          <div className="grid min-w-0 gap-x-8 gap-y-1 @min-[44rem]/settings:grid-cols-[minmax(0,40rem)_minmax(13rem,1fr)]">
            <div className="grid min-w-0 content-start gap-0.5">
              <span className="font-medium text-content-primary">{step.title}</span>
              {step.purpose ? (
                <span className="max-w-[44rem] text-content-secondary">{step.purpose}</span>
              ) : null}
            </div>
            <div className="grid min-w-0 content-start gap-0.5 text-body-sm text-content-muted @min-[44rem]/settings:leading-5">
              <StepActor step={step} definitions={definitions} />
            </div>
          </div>
        </li>
      ))}
    </Section>
  );
}
