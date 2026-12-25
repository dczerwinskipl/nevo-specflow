import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  AppWorkspace,
  WorkspaceHeader,
  useRegisterPinnedSecondaryTab,
  useSecondaryNavigation,
  useWorkspaceCapabilities,
  type WorkspaceHeaderAction,
} from '@nevo/ui';
import { useWorkspaceLabels } from '../../../../app/navigation/useWorkspaceLabels';
import { useMessage } from '../../../../i18n/message';
import { agentUnavailable } from '../../managed/api';
import { SessionContext, sessionContextStack } from '../../managed/context/SessionContext';
import { SessionContextSourceProvider } from '../../managed/context/sessionContextValue';
import {
  useDropNarrowContextOnSplit,
  useSessionSidePanel,
} from '../../managed/context/useSessionSidePanel';
import type { ContextSpecification } from '../../managed/context/sessionContextTypes';
import { initialAgentChoice, restoreAgentChoice, type AgentChoice } from '../choice/agentChoice';
import { useKeptDefault } from '../choice/useKeptDefault';
import { useProviderDrafts } from '../choice/useProviderDrafts';
import { initialSessionName, type SessionNameChoice } from '../choice/sessionName';
import type { SessionStartStatus } from '../form/SessionStartForm';
import { seedSessionAssociation } from '../../associations/queries';
import { rememberStartedSession, startedSessionFrom } from '../handoff/startedSession';
import type { SessionStartSource } from '../source/sessionStartSource';
import { SessionStartColumn } from './SessionStartColumn';
import { readyCatalogue, startContextValue } from './startContext';
import { productIcons } from '../../../../shared/product-icons';

/** Nothing below it is chosen: what the form holds until a catalogue offers an agent. */
const noAgent: AgentChoice = {
  providerId: '',
  modelId: '',
  effort: 'provider-default',
  mode: '',
};

/** The Context's own id while the Session does not exist yet. */
const pendingSessionId = 'new-session';

/**
 * Starting a new Session inside the Session screen itself
 * (full-session.md "Starting a Session"): the full Session shell at once — the
 * header (**New session**, the side-panel toggle or Context), Context with the pinned
 * Specification and the executor mirroring the choice, the start form in the conversation column
 * and the Composer inactive until Start. The screen presents and collects; the `source` owns the
 * catalogue and the request. When the Session exists, what it was started with is remembered for
 * the Session screen and `onOpenSession` opens it in place of this screen.
 */
/** What the form begins with; the screen owns the values from then on (restoring a form, stories). */
export interface SessionStartDefaults {
  agent?: AgentChoice;
  name?: SessionNameChoice;
  status?: SessionStartStatus;
}

