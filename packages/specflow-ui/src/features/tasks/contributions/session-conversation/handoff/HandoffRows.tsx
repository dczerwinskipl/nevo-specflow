import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Icon,
  MenuItem,
  MenuSeparator,
  OverflowMenu,
  Skeleton,
  Spinner,
  Typography,
  cn,
  type IconGlyph,
} from '@nevo/ui';
import { NavigationRow } from '../../../../../shared/navigation-row';
import { productIcons } from '../../../../../shared/product-icons';
import { HANDOFF_MARKS, type HandoffMark } from '../../../execution/progress/handoffMarks';
import type { RowCommand } from '../../../execution/now/TaskWorkRow';
import { openSubjectLabel } from '../sessionStepState';
import type { HandoffModel } from './deriveHandoff';

/**
 * The rows of the hand-off family (workflow-execution.md, "The hand-off record"): the record in the
 * conversation and the step notice above the Composer are both made of them, on the shared
 * navigation row geometry, separated by hairlines.
 */

const divider = 'border-t border-border-subtle first:border-t-0';

const chevron = (
  <Icon name="chevron-right" size="sm" className="relative text-content-muted" aria-hidden="true" />
);

/** The rows' list, inset as the Composer's text. */
export function HandoffRows({ children }: { readonly children: ReactNode }) {
  return <ul className="grid">{children}</ul>;
}

/**
 * One row of the family while its facts are read: the row's geometry (mark, a label of the row's
 * width, the trailing track), so the card keeps its place and height when they arrive.
 */
export function HandoffSkeletonRow({ width = 'w-2/5' }: { readonly width?: string }) {
  return (
    <NavigationRow className={divider} leading={<Skeleton className="size-4 rounded-full" />}>
      <span className="flex h-5 items-center">
        <Skeleton className={cn('h-3.5', width)} />
      </span>
    </NavigationRow>
  );
}

/**
 * A whole card of the family (the step notice, a hand-off record) while what it says is read: its
 * three rows in place, busy for assistive technology, nothing to act on yet.
 */
export function HandoffSkeleton({ label }: { readonly label: string }) {
  return (
    <section aria-label={label} aria-busy="true" className="px-4 py-1" data-handoff-loading="">
      <HandoffRows>
        <HandoffSkeletonRow width="w-1/2" />
        <HandoffSkeletonRow width="w-1/3" />
        <HandoffSkeletonRow width="w-2/5" />
      </HandoffRows>
    </section>
  );
}

/** The ⋯ menu's routes: Open the Specification, Open the Task (a Task's attempt). */
export type HandoffMenuRoute = HandoffModel['menu'][number];

/**
 * The ⋯ of a step notice: its less important commands, then, after a separator, the subject's
 * routes. The commands keep the Now row's ⋯ conventions: their icon, and why one waits.
 */
export function HandoffMenu({
  label,
  commands = [],
  menu,
  taskId,
  onOpenSpecification,
  onOpenTask,
}: {
  readonly label: string;
  readonly commands?: readonly RowCommand[];
  readonly menu: readonly HandoffMenuRoute[];
  readonly taskId: string | undefined;
  readonly onOpenSpecification: () => void;
  readonly onOpenTask: () => void;
}) {
  const { t } = useTranslation();
  const moreActions = t('common.moreActions');

  return (
    <OverflowMenu size="sm" label={label} triggerLabel={moreActions} title={moreActions}>
      {commands.map((command) => (
        <MenuItem
          key={command.id}
          {...(command.icon ? { leadingIcon: command.icon } : {})}
          {...(command.hint ? { description: command.hint } : {})}
          disabled={command.disabled === true || command.busy === true}
          onSelect={command.onPress}
        >
          {command.label}
        </MenuItem>
      ))}
      {commands.length > 0 && menu.length > 0 ? <MenuSeparator /> : null}
      {menu.map((route) => (
        <MenuItem key={route} onSelect={route === 'task' ? onOpenTask : onOpenSpecification}>
          {openSubjectLabel(t, route === 'task' ? taskId : undefined)}
        </MenuItem>
      ))}
    </OverflowMenu>
  );
}

/**
 * Row 1, what happened: its mark, "<step> · <result>", an optional secondary line and ⋯ with the
 * notice's less important commands, then, after a separator, the subject's routes (none of
 * either: no ⋯).
 */
