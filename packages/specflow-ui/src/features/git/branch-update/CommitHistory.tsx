import type { ReactNode } from 'react';
import { Button, Spinner, Timeline, Typography, type TimelineTone } from '@nevo/ui';
import { GitMerge, User, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../shared/actions';
import { agentDisplayName } from '../../../shared/agents/agentDisplayName';
import { productIcons } from '../../../shared/product-icons';
import { SessionProviderIcon } from '../../sessions';
import { useAgentCatalogue } from '../../sessions';
import { historyDay } from '../../../shared/operations/panel/historyDay';
import type { BranchCommit } from './api';
import { useBranchCommits } from './queries';

type CommitKind = 'agent' | 'owner' | 'record' | 'update';

const COMMIT_MARK: Record<CommitKind, { readonly icon: LucideIcon; readonly tone: TimelineTone }> =
  {
    agent: { icon: productIcons.agent, tone: 'info' },
    owner: { icon: User, tone: 'neutral' },
    record: { icon: productIcons.specification.item, tone: 'success' },
    update: { icon: GitMerge, tone: 'info' },
  };

/** What a commit is, from its SpecFlow record only: an update, an agent attempt, another record. */
export function commitKind(commit: BranchCommit): CommitKind {
  const record = commit.specflow;

  return record === undefined
    ? 'owner'
    : record.action === 'branch-update' || record.kind === 'branch-update'
      ? 'update'
      : record.agent?.provider
        ? 'agent'
        : 'record';
}

/** One agent as every screen names it: its mark and "Agent: Claude Code · Opus 4.7". */
function AgentLine({
  provider,
  model,
  specId,
}: {
  readonly provider: string;
  readonly model: string | undefined;
  readonly specId: string;
}) {
  const { t } = useTranslation();
  const catalogue = useAgentCatalogue(specId);
  const agent = agentDisplayName({ provider, model, catalogue });

  return (
    <div className="flex min-w-0 items-center gap-2 text-body-sm">
      <SessionProviderIcon providerId={provider} />
      <span className="min-w-0 truncate text-content-secondary" title={agent}>
        {t('git.history.byAgent', { agent })}
      </span>
    </div>
  );
}

/**
 * The branch's own commits (`main..HEAD`), newest first, grouped by day like the workflow history:
 * the time of day, the Git author and the short SHA on each entry; an agent attempt's Task and agent
 * as its trailers record them; an update merge's resolver agents. Read-only; Show more reads the
 * next page.
 */
export function CommitHistoryList({
  specId,
  commits,
  integration,
  hasMore,
  loadingMore,
  onShowMore,
  taskTitle,
  onOpenTask,
  now = new Date(),
}: {
  readonly specId: string;
  readonly commits: readonly BranchCommit[];
  readonly integration: string;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly onShowMore: () => void;
  readonly taskTitle: (taskId: string) => string | undefined;
  readonly onOpenTask: (specId: string, taskId: string) => void;
  readonly now?: Date;
}) {
  const { t, i18n } = useTranslation();
  const time = new Intl.DateTimeFormat(i18n.language, { timeStyle: 'short' });
  const days: { key: string; day: Date; commits: BranchCommit[] }[] = [];
  for (const commit of commits) {
    const at = new Date(commit.authoredAt);
    const key = at.toDateString();
    const last = days.at(-1);
    if (last?.key === key) {
      last.commits.push(commit);
    } else {
      days.push({ key, day: at, commits: [commit] });
    }
  }

  return (
    <div className="grid min-w-0 gap-3" data-branch-commits="">
      {days.map((group) => (
        <div key={group.key} className="grid min-w-0 gap-2">
          <Typography
            as="p"
            variant="label-sm"
            className="uppercase tracking-wide text-content-muted"
          >
            {historyDay(t, group.day, i18n.language, now)}
          </Typography>
          <Timeline size="md">
            {group.commits.map((commit) => {
              const kind = commitKind(commit);
              const mark = COMMIT_MARK[kind];
              const record = commit.specflow;
              const task = record?.task;
              const resolverAgents =
                kind === 'update'
                  ? (record?.resolvers ?? []).flatMap((resolver) => resolver.agents)
                  : [];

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
                      <Typography as="p" variant="body-sm" className="text-content-muted">
                        {time.format(new Date(commit.authoredAt))} · {commit.author.name} ·{' '}
                        <span className="font-mono">{commit.shortSha}</span>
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
                      {kind === 'agent' && record?.agent?.provider ? (
                        <AgentLine
                          specId={specId}
                          provider={record.agent.provider}
                          model={record.agent.model}
                        />
                      ) : null}
                      {resolverAgents.map((agent, index) =>
                        agent.provider ? (
                          <AgentLine
                            key={`${agent.provider}-${agent.model ?? ''}-${String(index)}`}
                            specId={specId}
                            provider={agent.provider}
                            model={agent.model}
                          />
                        ) : null,
                      )}
                      {task ? (
                        <p className="text-body-sm">
                          <TextAction
                            onClick={() => onOpenTask(task.specId ?? specId, task.taskId)}
                          >
                            {t('git.history.task', {
                              task: taskTitle(task.taskId) ?? task.taskId.slice(0, 8),
                            })}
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
  specId,
  taskTitle,
  onOpenTask,
}: {
  readonly specId: string;
  readonly taskTitle: (taskId: string) => string | undefined;
  readonly onOpenTask: (specId: string, taskId: string) => void;
}):
  | { readonly title: string; readonly description?: string; readonly content: ReactNode }
  | undefined {
  const { t } = useTranslation();
  const commits = useBranchCommits(specId);
  const pages = commits.data?.pages;
  const first = pages?.[0];
  if (commits.isPending) {
    return {
      title: t('git.history.title'),
      content: <Spinner size="sm" />,
    };
  }

  if (first === undefined) {
    return undefined;
  }

  const integration = first.integration.branch;

  return {
    title: t('git.history.heading', { count: first.total }),
    description: t('git.history.notInIntegration', { integration }),
    content: (
      <CommitHistoryList
        specId={specId}
        commits={pages!.flatMap((page) => page.commits)}
        integration={integration}
        hasMore={commits.hasNextPage}
        loadingMore={commits.isFetchingNextPage}
        onShowMore={() => void commits.fetchNextPage()}
        taskTitle={taskTitle}
        onOpenTask={onOpenTask}
      />
    ),
  };
}
