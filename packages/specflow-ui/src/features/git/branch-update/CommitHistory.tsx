import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Icon,
  InlineNote,
  Spinner,
  Timeline,
  Typography,
  cn,
  type TimelineTone,
} from '@nevo/ui';
import { GitMerge, User, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../shared/actions';
import { agentDisplayName } from '../../../shared/agents/agentDisplayName';
import { productIcons } from '../../../shared/product-icons';
import { SessionLink, SessionProviderIcon, useAgentCatalogue } from '../../sessions';
import { historyDay } from '../../../shared/operations/panel/historyDay';
import type { ChangesStackParams } from '../changes/changesStack';
import { ViewChangesAction } from '../changes/ViewChangesAction';
import { branchUpdateRefusal, branchUpdateRefusalText, type BranchCommit } from './api';
import { branchUpdateKeys, ofBranch, type BranchRef } from '../read-model';
import { useBranchCommits } from './queries';
import { sourceName } from './source';

type CommitKind = 'agent' | 'owner' | 'record' | 'update';

/** What a commit entry opens the Changes viewer with: the commit and its subject (and Task). */
export type OpenBranchCommitChanges = (
  target: Pick<ChangesStackParams, 'source' | 'identity'>,
) => void;

const COMMIT_MARK: Record<CommitKind, { readonly icon: LucideIcon; readonly tone: TimelineTone }> =
  {
    agent: { icon: productIcons.agent, tone: 'info' },
    owner: { icon: User, tone: 'neutral' },
    record: { icon: productIcons.specification.item, tone: 'success' },
    update: { icon: GitMerge, tone: 'info' },
  };

/**
 * What a commit is, from its SpecFlow record only: an update, an agent attempt (`Nevo-Action:
 * attempt-commit`, whose trailers name the model alone), another record.
 */
export function commitKind(commit: BranchCommit): CommitKind {
  const record = commit.specflow;

  return record === undefined
    ? 'owner'
    : record.action === 'branch-update' || record.kind === 'branch-update'
      ? 'update'
      : record.action === 'attempt-commit' || record.agent?.provider
        ? 'agent'
        : 'record';
}

/**
 * One agent as every screen names it: its mark and "Agent: Claude · Opus 4.7". A record that
 * names only the model (an attempt commit) takes the provider the catalogue lists it under, else
 * shows the model alone with the generic agent mark.
 */
function AgentLine({
  provider,
  model,
  specId,
}: {
  readonly provider: string | undefined;
  readonly model: string | undefined;
  readonly specId: string;
}) {
  const { t } = useTranslation();
  const catalogue = useAgentCatalogue(specId);
  const providerId = provider ?? (model !== undefined ? catalogue.providerOf?.(model) : undefined);
  const agent = agentDisplayName({ provider: providerId, model, catalogue });
  if (!agent) {
    return null;
  }

  return (
    <div className="flex min-w-0 items-center gap-2 text-body-sm">
      <SessionProviderIcon {...(providerId ? { providerId } : {})} />
      <span className="min-w-0 truncate text-content-secondary" title={agent}>
        {t('git.history.byAgent', { agent })}
      </span>
    </div>
  );
}

/** What only a Specification knows of its commits: the names of its Tasks and Sessions, its agents. */
export interface HistoryOfSpecification {
  readonly specId: string;
  readonly taskTitle: (taskId: string) => string | undefined;
  /** A resolver Session's title, while the Specification lists it. */
  readonly sessionTitle?: ((sessionId: string) => string | undefined) | undefined;
  readonly onOpenTask: (specId: string, taskId: string) => void;
}

/**
 * The branch's own commits (`main..HEAD`), newest first, grouped by day like the workflow history:
 * the time of day, the Git author and the short SHA on each entry; an agent attempt's Task and agent
 * as its trailers record them; an update merge's resolver agents. Read-only; Show more reads the
 * next page. View changes at the end of an entry's commit line, only where the Runtime says the
 * caller may read every listed commit (`canViewChanges`) and the host opens the viewer.
 */
export function CommitHistoryList({
  of,
  specification,
  commits,
  integration,
  hasMore,
  loadingMore,
  moreFailed = false,
  onShowMore,
  canViewChanges = false,
  onViewChanges,
  now = new Date(),
}: {
  /** Whose branch it is. */
  readonly of: BranchRef;
  /** Absent of a branch by its name: its commits are only who made them and when. */
  readonly specification?: HistoryOfSpecification | undefined;
  readonly commits: readonly BranchCommit[];
  readonly integration: string;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  /** The last Show more failed (for another reason than a moved branch, which starts over). */
  readonly moreFailed?: boolean;
  readonly onShowMore: () => void;
  /** The page's `canViewChanges`: the caller may open the changes of every listed commit. */
  readonly canViewChanges?: boolean;
  /** Opens a commit's changes; absent: no entry offers View changes. */
  readonly onViewChanges?: OpenBranchCommitChanges | undefined;
  readonly now?: Date;
}) {
  const { t, i18n } = useTranslation();
  const time = new Intl.DateTimeFormat(i18n.language, { timeStyle: 'short' });
  // One group per day: Git lists commits by topology, so an author date may come back to a day
  // already shown; its commit joins that day's group instead of repeating the day.
  const days = new Map<string, { day: Date; commits: BranchCommit[] }>();
  for (const commit of commits) {
    const at = new Date(commit.authoredAt);
    const key = at.toDateString();
    const group = days.get(key);
    if (group) {
      group.commits.push(commit);
    } else {
      days.set(key, { day: at, commits: [commit] });
    }
  }

  return (
    <div className="grid min-w-0 gap-3" data-branch-commits="">
      {[...days].map(([key, group]) => (
        <div key={key} className="grid min-w-0 gap-2">
          <Typography
            as="p"
            variant="label-sm"
            className="uppercase tracking-wide text-content-muted"
          >
            {historyDay(t, group.day, i18n.language, now)}
          </Typography>
          <Timeline size="md">
            {group.commits.map((commit) => {
              const ofRecord = commitKind(commit);
              // Without the Specification nothing says whose agent or which record it was.
              const kind = specification || ofRecord === 'update' ? ofRecord : 'owner';
              const mark = COMMIT_MARK[kind];
              const record = commit.specflow;
              const task = specification && record?.task;
              const resolvers = specification && kind === 'update' ? (record?.resolvers ?? []) : [];
              const taskName = task
                ? (specification.taskTitle(task.taskId) ?? task.taskId.slice(0, 8))
                : undefined;
              // The viewer names a branch commit by its subject, and by its Task when it has one.
              const viewChanges =
                canViewChanges && onViewChanges
                  ? () =>
                      onViewChanges({
                        source: { kind: 'commit', ...ofBranch(of), sha: commit.sha },
                        identity: {
                          kind: 'commit',
                          title: commit.subject,
                          ...(taskName !== undefined ? { subject: taskName } : {}),
                        },
                      })
                  : undefined;

              return (
                <Timeline.Item key={commit.sha}>
                  <Timeline.Marker icon={mark.icon} tone={mark.tone} />
                  <Timeline.Content
                    title={
                      <span className="[overflow-wrap:anywhere]">
                        {kind === 'update'
                          ? t('git.history.updateFrom', {
                              integration: record?.integration?.branch ?? integration,
                            })
                          : commit.subject}
                      </span>
                    }
                  >
                    <div className="grid min-w-0 gap-1" data-branch-commit={kind}>
                      <Typography
                        as="p"
                        variant="body-sm"
                        className={cn(
                          'text-content-muted',
                          viewChanges && 'flex flex-wrap items-center gap-2',
                        )}
                      >
                        <span>
                          {time.format(new Date(commit.authoredAt))} · {commit.author.name} ·{' '}
                          <span className="font-mono">{commit.shortSha}</span>
                        </span>
                        {/* At the end of the commit line, as an attempt's in the workflow history. */}
                        {viewChanges ? (
                          <ViewChangesAction
                            sha={commit.sha}
                            onOpen={viewChanges}
                            className="ml-auto shrink-0"
                            actionClassName="min-h-6"
                          />
                        ) : null}
                      </Typography>
                      {kind === 'update' ? (
                        <Typography
                          as="p"
                          variant="body-sm"
                          className="text-content-muted [overflow-wrap:anywhere]"
                        >
                          {commit.subject}
                        </Typography>
                      ) : null}
                      {specification && kind === 'agent' && record?.agent ? (
                        <AgentLine
                          specId={specification.specId}
                          provider={record.agent.provider}
                          model={record.agent.model}
                        />
                      ) : null}
                      {specification &&
                        resolvers.map((resolver) => (
                          // Each resolver Session with the agents its Turns ran, as recorded.
                          <div key={resolver.sessionId} className="grid min-w-0 gap-1">
                            {resolver.agents.map((agent, index) =>
                              agent.provider ? (
                                <AgentLine
                                  key={`${agent.provider}-${agent.model ?? ''}-${String(index)}`}
                                  specId={specification.specId}
                                  provider={agent.provider}
                                  model={agent.model}
                                />
                              ) : null,
                            )}
                            <p className="flex min-w-0 items-center gap-2 text-body-sm">
                              <Icon
                                name={productIcons.session.item}
                                size="sm"
                                className="shrink-0 text-content-secondary"
                              />
                              <SessionLink
                                sessionId={resolver.sessionId}
                                title={
                                  specification.sessionTitle?.(resolver.sessionId) ??
                                  resolver.sessionId.slice(0, 8)
                                }
                                className="min-w-0 truncate"
                              />
                            </p>
                          </div>
                        ))}
                      {task ? (
                        <p className="text-body-sm">
                          <TextAction
                            onClick={() =>
                              specification.onOpenTask(
                                task.specId ?? specification.specId,
                                task.taskId,
                              )
                            }
                          >
                            {t('git.history.task', { task: taskName })}
                          </TextAction>
                        </p>
                      ) : null}
                    </div>
                  </Timeline.Content>
                </Timeline.Item>
              );
            })}
          </Timeline>
        </div>
      ))}
      {moreFailed ? (
        <Typography as="p" variant="body-sm" className="text-status-danger" role="alert">
          {t('git.history.moreFailed')}
        </Typography>
      ) : null}
      {hasMore ? (
        <div>
          <Button
            variant="secondary"
            size="sm"
            disabled={loadingMore}
            aria-busy={loadingMore}
            onClick={onShowMore}
          >
            {t('git.history.showMore')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** The Repository screen's history section from the commits read; `undefined` before Git answers. */
export function useCommitHistorySection({
  of,
  specification,
  onViewChanges,
}: Pick<Parameters<typeof CommitHistoryList>[0], 'of' | 'specification'> & {
  /** Opens a commit's changes where the screen hosts the viewer. */
  readonly onViewChanges?: OpenBranchCommitChanges | undefined;
}):
  | { readonly title: string; readonly description?: string; readonly content: ReactNode }
  | undefined {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const commits = useBranchCommits(of);
  const pages = commits.data?.pages;
  const first = pages?.[0];
  if (commits.isPending) {
    return {
      title: t('git.history.title'),
      content: <Spinner size="sm" />,
    };
  }

  if (first === undefined) {
    const said = branchUpdateRefusalText(commits.error, t);

    return {
      title: t('git.history.title'),
      content: (
        <InlineNote tone="attention" role="alert">
          {t('git.history.failed')} {said ? `${said} ` : ''}
          <TextAction onClick={() => void commits.refetch()}>
            {t('git.branchUpdate.checkAgain')}
          </TextAction>
        </InlineNote>
      ),
    };
  }

  // The branch moved since the first page: its cursor is refused, and the list is read again from
  // the newest commit instead of mixing two histories.
  const showMore = () => {
    void commits.fetchNextPage().then((result) => {
      if (branchUpdateRefusal(result.error)?.code === 'BRANCH_UPDATE_STALE') {
        void queryClient.resetQueries({ queryKey: branchUpdateKeys.commits(of) });
      }
    });
  };

  const moreFailed =
    commits.isFetchNextPageError &&
    branchUpdateRefusal(commits.error)?.code !== 'BRANCH_UPDATE_STALE';

  // The range `branch` always has it.
  const integration = sourceName(first.integration!);

  return {
    title: t('git.history.heading', { count: first.total }),
    description: t('git.history.notInIntegration', { integration }),
    content: (
      <CommitHistoryList
        of={of}
        specification={specification}
        commits={pages!.flatMap((page) => page.commits)}
        integration={integration}
        hasMore={commits.hasNextPage}
        loadingMore={commits.isFetchingNextPage}
        moreFailed={moreFailed}
        onShowMore={showMore}
        canViewChanges={first.canViewChanges}
        onViewChanges={onViewChanges}
      />
    ),
  };
}
