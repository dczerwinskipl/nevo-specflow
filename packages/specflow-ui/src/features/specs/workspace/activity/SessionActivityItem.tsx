import { useTranslation } from 'react-i18next';
import { ActivityTimelineItem } from './ActivityTimelineItem';
import type { SessionActivityEvent } from './model';

export interface SessionActivityItemProps {
  readonly event: SessionActivityEvent;
  readonly active?: boolean;
  readonly onOpenSession?: (sessionId: string) => void;
}

export function SessionActivityItem({ event, active, onOpenSession }: SessionActivityItemProps) {
  const { t } = useTranslation();

  const titleNode = onOpenSession ? (
    <button
      type="button"
      onClick={() => onOpenSession(event.targetId)}
      // Whole words, two lines at most (the full title is the tooltip and the accessible name):
      // never a word broken mid-way (dogfood 4b: "SpecificationCreatio n" over five lines).
      className="line-clamp-2 text-left break-words text-content-primary hover:text-content-link hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
      title={event.title}
      aria-label={t('specification.openSessionAria', { title: event.title })}
    >
      {event.title}
    </button>
  ) : (
    <span className="line-clamp-2 break-words" title={event.title}>
      {event.title}
    </span>
  );

  return (
    <ActivityTimelineItem
      tone="info"
      active={active}
      title={titleNode}
      time={event.time}
      description={event.description}
    />
  );
}
