import { contributeTo, type UiModule } from '../../app/ui-modules/contracts';
import { message } from '../../i18n/message';
import {
  specificationAttentionItems,
  specificationWorkSections,
  type SpecificationWorkSectionContext,
} from '../specs';
import type { SessionSummary, SpecificationWorkspaceData } from '../specs/read-model';
import { SessionsSection } from './contributions/specification-work/SessionsSection';
import { SessionProviderIcon } from './shared/SessionProviderIcon';
import { sessionsDisabled } from './navigation/summary';
import { startSessionOffered } from './associations/startSessionGate';
import { productIcons } from '../../shared/product-icons';

/** Sessions the Overview lists (spec §5.5: the newest four). */
export const OVERVIEW_SESSIONS = 4;

/**
 * The Overview's Sessions: the newest four by last activity, in the workspace read's order. A
 * Session waiting for the person is a NOW row (Needs you) or in Requires attention instead, never
 * twice.
 */
export function overviewSessions(data: SpecificationWorkspaceData): readonly SessionSummary[] {
  const attention = data.featureAttention?.sessions;
  const inAttention = new Set(
    attention?.state === 'available' ? attention.items.map((item) => item.targetId) : [],
  );

  return data.sessions
    .filter((session) => !inAttention.has(session.id))
    .slice(0, OVERVIEW_SESSIONS);
}

/**
 * Whether the Overview shows Sessions: whenever it has one to list, and, when the Specification has
 * none, while its Sessions read answers (never with Sessions turned off or a failed read).
 */
export function overviewSessionsVisible(data: SpecificationWorkspaceData): boolean {
  if (overviewSessions(data).length > 0) {
    return true;
  }

  // Every Session waits in Requires attention: the section has nothing else to say.
  if (data.sessions.length > 0) {
    return false;
  }

  const availability = data.sectionAvailability?.sessions;

  return (availability === undefined || availability === 'available') && !sessionsDisabled(data);
}

function SpecificationSessions({
  data,
  actions,
  preparationShown,
}: SpecificationWorkSectionContext) {
  const sessions = overviewSessions(data);

  return (
    <SessionsSection
      sessions={sessions}
      onOpenSession={actions.openSession}
      onOpenSessionsView={actions.openSessionsView}
      onStartSession={actions.openNewSession}
      // The preparation block's Start session is the one start while it shows.
      canStartSession={startSessionOffered(data.startSession) && !preparationShown}
      canOpenSession={actions.canOpenSession !== false}
    />
  );
}

export const sessionsUiModule: UiModule = {
  id: 'specflow.sessions',
  contributions: [
    contributeTo(specificationWorkSections, {
      id: 'specflow.sessions.resume',
      // Main, under NOW and before Tasks (spec §5.1).
      slot: 'resume',
      // Independent of Tasks; without a Session to list, an empty state while Sessions answer.
      isVisible: ({ data }) => overviewSessionsVisible(data),
      Component: SpecificationSessions,
    }),
    contributeTo(specificationAttentionItems, {
      id: 'specflow.sessions.attention',
      getItems: ({ data, actions }) => {
        const source = data.featureAttention?.sessions;
        // Turned-off Sessions have nothing to attend to; it is not a failed read.
        if (sessionsDisabled(data)) {
          return { state: 'excluded' };
        }

        if (!source || (source.state === 'unavailable' && source.reason === 'source_unavailable')) {
          return { state: 'unavailable' };
        }

        if (source.state !== 'available') {
          return { state: 'excluded' };
        }

        return source.items.map((item) => {
          const session = data.sessions.find((candidate) => candidate.id === item.targetId);

          return {
            item,
            icon: productIcons.session.item,
            ...(session?.providerId
              ? { leading: <SessionProviderIcon providerId={session.providerId} /> }
              : {}),
            facts: [
              message('specification.attentionSession'),
              ...(session?.providerTitle ? [session.providerTitle] : []),
            ],
            reasonIcon: productIcons.session.item,
            action: item.targetId
              ? {
                  label: message(
                    item.action === 'answer-session'
                      ? 'specification.answerSessionAction'
                      : 'specification.openSessionAction',
                  ),
                  onClick: () => actions.openSession(item.targetId!),
                  disabled: actions.canOpenSession === false,
                  ...(actions.canOpenSession === false
                    ? { disabledTitleKey: 'common.notImplemented' as const }
                    : {}),
                }
              : undefined,
          };
        });
      },
    }),
  ],
};
