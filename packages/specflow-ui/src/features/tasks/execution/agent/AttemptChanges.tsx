import { useState, type ReactNode } from 'react';
import { Link, useRouter } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Collapsible, Icon, Typography, cn, type IconGlyph } from '@nevo/ui';
import type { AgentAttemptChanges } from '@nevo/specflow-contracts/workflow';
import { TextAction } from '../../../../shared/actions';
import { productIcons } from '../../../../shared/product-icons';
import { pathParts } from '../../../../shared/paths/pathParts';
import { useSupportSectionChoice } from '../../authoring/supportSectionState';
import { ViewChangesAction, useChangesViewerOffered } from '../../../git';

/** A Task list opens with this many titles; the rest wait behind "N more tasks". */
const TASKS_SHOWN = 4;

/**
 * One changed path: the file name, then its folder in the muted tone. An opening name is named by
 * both (two Tasks' `task.md` differ by their folder), which also lets Back find it again among its
 * row's actions after the history remounted.
 */
export function PathLine({
  path,
  directory,
  onOpen,
}: {
  readonly path: string;
  readonly directory: string | undefined;
  readonly onOpen?: (() => void) | undefined;
}) {
  const { name, folder } = pathParts(path, directory);

  return (
    <li className="flex min-h-6 min-w-0 items-center gap-2" title={path}>
      {onOpen ? (
        <TextAction
          className="inline-flex min-h-6 max-w-full shrink-0 items-center [overflow-wrap:anywhere]"
          aria-label={folder ? `${name} ${folder}` : name}
          onClick={onOpen}
        >
          {name}
        </TextAction>
      ) : (
        <span className="max-w-full shrink-0 text-content-primary [overflow-wrap:anywhere]">
          {name}
        </span>
      )}
      {folder ? (
        <span
          className="min-w-0 truncate text-content-muted"
          aria-hidden={onOpen ? true : undefined}
          data-path-folder=""
        >
          {folder}
        </span>
      ) : null}
    </li>
  );
}

/** A Task the attempt produced, by its title: its Full Task page where a router exists. */
function TaskTitleLink({
  specId,
  task,
  className,
}: {
  readonly specId: string;
  readonly task: { readonly id: string; readonly title: string };
  readonly className?: string | undefined;
}) {
  const router = useRouter({ warn: false });
  const title = task.title || task.id;
  if (!router) {
    return <span className={cn('text-content-primary', className)}>{title}</span>;
  }

  return (
    <Link
      to="/specs/$specId/tasks/$taskId"
      params={{ specId, taskId: task.id }}
      search={{ collection: 'current' }}
      className={cn(
        'inline-flex min-h-6 items-center text-content-link underline-offset-2 hover:underline',
        className,
      )}
    >
      {title}
    </Link>
  );
}

/**
 * The icon of each change category: the repository files the attempt changed (not Documents: any
 * file, typed or not) and the Tasks it created or changed.
 */
export const changeRowIcons = {
  files: productIcons.changedFiles,
  tasks: productIcons.task.collection,
} as const;

/**
 * One change summary row: its icon and count, collapsed by default; the list opens under it. The
 * DS disclosure without its leading chevron: the category icon leads, the chevron trails. With a
 * `rowKey` it stays open or closed for the visit, and it is Back's focus identity: focus returns to
 * the file or document that opened a screen, else to the row's header.
 */
function ChangeRow({
  icon,
  label,
  kind,
  rowKey,
  children,
}: {
  readonly icon: IconGlyph;
  readonly label: string;
  readonly kind: string;
  readonly rowKey: string | undefined;
  readonly children: ReactNode;
}) {
  return rowKey ? (
    <RememberedChangeRow icon={icon} label={label} kind={kind} rowKey={rowKey}>
      {children}
    </RememberedChangeRow>
  ) : (
    <ChangeRowDisclosure icon={icon} label={label} kind={kind}>
      {children}
    </ChangeRowDisclosure>
  );
}

