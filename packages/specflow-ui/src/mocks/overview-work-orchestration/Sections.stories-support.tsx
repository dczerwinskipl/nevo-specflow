import { useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  DescriptionList,
  EmptyState,
  Icon,
  InformationList,
  TooltipProvider,
  Typography,
  cn,
} from '@nevo/ui';
import type { WorkspaceSession } from '@nevo/specflow-contracts/specs/workspace';
import type { TaskListEntry } from '@nevo/specflow-contracts/tasks';
import { OperationalRow, collectionContainer } from '../../shared/operational-list';
import { useNow } from '../../shared/operations/panel/relativeTime';
import { productIcons } from '../../shared/product-icons';
import { WorkspaceSection } from '../../shared/workspace-section';
import { SessionProviderIcon } from '../../features/sessions/shared/SessionProviderIcon';
import { sessionTitleOf } from '../../features/sessions/shared/agentStepTitle';
import { sessionRowFacts, sessionRowStatus } from '../../features/sessions/shared/sessionRow';
import { TaskGroupHeader } from '../../features/tasks/list/TaskGroupHeader';
import { TaskRow } from '../../features/tasks/list/TaskRow';
import { taskRowViewOf } from '../../features/tasks/list/taskListModel';
import { getGroupTone } from '../../features/tasks/list/presentation';
import { SectionAddButton } from '../../features/tasks/authoring/SectionAddButton';
import { NoteRow } from '../../features/notes/page/NoteRow';
import { useNoteText } from '../../features/notes/page/useNoteText';
import { useCopy } from './copy.stories-support';
import { SPEC_ID, specWorkflow, type MockTaskGroup } from './fixtures.stories-support';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';

/*
 * PRESENTATION MOCK ONLY: Overview sections over the real rows (OperationalRow with the Sessions
 * list's facts, the Tasks page's TaskRow and group header, NoteRow) under one section header
 * pattern: icon, title, count when known, then "All …" and a "+" add control (tooltip), the same in
 * every section. The production sections differ today only in that header (discovery §5).
 */

const readinessOf = {
  active: 'busy',
  attention: 'requiresAttention',
  quiet: 'ready',
  authenticationRequired: 'authenticationRequired',
  unknown: 'unavailable',
} as const;

/** The shared header actions: All … (quiet) and the add control (icon with its name as tooltip). */
function HeaderActions({
  all,
  add,
  onAll,
}: {
  readonly all?: string;
  readonly add?: string;
  readonly onAll?: () => void;
}) {
  return (
    <>
      {all ? (
        <Button variant="ghost" size="sm" onClick={onAll}>
          {all}
        </Button>
      ) : null}
      {add ? <SectionAddButton label={add} onPress={() => undefined} /> : null}
    </>
  );
}

export function MockSessionsSection({
  sessions,
  max = 4,
  onOpenSession,
  unreadable = false,
  emptyText,
  headingId = 'sessions-heading',
}: {
  readonly sessions: readonly WorkspaceSession[];
  readonly max?: number;
  readonly onOpenSession: (sessionId: string) => void;
  readonly unreadable?: boolean;
  readonly emptyText?: string;
  readonly headingId?: string;
}) {
  const copy = useCopy();
  const { t, i18n } = useTranslation();
  const now = useNow();
  const shown = sessions.slice(0, max);

  return (
    <WorkspaceSection
      aria-labelledby={headingId}
      data-mock-section="sessions"
      data-mock-sessions-total={sessions.length}
      data-mock-sessions-shown={unreadable ? 0 : shown.length}
    >
      <WorkspaceSection.Header
        id={headingId}
        headingTag="h2"
        title={copy.sessions}
        icon={productIcons.session.collection}
        actions={<HeaderActions all={copy.allSessions} add={copy.newSession} />}
      />
      {unreadable ? (
        <Alert tone="attention" role="status" title={copy.sessionsUnreadable}>
          <p>{copy.sessionsFailedBody}</p>
          <Button className="mt-3" variant="secondary" size="sm">
            {copy.retry}
          </Button>
        </Alert>
      ) : shown.length === 0 ? (
        <EmptyState variant="inline" title={emptyText ?? t('sessions.list.emptySpecification')} />
      ) : (
        <InformationList>
          {shown.map((session) => {
            const agent = {
              providerId: session.providerId,
              ...(session.providerTitle ? { providerTitle: session.providerTitle } : {}),
              ...(session.modelId ? { modelId: session.modelId } : {}),
              ...(session.modelTitle ? { modelTitle: session.modelTitle } : {}),
              ...(session.effort ? { effort: session.effort } : {}),
            };

            return (
              <OperationalRow
                key={session.id}
                titleAs="span"
                leading={<SessionProviderIcon providerId={session.providerId} />}
                primary={
                  sessionTitleOf(session.title, session.agentStep) ?? session.title ?? session.id
                }
                onPrimaryClick={() => onOpenSession(session.id)}
                factsLayout="inline"
                compactFacts={sessionRowFacts(
                  {
                    ...(session.agentStep ? { attempt: session.agentStep.attempt } : {}),
                    lastActivityAt: session.lastActivityAt,
                    agent,
                    taskCount: session.taskIds.length,
                  },
                  t,
                  now,
                  i18n.language,
                )}
                supporting={sessionRowStatus(readinessOf[session.status], agent, t)}
              />
            );
          })}
        </InformationList>
      )}
    </WorkspaceSection>
  );
}