export function SessionStartScreen({
  source,
  defaults,
  onOpenSession,
  onOpenSpecification,
}: {
  source: SessionStartSource;
  defaults?: SessionStartDefaults;
  /** The Session was created: replace this screen with it. */
  onOpenSession: (sessionId: string) => void;
  /** Opens the pinned Specification from Context. */
  onOpenSpecification?: (specification: ContextSpecification) => void;
}) {
  const { t } = useTranslation();
  const text = useMessage();
  const { supportsSplit } = useWorkspaceCapabilities();
  const navigation = useSecondaryNavigation();
  const labels = useWorkspaceLabels(t('sessionStart.heading'));
  const queryClient = useQueryClient();
  const [contextOpen, setContextOpen] = useState(true);
  // One press hides the whole side panel (Context and a visible tab), the next restores it.
  const sidePanel = useSessionSidePanel(contextOpen, setContextOpen);
  // A narrow Context flow does not survive into the split scheme next to the pinned Context tab.
  useDropNarrowContextOnSplit(t('sessions.context.title'));
  const [chosen, setChosen] = useState<AgentChoice | undefined>(defaults?.agent);
  const [name, setName] = useState<SessionNameChoice>(defaults?.name ?? initialSessionName);
  const [status, setStatus] = useState<SessionStartStatus>(defaults?.status ?? 'idle');
  useRegisterPinnedSecondaryTab(
    supportsSplit && contextOpen ? { title: t('sessions.context.title') } : null,
  );
  // A result arriving after this screen is gone must not open a Session for whoever is here now.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);

  // The failure is about the choices that were submitted: editing them retires it.
  const edited = () => {
    setStatus('idle');
    source.dismissFailure?.();
  };

  const catalogue = readyCatalogue(source.catalogue);
  const available = catalogue?.providers.filter((item) => item.available).map(({ id }) => id) ?? [];
  const defaultId = useKeptDefault(available[0], available);
  const agent = chosen ?? (catalogue ? initialAgentChoice(catalogue, defaultId) : noAgent);
  const providerDrafts = useProviderDrafts<AgentChoice>((remembered) =>
    catalogue
      ? restoreAgentChoice(
          remembered,
          catalogue.providers.find((item) => item.id === remembered.providerId),
        )
      : remembered,
  );
  const noAgentAvailable =
    catalogue !== undefined && !catalogue.providers.some((provider) => provider.available);

  const start = () => {
    // What is submitted is what the Session is opened with, however the form changes meanwhile.
    const submitted = { agent, name };
    setStatus('starting');
    source.start(submitted.agent, submitted.name).then(
      ({ sessionId, sent, association }) => {
        if (association) {
          // Whether or not this screen is still here: the read it seeds belongs to the Session.
          seedSessionAssociation(queryClient, association);
        }

        if (!mounted.current) {
          return;
        }

        // The Session opens with what was sent, which a kept request keeps from the form's values.
        rememberStartedSession(
          source.owner,
          sessionId,
          startedSessionFrom({
            catalogue,
            sent,
            modeTitle: text,
          }),
        );

        onOpenSession(sessionId);
      },
      (error: unknown) => {
        if (!mounted.current) {
          return;
        }

        if (agentUnavailable(error)) {
          // The source says so for as long as it holds. The choice stays the refused agent: the
          // catalogue read again must not move a preselected one to another agent.
          setChosen(submitted.agent);
          setStatus('idle');
        } else {
          setStatus('failed');
        }
      },
    );
  };

  const agentNotChosen = t('sessionStart.executor.notChosen');
  const modelNotChosen = t('sessionStart.executor.modelNotChosen');
  const contextValue = useMemo(
    () =>
      startContextValue({
        catalogue: source.catalogue,
        choice: agent,
        specification: source.specification,
        notChosen: { agent: agentNotChosen, model: modelNotChosen },
      }),
    [source.catalogue, agent, source.specification, agentNotChosen, modelNotChosen],
  );

  const contextAction: WorkspaceHeaderAction = !supportsSplit
    ? {
        id: 'context',
        label: t('sessions.context.title'),
        icon: productIcons.context,
        direct: 'always',
        onPress: () => void navigation.open(sessionContextStack, {}),
      }
    : {
        id: 'context',
        label: t('managedSession.sidePanel'),
        icon: 'panel-right',
        presentation: 'icon',
        pressed: sidePanel.sidePanelOpen,
        direct: 'always',
        onPress: () => void sidePanel.toggle(),
      };

  return (
    <SessionContextSourceProvider
      sessionId={pendingSessionId}
      value={contextValue}
      onOpenSpecification={onOpenSpecification}
    >
      <AppWorkspace scroll="workspace" fit="available" split="dynamic" labels={labels}>
        <AppWorkspace.Primary
          // With no agent the form is only the agents and their message: on a phone the sheet
          // steps back so the short content just ends instead of reading as an empty card.
          stackedSurface={noAgentAvailable ? 'plain' : 'sheet'}
          header={
            <WorkspaceHeader
              title={t('sessionStart.heading')}
              // The Session's own actions (rename, archive, delete) exist only after Start.
              actions={[contextAction]}
              labels={{ moreActions: t('common.moreActions') }}
            />
          }
        >
          <SessionStartColumn
            source={source}
            agent={agent}
            onAgentChange={(next) => {
              setChosen(providerDrafts.select(agent, next));
              edited();
            }}
            name={name}
            onNameChange={(next) => {
              setName(next);
              edited();
            }}
            status={status}
            onStart={start}
          />
        </AppWorkspace.Primary>
        <AppWorkspace.Secondary
          open={contextOpen}
          onOpenChange={setContextOpen}
          header={<WorkspaceHeader title={t('sessions.context.title')} headingLevel={2} />}
        >
          <SessionContext
            sessionId={pendingSessionId}
            value={contextValue}
            onOpenSpecification={onOpenSpecification}
          />
        </AppWorkspace.Secondary>
      </AppWorkspace>
    </SessionContextSourceProvider>
  );
}