function RememberedChangeRow({
  rowKey,
  ...row
}: {
  readonly icon: IconGlyph;
  readonly label: string;
  readonly kind: string;
  readonly rowKey: string;
  readonly children: ReactNode;
}) {
  const [expanded, setExpanded] = useSupportSectionChoice(rowKey);

  return (
    <ChangeRowDisclosure
      {...row}
      isExpanded={expanded ?? false}
      onExpandedChange={setExpanded}
      focusKey={rowKey}
    />
  );
}

function ChangeRowDisclosure({
  icon,
  label,
  kind,
  isExpanded,
  onExpandedChange,
  focusKey,
  children,
}: {
  readonly icon: IconGlyph;
  readonly label: string;
  readonly kind: string;
  readonly isExpanded?: boolean;
  readonly onExpandedChange?: (expanded: boolean) => void;
  readonly focusKey?: string;
  readonly children: ReactNode;
}) {
  return (
    <Collapsible
      showIndicator={false}
      className="-mx-control-padding-compact"
      isExpanded={isExpanded}
      onExpandedChange={onExpandedChange}
      data-change-row={kind}
      data-focus-key={focusKey}
    >
      <Collapsible.Trigger className="text-body-sm">
        <span className="flex min-w-0 items-center gap-2">
          <Icon name={icon} size="sm" aria-hidden="true" className="shrink-0 text-content-muted" />
          <span className="min-w-0 flex-1 text-content-primary">{label}</span>
          <Icon
            name="chevron-down"
            size="sm"
            aria-hidden="true"
            className="shrink-0 text-content-muted transition-transform group-data-[expanded]/collapsible:rotate-180 motion-reduce:transition-none"
          />
        </span>
      </Collapsible.Trigger>
      <Collapsible.Content className="pl-8 pr-control-padding-compact">
        {children}
      </Collapsible.Content>
    </Collapsible>
  );
}

/** Tasks by their titles, each one its Full Task page; `note` says more about one, after its title. */
export function TaskList({
  specId,
  tasks,
}: {
  readonly specId: string;
  readonly tasks: readonly {
    readonly id: string;
    readonly title: string;
    readonly note?: ReactNode;
  }[];
}) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const shown = all ? tasks : tasks.slice(0, TASKS_SHOWN);
  const more = tasks.length - shown.length;

  return (
    <ul className="grid text-body-sm" data-change-tasks="">
      {shown.map((task) => (
        <li key={task.id} className="min-w-0 [overflow-wrap:anywhere]">
          {/* The title leads what the note says of it. */}
          <TaskTitleLink
            specId={specId}
            task={task}
            className={task.note ? 'font-medium' : undefined}
          />
          {task.note ? <span className="text-content-secondary"> {task.note}</span> : null}
        </li>
      ))}
      {more > 0 ? (
        <li>
          <TextAction className="inline-flex min-h-6 items-center" onClick={() => setAll(true)}>
            {t('workflowExecution.attemptHistory.changes.moreTasks', { count: more })}
          </TextAction>
        </li>
      ) : null}
    </ul>
  );
}

/** Opens the attempt's commit in the Changes viewer at one of its files. */
export type ViewAttemptFile = (path: string) => void;

/**
 * What an agent attempt changed, as compact rows collapsed by default (workflow-execution.md,
 * "Activity history"): "N changed files" (its registered documents first, they open, then the other
 * files, which open the commit's changes at that file where the host offers the viewer) and the Tasks it produced (by title), each row only when it has any. The two rows say
 * different things: a new Task's documents and files are changed files too. SpecFlow's own records
 * (`state`) stay in the read model for diagnosis and are never shown here.
 */