/** A plain click opens in the app; a modified click keeps the browser's own behaviour. */
const plainClick = (event: MouseEvent) =>
  !(event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0);

export function MockTasksSection({
  groups,
  mode,
  onOpenTask,
  emptyText,
  specTitle,
  collapsed = ['done'],
}: {
  /** Groups that start collapsed (default Done; O2 variant C adds Waiting). */
  readonly collapsed?: readonly string[];
  readonly groups: readonly MockTaskGroup[];
  /** `preview`: two rows per group then "Show N more" (today); `full`: every Task, Done collapsed. */
  readonly mode: 'preview' | 'full';
  readonly onOpenTask: (taskId: string) => void;
  readonly emptyText?: string;
  readonly specTitle: string;
}) {
  const copy = useCopy();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const titles = new Map(
    groups.flatMap((group) =>
      group.entries.map((entry) => [entry.id, entry.title ?? entry.id] as const),
    ),
  );
  const total = groups.reduce((sum, group) => sum + group.entries.length, 0);

  return (
    <WorkspaceSection
      aria-labelledby="tasks-heading"
      data-mock-section="tasks"
      data-tasks-mode={mode}
    >
      <WorkspaceSection.Header
        id="tasks-heading"
        headingTag="h2"
        title={copy.tasks}
        icon={productIcons.task.collection}
        {...(total > 0 ? { count: total } : {})}
        actions={<HeaderActions all={copy.allTasks} add={copy.newTask} />}
      />
      {groups.length === 0 ? (
        <EmptyState variant="inline" title={emptyText ?? ''} />
      ) : (
        <div className={cn(collectionContainer, 'grid min-w-0 divide-y divide-border-subtle')}>
          {groups.map((group) => {
            // Done starts collapsed (owner, 2026-12-02); the other groups keep their default (open).
            const expanded = open[group.id] ?? !collapsed.includes(group.id);
            const views = group.entries.map(taskRowViewOf);
            const shown = mode === 'full' ? views : views.slice(0, 2);
            const more = views.length - shown.length;
            const headingId = `mock-tasks-group-${group.id}`;

            return (
              <section
                key={group.id}
                className="grid min-w-0 gap-1 rounded-control pt-3"
                aria-labelledby={headingId}
              >
                <TaskGroupHeader
                  name={group.name}
                  count={group.entries.length}
                  isCollapsed={!expanded}
                  tone={getGroupTone({
                    id: group.id,
                    name: group.name,
                    collapsed: false,
                    rows: views,
                  })}
                  controlsId={`${headingId}-rows`}
                  headingId={headingId}
                  onToggle={() => setOpen((state) => ({ ...state, [group.id]: !expanded }))}
                />
                {expanded ? (
                  <div id={`${headingId}-rows`} className="grid min-w-0 gap-1">
                    <InformationList aria-labelledby={headingId}>
                      {shown.map((view) => (
                        <TaskRow
                          key={view.id}
                          row={view}
                          fullTaskHref={`/specs/${SPEC_ID}/tasks/${view.id}`}
                          onOpen={(taskId) => onOpenTask(taskId)}
                          specificationTitle={specTitle}
                          titleOf={(taskId) => titles.get(taskId)}
                          inGroup
                        />
                      ))}
                    </InformationList>
                    {more > 0 ? (
                      <Typography as="p" variant="body-sm" className="px-2 pb-2">
                        <a
                          href={`/specs/${SPEC_ID}/tasks?group=${group.id}`}
                          className="font-medium text-content-link underline-offset-2 hover:underline"
                          onClick={(event) => plainClick(event) && event.preventDefault()}
                        >
                          {copy.showMore(more)}
                        </a>
                      </Typography>
                    ) : null}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      )}
    </WorkspaceSection>
  );
}

/** Technical metadata: the pinned workflow and the Specification key (secondary, details). */
export function DetailsSection({ onOpenWorkflow }: { readonly onOpenWorkflow: () => void }) {
  const copy = useCopy();

  return (
    <WorkspaceSection aria-labelledby="details-heading" data-mock-section="details">
      <WorkspaceSection.Header
        id="details-heading"
        headingTag="h2"
        title={copy.details}
        icon="info"
      />
      <DescriptionList>
        <DescriptionList.Item>
          <DescriptionList.Term>{copy.workflow}</DescriptionList.Term>
          <DescriptionList.Detail>
            <button
              type="button"
              className="text-left text-content-link underline-offset-2 hover:underline"
              onClick={onOpenWorkflow}
            >
              {copy.workflowDetails}
            </button>
          </DescriptionList.Detail>
        </DescriptionList.Item>
        <DescriptionList.Item>
          <DescriptionList.Term>{copy.revision}</DescriptionList.Term>
          <DescriptionList.Detail emphasis="secondary">
            {specWorkflow.revision}
          </DescriptionList.Detail>
        </DescriptionList.Item>
        <DescriptionList.Item>
          <DescriptionList.Term>{copy.key}</DescriptionList.Term>
          <DescriptionList.Detail emphasis="secondary">nevo-1</DescriptionList.Detail>
        </DescriptionList.Item>
      </DescriptionList>
    </WorkspaceSection>
  );
}

/** Notes of one Task (the Task view): the same NoteRow as the Notes page and the Overview preview. */
export function TaskNotesSection({
  entries,
  taskTitles,
}: {
  readonly entries: readonly AgentNoteEntry[];
  readonly taskTitles: ReadonlyMap<string, string>;
}) {
  const copy = useCopy();
  const text = useNoteText({ taskTitles, sessionTitles: new Map() });
  if (entries.length === 0) {
    return null;
  }

  return (
    <WorkspaceSection aria-labelledby="task-notes-heading" data-mock-section="notes">
      <WorkspaceSection.Header
        id="task-notes-heading"
        headingTag="h2"
        title={copy.notes}
        icon={productIcons.note.collection}
        count={entries.length}
        actions={<HeaderActions all="All notes" />}
      />
      <Typography as="p" variant="body-sm" className="text-content-muted">
        {copy.raisedHere}
      </Typography>
      <TooltipProvider delayDuration={300}>
        <InformationList aria-labelledby="task-notes-heading">
          {entries.map((entry) => (
            <NoteRow
              key={entry.note.id}
              entry={entry}
              text={text}
              clampTitle
              onOpen={() => undefined}
            />
          ))}
        </InformationList>
      </TooltipProvider>
    </WorkspaceSection>
  );
}

/** Depends on (the Task view): the Tasks page's row of each dependency. */
export function DependsOnSection({
  entries,
  onOpenTask,
  specTitle,
}: {
  readonly entries: readonly TaskListEntry[];
  readonly onOpenTask: (taskId: string) => void;
  readonly specTitle: string;
}) {
  const copy = useCopy();

  return (
    <WorkspaceSection aria-labelledby="depends-heading" data-mock-section="depends-on">
      <WorkspaceSection.Header
        id="depends-heading"
        headingTag="h2"
        title={copy.dependsOn}
        icon={productIcons.dependency}
        count={entries.length}
      />
      <InformationList aria-labelledby="depends-heading">
        {entries.map((entry) => (
          <TaskRow
            key={entry.id}
            row={taskRowViewOf(entry)}
            fullTaskHref={`/specs/${SPEC_ID}/tasks/${entry.id}`}
            onOpen={onOpenTask}
            specificationTitle={specTitle}
          />
        ))}
      </InformationList>
    </WorkspaceSection>
  );
}

/** Context (the Task view): the Task's context paths in order (default context; no claim about the brief). */
export function ContextSection() {
  const copy = useCopy();
  const rows = [
    { name: 'task.md', note: copy.alwaysFirst },
    { name: 'specification.md', note: 'Specification' },
    { name: 'solution.md', note: 'Specification' },
    { name: 'decisions.md', note: 'Specification' },
  ];

  return (
    <WorkspaceSection aria-labelledby="context-heading" data-mock-section="context">
      <WorkspaceSection.Header
        id="context-heading"
        headingTag="h2"
        title={copy.context}
        icon={productIcons.context}
        count={rows.length}
        actions={<HeaderActions add="Add to context" />}
      />
      <Typography as="p" variant="body-sm" className="text-content-muted">
        {copy.contextHint}
      </Typography>
      <InformationList aria-labelledby="context-heading">
        {rows.map((row) => (
          <OperationalRow
            key={row.name}
            titleAs="span"
            leading={
              <Icon
                name={productIcons.document.item}
                size="sm"
                aria-hidden="true"
                className="text-content-secondary"
              />
            }
            primary={row.name}
            supporting={{ text: row.note }}
            interactive={false}
          />
        ))}
      </InformationList>
    </WorkspaceSection>
  );
}
