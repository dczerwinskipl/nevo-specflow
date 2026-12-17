import { useTranslation } from 'react-i18next';
import { User } from 'lucide-react';
import { Icon, MenuItem, OverflowMenu, Typography, cn, type IconGlyph } from '@nevo/ui';
import { NavigationRow } from '../../../../../shared/navigation-row';
import { productIcons } from '../../../../../shared/product-icons';
import { HANDOFF_MARKS } from '../../../execution/progress/handoffMarks';
import { openSubjectLabel } from '../sessionStepState';
import type { HandoffModel, HandoffNext, HandoffRoute } from './deriveHandoff';

const NEXT_ICONS: Record<HandoffNext['icon'], IconGlyph> = {
  session: productIcons.session.item,
  person: User,
  return: 'undo',
  specification: productIcons.specification.item,
};

const chevron = (
  <Icon name="chevron-right" size="sm" className="relative text-content-muted" aria-hidden="true" />
);

export interface HandoffRecordProps {
  readonly model: HandoffModel;
  /** The region's accessible name ("Implementation, attempt 2"). */
  readonly label: string;
  /** The attempt's Task, for the ⋯ menu's Open the Task. */
  readonly taskId: string | undefined;
  readonly onOpenSpecification: () => void;
  readonly onOpenTask: () => void;
  /** Absent (no router): a row that would open a Session only names it. */
  readonly onOpenSession?: ((sessionId: string) => void) | undefined;
  /** Opens the commit's changes; absent: the commit row only names the commit. */
  readonly onViewChanges?: ((sha: string) => void) | undefined;
}

/**
 * The hand-off record of one ended attempt in the Session conversation (changes-viewer.md §11): up
 * to three rows on the shared navigation row geometry, separated by hairlines. 1, what happened
 * ("Implementation · Done", ⋯ with the subject's routes); 2, the commit (View changes); 3, what's
 * next ("Handed off to Review", its executor). A row with nothing to say is absent.
 */
export function HandoffRecord({
  model,
  label,
  taskId,
  onOpenSpecification,
  onOpenTask,
  onOpenSession,
  onViewChanges,
}: HandoffRecordProps) {
  const { t } = useTranslation();
  const mark = HANDOFF_MARKS[model.mark];
  const { commit, next } = model;
  const title = `${model.step} · ${model.result}`;
  const short = commit?.sha.slice(0, 7);
  const open = (route: HandoffRoute | undefined): (() => void) | undefined => {
    if (route?.kind === 'specification') {
      return onOpenSpecification;
    }

    return route?.kind === 'session' && onOpenSession
      ? () => onOpenSession(route.sessionId)
      : undefined;
  };

  const openNext = open(next?.open);
  const nextPrefix = next?.handedOff
    ? t('workflowExecution.sessionNotice.history.handedToLabel')
    : undefined;
  const divider = 'border-t border-border-subtle first:border-t-0';
  const moreActions = t('common.moreActions');

  return (
    <section aria-label={label} className="px-4 py-1" data-handoff-record={model.mark}>
      <ul className="grid">
        <NavigationRow
          className={divider}
          leading={
            <Icon name={mark.name} size="md" aria-hidden="true" className={mark.className} />
          }
          leadingAlign={model.secondary ? 'first-line' : 'center'}
          trailing={
            model.menu.length > 0 ? (
              // The ⋯ sits on the trailing track, centred on it like the chevrons below.
              <span className="relative -mx-2 flex justify-center self-start">
                <OverflowMenu
                  size="sm"
                  label={title}
                  triggerLabel={moreActions}
                  title={moreActions}
                >
                  {model.menu.map((route) => (
                    <MenuItem
                      key={route}
                      onSelect={route === 'task' ? onOpenTask : onOpenSpecification}
                    >
                      {openSubjectLabel(t, route === 'task' ? taskId : undefined)}
                    </MenuItem>
                  ))}
                </OverflowMenu>
              </span>
            ) : undefined
          }
        >
          <Typography
            as="span"
            variant="label-md"
            className="flex min-w-0 flex-wrap items-baseline gap-x-1 text-content-primary"
            title={title}
          >
            {/* When both do not fit, "· result" goes to a second line; neither is cut unless it
                alone is wider than the row (§11.1). */}
            <span className="min-w-0 max-w-full truncate">{model.step}</span>{' '}
            <span className="min-w-0 max-w-full truncate">{`· ${model.result}`}</span>
          </Typography>
          {model.secondary ? (
            <Typography
              as="span"
              variant="body-sm"
              className="min-w-0 text-content-muted [overflow-wrap:anywhere]"
            >
              {model.secondary}
            </Typography>
          ) : null}
        </NavigationRow>
        {commit && short ? (
          <NavigationRow
            className={divider}
            leading={<Icon name={productIcons.commit} size="md" aria-hidden="true" />}
            leadingClassName="text-content-muted"
            leadingAlign={commit.note ? 'first-line' : 'center'}
            trailing={
              onViewChanges ? (
                // With a note line, the chevron stays on the line of "View changes".
                commit.note ? (
                  <span className="relative flex h-5 items-center self-start pt-0.5">
                    {chevron}
                  </span>
                ) : (
                  chevron
                )
              ) : undefined
            }
            // The row's text is its accessible name ("37ca67b View changes"): what it shows is what
            // it is called.
            {...(onViewChanges ? { onClick: () => onViewChanges(commit.sha) } : {})}
          >
            <span className="flex min-w-0 items-baseline justify-between gap-x-3">
              <Typography as="span" variant="body-md" className="font-mono text-content-primary">
                {short}
              </Typography>
              {onViewChanges ? (
                <>
                  {' '}
                  <Typography
                    as="span"
                    variant="body-md"
                    className="shrink-0 whitespace-nowrap text-content-link"
                  >
                    {t('workflowExecution.sessionNotice.history.viewChanges')}
                  </Typography>
                </>
              ) : null}
            </span>
            {commit.note ? (
              <>
                {' '}
                <Typography
                  as="span"
                  variant="body-sm"
                  className={cn(
                    'min-w-0',
                    commit.attention ? 'text-status-attention' : 'text-content-muted',
                  )}
                >
                  {commit.note}
                </Typography>
              </>
            ) : null}
          </NavigationRow>
        ) : null}
        {next ? (
          <NavigationRow
            className={divider}
            leading={<Icon name={NEXT_ICONS[next.icon]} size="md" aria-hidden="true" />}
            leadingClassName="text-content-muted"
            leadingAlign={next.secondary ? 'first-line' : 'center'}
            // The row's text is its accessible name ("Handed off to Review Claude · Opus 5.5").
            {...(openNext ? { onClick: openNext, trailing: chevron } : {})}
          >
            <Typography
              as="span"
              variant="body-md"
              className="min-w-0 text-content-primary [overflow-wrap:anywhere]"
            >
              {nextPrefix ? (
                <>
                  <span className="text-content-muted">{nextPrefix}</span>{' '}
                </>
              ) : null}
              {next.label}
            </Typography>
            {next.secondary ? (
              <>
                {' '}
                <Typography
                  as="span"
                  variant="body-sm"
                  className="line-clamp-2 min-w-0 text-content-muted [overflow-wrap:anywhere]"
                >
                  {next.secondary}
                </Typography>
              </>
            ) : null}
          </NavigationRow>
        ) : null}
      </ul>
    </section>
  );
}