export function HandoffSummaryRow({
  mark,
  step,
  result,
  secondary,
  actions,
  wrapResult = false,
  commands = [],
  menu,
  taskId,
  onOpenSpecification,
  onOpenTask,
}: {
  readonly mark: HandoffMark;
  readonly step: string;
  readonly result: string;
  readonly secondary?: ReactNode;
  readonly actions?: ReactNode;
  /**
   * The result is a sentence (why an agent stopped): it wraps rather than being cut where it alone
   * is wider than the row.
   */
  readonly wrapResult?: boolean;
  readonly commands?: readonly RowCommand[];
  readonly menu: readonly HandoffMenuRoute[];
  readonly taskId: string | undefined;
  readonly onOpenSpecification: () => void;
  readonly onOpenTask: () => void;
}) {
  const icon = HANDOFF_MARKS[mark];
  const title = `${step} · ${result}`;
  // One line beside the buttons, or that line above them once they wrap: the mark, the line and the ⋯
  // stand level in both, centred on the height of a button.
  const besideButtons = Boolean(actions) && !secondary;

  return (
    <NavigationRow
      className={divider}
      leading={<Icon name={icon.name} size="md" aria-hidden="true" className={icon.className} />}
      leadingAlign={secondary || besideButtons ? 'first-line' : 'center'}
      {...(besideButtons ? { leadingClassName: 'pt-1.75' } : {})}
      trailing={
        menu.length > 0 || commands.length > 0 ? (
          // The ⋯ sits on the trailing track, centred on it like the chevrons below.
          <span className="relative -mx-2 flex justify-center self-start">
            <HandoffMenu
              label={title}
              commands={commands}
              menu={menu}
              taskId={taskId}
              onOpenSpecification={onOpenSpecification}
              onOpenTask={onOpenTask}
            />
          </span>
        ) : undefined
      }
    >
      <div
        className={
          actions
            ? cn(
                'flex min-w-0 flex-wrap items-center justify-between gap-x-4',
                besideButtons ? 'gap-y-4 py-1.5' : 'gap-y-2.5',
              )
            : 'grid min-w-0 gap-0.5'
        }
      >
        <div className={actions ? 'grid min-w-0 flex-1 basis-48 gap-0.5' : 'grid min-w-0 gap-0.5'}>
          <Typography
            as="span"
            variant="label-md"
            className="flex min-w-0 flex-wrap items-baseline gap-x-1 text-content-primary"
            title={title}
          >
            {/* When both do not fit, the result goes to a second line and the separator stays on the
                first; neither is cut unless it alone is wider than the row. */}
            <span className="flex min-w-0 max-w-full gap-x-1">
              <span className="min-w-0 truncate">{step}</span> <span>·</span>
            </span>{' '}
            <span
              className={cn(
                'min-w-0 max-w-full',
                wrapResult ? '[overflow-wrap:anywhere]' : 'truncate',
              )}
            >
              {result}
            </span>
          </Typography>
          {secondary ? (
            <Typography
              as="span"
              variant="body-sm"
              className="min-w-0 text-content-muted [overflow-wrap:anywhere]"
            >
              {secondary}
            </Typography>
          ) : null}
        </div>
        {actions ? (
          <div
            className={cn(
              'flex shrink-0 flex-wrap items-center gap-2',
              // Out of the line's own height, which the row's inset gives back.
              besideButtons && '-my-1.5',
            )}
          >
            {actions}
          </div>
        ) : null}
      </div>
    </NavigationRow>
  );
}

/**
 * Row 2, the commit: the short sha and View changes ›, the whole row the action (absent: the row only
 * names the commit), with its variant's note.
 */
