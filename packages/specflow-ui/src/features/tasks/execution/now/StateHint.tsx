import { useTranslation } from 'react-i18next';
import { IconButton, Popover, PopoverContent, PopoverTrigger, Typography } from '@nevo/ui';

/**
 * The (i) beside a state: what SpecFlow waits for and what to do when the visible line does not
 * help. The line itself always says the next step; nothing needed to act is only in here.
 */
export function StateHint({
  text,
  label: given,
}: {
  readonly text: string;
  /** Its accessible name, when it is not about the agent's status. */
  readonly label?: string;
}) {
  const { t } = useTranslation();
  const label = given ?? t('workflowExecution.nowGrammar.aboutAgentStatus');

  return (
    <Popover>
      <PopoverTrigger asChild>
        {/* Above the row's stretched link; it never makes its line taller. */}
        <IconButton
          icon="info"
          size="xs"
          variant="ghost"
          aria-label={label}
          className="z-10 -my-1 -mr-1 ml-0.5 align-middle"
        />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={16}
        aria-label={label}
        className="w-72 p-3"
        data-state-hint=""
      >
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {text}
        </Typography>
      </PopoverContent>
    </Popover>
  );
}
