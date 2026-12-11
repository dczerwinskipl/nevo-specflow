import { EmptyState, InformationList } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { sessionActivityLabel, type SessionSummary } from '../../../specs/read-model';
import { OperationalRow, type SemanticSupporting } from '../../../../shared/operational-list';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { WorkspaceSection } from '../../../../shared/workspace-section';
import { SessionProviderIcon } from '../../shared/SessionProviderIcon';
import { sessionTitleOf } from '../../shared/agentStepTitle';
import {
  sessionRowFacts,
  sessionRowStatus,
  type SessionRowAgent,
  type SessionRowReadiness,
} from '../../shared/sessionRow';
import { productIcons } from '../../../../shared/product-icons';

export interface SessionsSectionProps {
  /** The Sessions to show, the recommended one first. */
  readonly sessions: readonly SessionSummary[];
  readonly onOpenSession: (sessionId: string) => void;
  readonly onOpenSessionsView: () => void;
  /** Opens the Specification's New Session (`/specs/$specId/sessions/new`). */
  readonly onStartSession: () => void;
  /** The workspace's `startSession` offers the start (full-session.md "Starting a Session"). */
  readonly canStartSession: boolean;
  readonly canOpenSession: boolean;
}

/** The workspace section's status, as the effective readiness it projects. */
const readinessOf: Record<NonNullable<SessionSummary['navigationStatus']>, SessionRowReadiness> = {
  active: 'busy',
  attention: 'requiresAttention',
  quiet: 'ready',
  authenticationRequired: 'authenticationRequired',
  unknown: 'unavailable',
};

/** The agent of a workspace row; a summary without a provider names none. */
function agentOf(session: SessionSummary): SessionRowAgent | undefined {
  return session.providerId
    ? {
        providerId: session.providerId,
        ...(session.providerTitle ? { providerTitle: session.providerTitle } : {}),
        ...(session.modelId ? { modelId: session.modelId } : {}),
        ...(session.modelTitle ? { modelTitle: session.modelTitle } : {}),
        ...(session.effort ? { effort: session.effort } : {}),
      }
    : undefined;
}

/**
 * The status of the Session's row in the list, from the workspace row's effective readiness; a
 * summary without one keeps its activity label.
 */
function sessionStatus(session: SessionSummary, t: TFunction): SemanticSupporting | undefined {
  const agent = agentOf(session);
  if (session.navigationStatus && agent) {
    return sessionRowStatus(readinessOf[session.navigationStatus], agent, t);
  }

  if (session.activity) {
    return {
      text: sessionActivityLabel(session, t),
      tone: session.activity.tone ?? 'neutral',
      icon: session.activity.icon,
      iconClassName: session.activity.animate ? 'animate-spin' : undefined,
    };
  }

  return session.meta ? { text: session.meta } : undefined;
}

/**
 * Sessions on the Overview: the recommended Session first, then other Sessions of the
 * Specification, each the same row as in the Specification Sessions list (age, agent, Tasks and
 * its effective status). The shared section header holds the quiet "All sessions" link, so it never
 * outweighs the rows, and, when the start is offered, New session as its `+` add control.
 */
export function SessionsSection({
  sessions,
  onOpenSession,
  onOpenSessionsView,
  onStartSession,
  canStartSession,
  canOpenSession,
}: SessionsSectionProps) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  // The shared section header: All sessions and, when the start is offered, New session as `+`.
  // No count: the section is bounded (the workspace reads at most 100 Sessions).
  const header = (
    <WorkspaceSection.Header
      id="resume-heading"
      headingTag="h2"
      title={t('specification.sessionsHeading')}
      icon={productIcons.session.collection}
      viewAll={{ label: t('specification.allSessionsLink'), onPress: onOpenSessionsView }}
      {...(canStartSession
        ? { add: { label: t('sessions.list.newSession'), onPress: onStartSession } }
        : {})}
    />
  );
  if (sessions.length === 0) {
    return (
      <WorkspaceSection aria-labelledby="resume-heading">
        {header}
        <EmptyState variant="inline" title={t('sessions.list.emptySpecification')} />
      </WorkspaceSection>
    );
  }

  return (
    <WorkspaceSection aria-labelledby="resume-heading">
      {header}

      <InformationList>
        {sessions.map((session) => (
          <OperationalRow
            key={session.id}
            titleAs="span"
            leading={<SessionProviderIcon providerId={session.providerId} />}
            // An agent step Session by its step (and Task); a title the owner gave it wins.
            primary={sessionTitleOf(session.title, session.agentStep) ?? session.title}
            onPrimaryClick={canOpenSession ? () => onOpenSession(session.id) : undefined}
            dataAttributes={{ 'data-focus-key': `session:${session.id}` }}
            // The same row as the Session's row in the Specification Sessions list.
            factsLayout="inline"
            compactFacts={sessionRowFacts(
              {
                ...(session.agentStep ? { attempt: session.agentStep.attempt } : {}),
                ...(session.lastActivityAt ? { lastActivityAt: session.lastActivityAt } : {}),
                agent: agentOf(session),
                taskCount: session.taskCount ?? 0,
              },
              t,
              now,
              i18n.language,
            )}
            supporting={sessionStatus(session, t)}
          />
        ))}
      </InformationList>
    </WorkspaceSection>
  );
}
