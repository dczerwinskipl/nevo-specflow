import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Typography } from '@nevo/ui';
import { useAppServices } from '../../../../app/useAppServices';
import { useRuntimeMode } from '../../../../app/useRuntimeMode';
import { useMessage } from '../../../../i18n/message';
import {
  SessionStartScreen,
  seedSessionDraft,
  startRouteRefusal,
  takePreparedSessionMessage,
  useAuthOwner,
  useManagedStartSource,
  type ContextFact,
  type ContextSpecification,
  type SessionStartSource,
} from '../../../sessions';
import { useSpecificationWorkspace } from '../../read-model';
import { useSpecificationNavigationSource } from '../../overview/useSpecificationNavigationMetadata';
import { CreateFallback, CreateRuntimeGate } from '../CreateRuntimeGate';
import { useDemoStartSource } from './useDemoStartSource';

/** The Runtime mode is still being read: the shell is there already, its catalogue loading. */
const loadingSource: SessionStartSource = {
  owner: 'unavailable',
  catalogue: { status: 'loading' },
  specification: { status: 'loading' },
  start: () => new Promise(() => undefined),
};

/**
 * New Session of an existing Specification (`/specs/$specId/sessions/new`): the Session screen
 * itself with the Specification pinned (full-session.md "Starting a Session"). A project Runtime
 * starts it with the composed create, the demo at its own start route. Opened directly, the start
 * form is replaced by a refusal when the workspace's `startSession` is `forbidden` or Sessions are
 * turned off (full-session.md "Starting a Session"); while that read loads or failed the form renders.
 */
export function NewSessionScreen({
  specId,
  taskId,
  collection = 'current',
  onOpenSession,
  onOpenSpecification,
}: {
  specId: string;
  /** Started from a Task's Sessions: the Session is created with that Task (project Runtime). */
  taskId?: string;
  /** The Specification's collection the start was opened from. */
  collection?: 'current' | 'archive';
  onOpenSession: (sessionId: string) => void;
  onOpenSpecification: (specification: ContextSpecification) => void;
}) {
  const mode = useRuntimeMode();
  const workspace = useSpecificationWorkspace(specId);
  const refusal = startRouteRefusal(workspace.data?.startSession);
  if (mode === 'loading') {
    return (
      <SessionStartScreen
        source={loadingSource}
        onOpenSession={onOpenSession}
        onOpenSpecification={onOpenSpecification}
      />
    );
  }

  if (refusal) {
    return <StartRefused specId={specId} refusal={refusal} />;
  }

  return (
    <CreateRuntimeGate specId={specId} view="new-session">
      {(resolved) =>
        resolved === 'demo' ? (
          <DemoNewSession
            key={specId}
            specId={specId}
            collection={collection}
            onOpenSession={onOpenSession}
            onOpenSpecification={onOpenSpecification}
          />
        ) : (
          <ProjectNewSession
            key={specId}
            specId={specId}
            {...(taskId ? { taskId } : {})}
            collection={collection}
            onOpenSession={onOpenSession}
            onOpenSpecification={onOpenSpecification}
          />
        )
      }
    </CreateRuntimeGate>
  );
}

/**
 * The start route refused by the workspace read: why. The way back is the flow's own Back to the
 * Sessions list (Narrow) or the location trail, not a second control in the body.
 */
function StartRefused({
  specId,
  refusal,
}: {
  specId: string;
  refusal: 'forbidden' | 'sessions_disabled';
}) {
  const { t } = useTranslation();

  return (
    <CreateFallback
      specId={specId}
      view="new-session"
      sessionsDisabled={refusal === 'sessions_disabled'}
    >
      <div className="grid justify-items-start gap-4">
        <Typography as="p" variant="body-md" className="text-content-primary">
          {t(
            refusal === 'forbidden'
              ? 'sessionStart.forbiddenSpecification'
              : 'sessionStart.sessionsDisabled',
          )}
        </Typography>
        {refusal === 'sessions_disabled' ? (
          <Typography as="p" variant="body-sm" className="wrap-anywhere text-content-secondary">
            {t('sessionStart.sessionsDisabledHelp')}
          </Typography>
        ) : null}
      </div>
    </CreateFallback>
  );
}

