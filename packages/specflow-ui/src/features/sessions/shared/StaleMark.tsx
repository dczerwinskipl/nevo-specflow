import { useTranslation } from 'react-i18next';
import { Badge, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@nevo/ui';

/**
 * The visible mark of a telemetry value that may be out of date ("Nieaktualne" / "Stale"), shared
 * by the Session Context panel and the agent picker's limits. `explained` adds the hover
 * explanation; inside a selectable tile it is off (`plain`): a tooltip there would be a nested
 * interactive element whose tap selects the tile, so the tile's description says it instead and
 * the mark is hidden from screen readers.
 */
export function StaleMark({ plain = false }: { plain?: boolean }) {
  const { t } = useTranslation();
  const badge = (
    <Badge
      tone="neutral"
      size="compact"
      className="cursor-default"
      {...(plain ? { 'aria-hidden': true } : {})}
    >
      {t('sessions.context.sessionDetails.stale')}
    </Badge>
  );
  if (plain) {
    return badge;
  }

  return (
    <TooltipProvider delayDuration={400}>
      <Tooltip>
        <TooltipTrigger asChild>{badge}</TooltipTrigger>
        <TooltipContent>{t('sessions.context.sessionDetails.staleExplanation')}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
