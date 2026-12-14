import type { ArchetypeFirstStep } from '@nevo/specflow-contracts/documents';
import { Trans, useTranslation } from 'react-i18next';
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
      {firstStep && (
        <p>
          <Trans
            i18nKey="create.agentStep.firstStep"
            values={{ step: firstStep.title }}
            components={{ step: <strong className="font-semibold" /> }}
          />
        </p>
      )}
      {firstStep?.agent ? (
        <p>{t('create.agentStep.intro')}</p>
      ) : (
        <p>
          {firstStep ? t('create.agentStep.ownerFirst') : t('create.agentStep.noWorkflow')}{' '}
          <TextAction onClick={onUseManual}>{t('create.agentStep.useManual')}</TextAction>
        </p>
      )}
    </div>
  );
}