export function HandoffCommitRow({
  commit,
  onViewChanges,
}: {
  readonly commit: NonNullable<HandoffModel['commit']>;
  readonly onViewChanges?: ((sha: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const short = commit.sha.slice(0, 7);

  return (
    <NavigationRow
      className={divider}
      leading={<Icon name={productIcons.commit} size="md" aria-hidden="true" />}
      leadingClassName="text-content-muted"
      leadingAlign={commit.note ? 'first-line' : 'center'}
      trailing={
        onViewChanges ? (
          // With a note line, the chevron stays on the line of "View changes".
          commit.note ? (
            <span className="relative flex h-5 items-center self-start pt-0.5">{chevron}</span>
          ) : (
            chevron
          )
        ) : undefined
      }
      // The row's text is its accessible name ("37ca67b View changes"): what it shows is what it
      // is called.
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
              {t('git.changes.viewChanges')}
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
  );
}

/**
 * Row 2 in its place while the commit has no sha yet: the work is being saved (the compact busy
 * mark after the words) or was not saved (attention tone). Nothing to open.
 */
export function HandoffCommitStateRow({
  state,
  children,
}: {
  /** `waiting`: a Git operation holds the commit, so nothing runs. */
  readonly state: 'saving' | 'waiting' | 'failed';
  readonly children: ReactNode;
}) {
  return (
    <NavigationRow
      className={divider}
      leading={<Icon name={productIcons.commit} size="md" aria-hidden="true" />}
      leadingClassName="text-content-muted"
    >
      <Typography
        as="span"
        variant="body-md"
        className={cn(
          'inline-flex min-w-0 items-center gap-2',
          state === 'failed' ? 'text-status-attention' : 'text-content-primary',
        )}
      >
        {children}
        {state === 'saving' ? <Spinner size="sm" /> : null}
      </Typography>
    </NavigationRow>
  );
}

/**
 * Row 3 and its kin, where it goes on: an icon for its kind, the label after an optional muted
 * prefix ("Handed off to", "Next:"), a secondary line, and a chevron only when the row opens
 * something. The row's text is its accessible name ("Next: Review Reviewer or manually").
 */
export function HandoffNextRow({
  icon,
  id,
  prefix,
  prefixTone,
  label,
  onLabelClick,
  secondary,
  actions,
  onOpen,
  wrapSecondary = false,
}: {
  readonly icon: IconGlyph;
  /** Of the row's line: it takes the focus of an action that is gone. */
  readonly id?: string;
  readonly prefix?: string | undefined;
  /** The prefix asks for the owner ("Decide again:"); muted otherwise. */
  readonly prefixTone?: 'attention' | undefined;
  readonly label: string;
  /** Optional click handler on the label itself (when `actions` are inline, avoiding nested buttons). */
  readonly onLabelClick?: (() => void) | undefined;
  readonly secondary?: ReactNode;
  readonly actions?: ReactNode;
  readonly onOpen?: (() => void) | undefined;
  /** The secondary line keeps every line (what Confirm does); else two at most (a long name). */
  readonly wrapSecondary?: boolean;
}) {
  const textContent = (
    <div
      className={
        actions
          ? // A result's line (its state and its name) stays whole: the actions go under it first.
            cn('grid min-w-0 flex-1 gap-0.5', wrapSecondary ? 'basis-60' : 'basis-48')
          : 'contents'
      }
    >
      <Typography
        as="span"
        variant="body-md"
        className="min-w-0 justify-self-start rounded-control-inline text-content-primary [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-focus-ring"
        {...(id ? { id, tabIndex: -1 } : {})}
      >
        {prefix ? (
          <>
            <span
              className={
                prefixTone === 'attention' ? 'text-status-attention' : 'text-content-muted'
              }
            >
              {prefix}
            </span>{' '}
          </>
        ) : null}
        {onLabelClick ? (
          <button
            type="button"
            onClick={onLabelClick}
            className="cursor-pointer text-left text-action-primary hover:underline focus-visible:rounded-control-inline focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            {label}
          </button>
        ) : (
          label
        )}
      </Typography>
      {secondary ? (
        <>
          {actions ? null : ' '}
          <Typography
            as="span"
            variant="body-sm"
            className={cn(
              'min-w-0 text-content-muted [overflow-wrap:anywhere]',
              !wrapSecondary && 'line-clamp-2',
            )}
          >
            {secondary}
          </Typography>
        </>
      ) : null}
    </div>
  );

  return (
    <NavigationRow
      className={divider}
      leading={<Icon name={icon} size="md" aria-hidden="true" />}
      leadingClassName="text-content-muted"
      leadingAlign={secondary || actions ? 'first-line' : 'center'}
      spanTrailing={Boolean(actions) && !onOpen}
      {...(onOpen ? { onClick: onOpen, trailing: chevron } : {})}
    >
      {actions ? (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {textContent}
          <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
        </div>
      ) : (
        textContent
      )}
    </NavigationRow>
  );
}
