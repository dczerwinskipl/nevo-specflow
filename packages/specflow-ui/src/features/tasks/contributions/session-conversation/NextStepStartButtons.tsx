import { useTranslation } from 'react-i18next';
import { Button } from '@nevo/ui';
import {
  nextStepActionDescription,
  nextStepActionLabel,
  nextStepActions,
  type NextStepOffer,
  type NextStepStart,
} from './nextStep';

/**
 * The starts of the next step, the same in the Session's notice and the next step's preview: at
 * most two, the preferred one primary and last. Each starts the step, so each carries the start
 * mark (a circled play): what only opens something has none.
 */
export function NextStepStartButtons({
  offer,
  sessionId,
  onRun,
}: {
  readonly offer: NextStepOffer;
  readonly sessionId: string;
  readonly onRun: (next: NextStepStart) => void;
}) {
  const { t } = useTranslation();

  return nextStepActions(offer.next, sessionId).map((action) => (
    <Button
      key={action.kind}
      size="sm"
      variant={action.primary ? 'primary' : 'secondary'}
      leadingIcon="circle-play"
      title={nextStepActionDescription(t, action)}
      onClick={() => onRun({ ...offer.start, session: action.selection })}
    >
      {nextStepActionLabel(t, action)}
    </Button>
  ));
}