/** The pinned Specification as Context shows it, from the navigation read of the workspace. */
function usePinnedSpecification(
  specId: string,
  collection: 'current' | 'archive',
): ContextFact<ContextSpecification> {
  const specification = useSpecificationNavigationSource(specId);
  const status = specification.status;
  const title = specification.metadata?.title;
  const key = specification.metadata?.key;

  return useMemo(
    () =>
      status === 'available' && title !== undefined
        ? {
            status: 'ready',
            value: {
              id: specId,
              key: key ?? '',
              title,
              collection: collection === 'archive' ? 'archived' : 'current',
            },
          }
        : status === 'failed'
          ? { status: 'unreadable' }
          : status === 'denied'
            ? { status: 'missing' }
            : { status: 'loading' },
    [status, title, key, specId, collection],
  );
}

function ProjectNewSession(props: {
  specId: string;
  taskId?: string;
  collection: 'current' | 'archive';
  onOpenSession: (sessionId: string) => void;
  onOpenSpecification: (specification: ContextSpecification) => void;
}) {
  const owner = useAuthOwner();
  // A start belongs to the signed-in user who makes it: nothing is retained before that is known.
  if (owner === undefined) {
    return null;
  }

  return <ProjectStartScreen key={owner} owner={owner} {...props} />;
}

function ProjectStartScreen({
  owner,
  specId,
  taskId,
  collection,
  onOpenSession,
  onOpenSpecification,
}: {
  owner: string;
  specId: string;
  taskId?: string;
  collection: 'current' | 'archive';
  onOpenSession: (sessionId: string) => void;
  onOpenSpecification: (specification: ContextSpecification) => void;
}) {
  const services = useAppServices();
  const fact = usePinnedSpecification(specId, collection);
  const specification = useMemo(
    () => ({ specId, fact, ...(taskId ? { taskIds: [taskId] } : {}) }),
    [specId, fact, taskId],
  );
  const managed = useManagedStartSource(
    owner,
    services.managedSessionsApi,
    services.sessionAssociationsApi,
    specification,
  );
  // Started from a Task's Sessions: the form says which Task the Session is created for.
  const taskTitle = useSpecificationWorkspace(specId)
    .data?.taskGroups.flatMap((group) => group.tasks)
    .find((task) => task.id === taskId)?.title;
  const forTaskTitle = taskId === undefined ? undefined : (taskTitle ?? taskId);
  // A first message another screen prepared for this start (a decision to carry out), taken once.
  const [prepared] = useState(() => takePreparedSessionMessage(specId));
  const text = useMessage();
  const purpose = prepared ? text(prepared.purpose) : undefined;
  const source = useMemo(
    () => ({
      ...managed,
      ...(forTaskTitle === undefined ? {} : { forTask: { title: forTaskTitle } }),
      ...(purpose === undefined ? {} : { purpose }),
    }),
    [managed, forTaskTitle, purpose],
  );

  return (
    <SessionStartScreen
      source={source}
      onOpenSession={(sessionId) => {
        // The prepared message waits in the new Session's Composer: the owner reviews and sends it.
        if (prepared) {
          seedSessionDraft(sessionStorageOrUndefined(), owner, sessionId, text(prepared.message));
        }

        onOpenSession(sessionId);
      }}
      onOpenSpecification={onOpenSpecification}
    />
  );
}

function DemoNewSession({
  specId,
  collection,
  onOpenSession,
  onOpenSpecification,
}: {
  specId: string;
  collection: 'current' | 'archive';
  onOpenSession: (sessionId: string) => void;
  onOpenSpecification: (specification: ContextSpecification) => void;
}) {
  const source = useDemoStartSource(specId, collection);

  return (
    <SessionStartScreen
      source={source}
      onOpenSession={onOpenSession}
      onOpenSpecification={onOpenSpecification}
    />
  );
}

function sessionStorageOrUndefined(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.sessionStorage;
  } catch {
    return undefined;
  }
}
