import type { ArchetypeFirstStep } from '@nevo/specflow-contracts/documents';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../../shared/actions/TextAction';

/** The consequence of choosing an archetype, separate from the independent agent choice. */
export function CreateFirstStepNotice({
  firstStep,
  onUseManual,
}: {
  firstStep: ArchetypeFirstStep | undefined;
  onUseManual: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="grid gap-1 text-body-sm text-content-secondary">
      <p>{t('create.agentStep.firstStep')}</p>
      {firstStep && <p className="text-content-primary">{firstStep.title}</p>}
      {firstStep?.agent ? null : (
        <p>
          {firstStep ? t('create.agentStep.ownerFirst') : t('create.agentStep.noWorkflow')}{' '}
          <TextAction onClick={onUseManual}>{t('create.agentStep.useManual')}</TextAction>
        </p>
      )}
    </div>
  );
}