export function AttemptChanges({
  changes,
  specId,
  openDocument,
  viewFile,
  attemptId,
}: {
  readonly changes: AgentAttemptChanges;
  readonly specId: string;
  /** The attempt in a history: its rows stay open or closed for the visit (Back returns to them). */
  readonly attemptId?: string | undefined;
  /** Opens a registered document by its checkout-relative path; false: it cannot open here. */
  readonly openDocument?: ((path: string) => boolean) | undefined;
  /** Opens a committed attempt's changes at a file; absent: the other files only name themselves. */
  readonly viewFile?: ViewAttemptFile | undefined;
}) {
  const { t } = useTranslation();
  const { directory, documents, tasks, files } = changes;
  const rowKey = (kind: string) =>
    attemptId ? `attempt-changes:${specId}:${attemptId}:${kind}` : undefined;
  if (documents.length + tasks.length + files.length === 0) {
    return null;
  }

  return (
    <div className="grid min-w-0" data-attempt-changes="">
      {documents.length + files.length > 0 ? (
        <ChangeRow
          kind="files"
          rowKey={rowKey('files')}
          icon={changeRowIcons.files}
          label={t('workflowExecution.attemptHistory.changes.files', {
            count: documents.length + files.length,
          })}
        >
          {/* The registered documents first (they open), then every other file (its changes). */}
          <ul className="grid text-body-sm">
            {documents.map((path) => (
              <PathLine
                key={path}
                path={path}
                directory={directory}
                onOpen={openDocument ? () => openDocument(path) : undefined}
              />
            ))}
            {files.map((path) => (
              <PathLine
                key={path}
                path={path}
                directory={directory}
                onOpen={viewFile ? () => viewFile(path) : undefined}
              />
            ))}
          </ul>
        </ChangeRow>
      ) : null}
      {tasks.length > 0 ? (
        <ChangeRow
          kind="tasks"
          rowKey={rowKey('tasks')}
          icon={changeRowIcons.tasks}
          label={t('workflowExecution.attemptHistory.changes.tasks', { count: tasks.length })}
        >
          <TaskList specId={specId} tasks={tasks} />
        </ChangeRow>
      ) : null}
      {changes.truncated ? (
        <Typography as="p" variant="body-sm" className="text-content-muted">
          {t('workflowExecution.attemptHistory.changes.truncated')}
        </Typography>
      ) : null}
    </div>
  );
}

/**
 * A committed attempt as one quiet row: "Committed · 05f9d80", and "View changes ›" at the end of
 * that line when the host opens the Changes viewer (only with a sha, only in the project Runtime),
 * as the hand-off record's commit row.
 */
export function CommittedRow({
  sha,
  byOwner = false,
  suspended = false,
  onViewChanges,
}: {
  readonly sha?: string | undefined;
  /** The owner committed the work in place of the attempt's failed commit (ADR 0029). */
  readonly byOwner?: boolean;
  /** The attempt suspended its step (#328): the commit is unfinished, unverified work in progress. */
  readonly suspended?: boolean;
  /** Opens the commit's changes; absent: the row only names the commit. */
  readonly onViewChanges?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const offered = useChangesViewerOffered();
  const action = sha && onViewChanges && offered ? onViewChanges : undefined;

  return (
    <Typography
      as="p"
      variant="body-sm"
      className={cn('flex items-center gap-2 text-content-secondary', action && 'flex-wrap')}
      data-attempt-committed=""
    >
      <productIcons.commit aria-hidden="true" className="size-4 shrink-0 text-content-muted" />
      <span>
        {suspended
          ? t('workflowExecution.attemptHistory.committedSuspended')
          : byOwner
            ? t('workflowExecution.attemptHistory.committedByOwner')
            : t('workflowExecution.attemptHistory.committed')}
        {sha ? (
          <>
            {' · '}
            <span className="font-mono">{sha.slice(0, 7)}</span>
          </>
        ) : null}
      </span>
      {/* At the end of the commit line; the target-size height of the history's inline actions. */}
      {sha && action ? (
        <ViewChangesAction
          sha={sha}
          onOpen={action}
          className="ml-auto shrink-0"
          actionClassName="min-h-6"
        />
      ) : null}
    </Typography>
  );
}
