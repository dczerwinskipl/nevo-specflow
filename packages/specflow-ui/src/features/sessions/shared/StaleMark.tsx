import { useTranslation } from 'react-i18next';
import { RefreshCwOff } from 'lucide-react';
import { Badge, Icon, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@nevo/ui';

/**
 * The visible mark of a telemetry value that may be out of date ("Nieaktualne" / "Stale"), shared
 * by the Session Context panel and the agent picker's limits. `explained` adds the hover
 * explanation; inside a selectable tile it is off (`plain`): a tooltip there would be a nested
 * interactive element whose tap selects the tile, so the tile's description says it instead and
 * the mark is hidden from screen readers. `short` repeats the mark beside another value of the same
 * tile: its icon alone, once the first mark has shown the word next to it.
 */
export function StaleMark({ plain = false, short = false }: { plain?: boolean; short?: boolean }) {
  const { t } = useTranslation();
  if (plain && short) {
    return <Icon name={RefreshCwOff} size="sm" className="text-content-muted" />;
  }

  const badge = (
    <Badge
      tone="neutral"
      size="compact"
      className="cursor-default"
      {...(plain ? { 'aria-hidden': true } : {})}
    >
      <span className="inline-flex items-center gap-1">
        {plain ? <Icon name={RefreshCwOff} size="sm" /> : null}
        {t('sessions.context.sessionDetails.stale')}
      </span>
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
