import { Trans } from 'react-i18next';
import { TextAction } from '../../../shared/actions';
import type { BranchStep } from './action';

/** "Next step: Commit": leads to where that is done, and starts nothing. */
export function NamedStep({
  step,
  label,
  onClick,
}: {
  readonly step: BranchStep | 'fetch';
  readonly label: string;
  readonly onClick: (button: HTMLElement) => void;
}) {
  return (
    <TextAction
      // What to press has the colour of an action; the words before it only name it.
      className="group font-normal text-content-primary hover:text-content-primary"
      data-next-step={step}
      onClick={({ currentTarget }) => onClick(currentTarget)}
    >
      <Trans
        i18nKey="git.page.nextStep"
        values={{ action: label }}
        components={{
          action: (
            <span className="font-medium text-content-link group-hover:text-content-link-hover" />
          ),
        }}
      />
    </TextAction>
  );
}
