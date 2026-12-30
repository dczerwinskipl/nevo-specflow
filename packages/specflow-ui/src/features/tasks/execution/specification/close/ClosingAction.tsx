import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { InlineNote } from '@nevo/ui';
import { NextStepButton, useNextAction, type ClosingCommands } from '../../../../git';
import type { WorkflowRefusal } from '../../refusal';
import { closeRefusalKey } from '../closeDialogOutcome';

/** What helps a closing on, in Now and in the dialog; nothing while it goes on by itself. */
export function ClosingAction({
  specId,
  title,
  closing,
  commands,
}: {
  readonly specId: string;
  readonly title: string;
  readonly closing: SpecificationClosing;
  readonly commands: ClosingCommands;
}) {
  const { next, provider } = useNextAction(specId, closing);

  return next.action ? (
    <NextStepButton
      specId={specId}
      step={next.action}
      title={title}
      provider={provider}
      variant="primary"
      closing={commands}
    />
  ) : null;
}

/** Why the last attempt to go on with a closing, or to give it up, did nothing. */
export function ClosingRefusal({ refusal }: { readonly refusal: WorkflowRefusal | undefined }) {
  const { t } = useTranslation();

  return refusal ? (
    <InlineNote tone="attention" announce="alert">
      {t(closeRefusalKey(refusal))}
    </InlineNote>
  ) : null;
}
