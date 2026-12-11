import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Typography, cn, hitAreaBlockClassName, type StatusTone } from '@nevo/ui';
import { SessionProviderIcon } from '../../sessions';
import { agentNameParts, type AgentNameSource } from '../../../shared/agents/agentDisplayName';
import { SessionLink } from './agent/AgentSession';

/** The status tone of the executor's state line (interaction-model.md "Visual conventions"). */
const stateToneClassName: Record<StatusTone, string> = {
  neutral: 'text-content-secondary',
  info: 'text-status-info',
  success: 'text-status-success',
  attention: 'text-status-attention',
  danger: 'text-content-error',
};

/**
 * Who works on the step now, one shared piece of the Now block of a Specification and of a Task
 * (interaction-model.md "Visual conventions", Now composition): the provider's mark, the state of
 * its work in its status tone, the tool under it ("Claude Code"; the model is the Session's), and
 * "Open session" as the text action to its Session. The same row for every state of an
 * agent's attempt (working, waiting for the owner, stopped, interrupted, unknown): only the state
 * line and its tone change, never the composition.
 *
 * What acts on this attempt sits in the same group, under its state: `action` (Stop agent, never
 * far below in the Now's action row, so it reads as stopping this agent's attempt in this Session)
 * and one short `note` under it (owner review, 2026-11-27).
 */
export function NowExecutor({
  agent,
  state,
  tone,
  sessionId,
  sessionGone = false,
  action,
  note,
}: {
  readonly agent: AgentNameSource & { readonly provider: string };
  readonly state: ReactNode;
  readonly tone: StatusTone;
  /** The agent's Session; without one there is no Open session. */
  readonly sessionId?: string | undefined;
  /** The Session no longer exists: said in place of the action. */
  readonly sessionGone?: boolean;
  /** The action on this attempt (Stop agent), in the group under its state. */
  readonly action?: ReactNode;
  /** One short line under the group ("You don't need to do anything until it finishes."). */
  readonly note?: ReactNode;
}) {
  const { t } = useTranslation();

  return (
    <div className="flex min-w-0 items-start gap-3" data-now-executor="">
      <span className="flex h-6 shrink-0 items-center">
        <SessionProviderIcon providerId={agent.provider} />
      </span>
      <div className="grid min-w-0 flex-1 gap-0.5">
        {/* The state leads; the tool names who works (owner, 2026-12-11): the model and its
            effort are the Session's details, never a raw model id here. */}
        <Typography
          as="p"
          variant="body-md"
          className={cn('font-medium [overflow-wrap:anywhere]', stateToneClassName[tone])}
          data-now-executor-state={tone}
        >
          {state}
        </Typography>
        <Typography
          as="p"
          variant="body-sm"
          className="text-content-secondary [overflow-wrap:anywhere]"
          data-agent-name=""
        >
          {agentNameParts(agent).provider}
        </Typography>
        {action ? (
          <div className="mt-1.5 flex flex-wrap items-center gap-2" data-now-executor-action="">
            {action}
          </div>
        ) : null}
        {note ? (
          <div
            className="mt-1 text-body-sm text-content-secondary [overflow-wrap:anywhere]"
            data-now-executor-note=""
          >
            {note}
          </div>
        ) : null}
      </div>
      {sessionId && !sessionGone ? (
        <SessionLink
          sessionId={sessionId}
          title={t('workflowExecution.now.openSession')}
          className={cn('shrink-0 text-body-sm leading-6 whitespace-nowrap', hitAreaBlockClassName)}
        />
      ) : sessionGone ? (
        <Typography
          as="span"
          variant="body-sm"
          className="shrink-0 leading-6 whitespace-nowrap text-content-muted"
        >
          {t('workflowExecution.now.sessionGone')}
        </Typography>
      ) : null}
    </div>
  );
}
